import { shell } from 'electron';
import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  CreateOrUpdateMountInput,
  MountConfig,
  MountRuntimeState,
  VfsCacheMode,
} from '../../shared/types';
import type { AuthService } from './authService';
import type { CryptoService } from './cryptoService';
import type { DatabaseService, StoredMountSession } from './databaseService';
import type { EnvironmentService } from './environmentService';
import type { LoggerService } from './loggerService';
import type { SettingsService } from './settingsService';

const execFileAsync = promisify(execFile);

const VALID_VFS_MODES = new Set<VfsCacheMode>(['off', 'minimal', 'writes', 'full']);
const MAX_MOUNT_LOG_BYTES = 2 * 1024 * 1024;

interface ActiveMountSession {
  mountId: string;
  pid: number;
  rcPort: number;
  rcUser: string;
  rcPass: string;
  logFilePath: string;
  stopping: boolean;
}

interface LogTailer {
  timer: NodeJS.Timeout;
  offset: number;
  remainder: string;
}

interface WinProcessInfo {
  ProcessId?: number;
  CommandLine?: string | null;
}

function normalizeDriveLetter(raw: string): string {
  const cleaned = raw.trim().replace(/[:\\/]+$/g, '').toUpperCase();
  if (!/^[D-Z]$/.test(cleaned)) {
    throw new Error(
      `Invalid drive letter "${raw}". Select an available drive letter between D: and Z:.`
    );
  }
  return cleaned;
}

function sanitizeVolumeName(raw?: string): string {
  const cleaned = (raw ?? 'CloudDrive').replace(/[\\/:*?"<>|]/g, '').trim().slice(0, 32);
  return cleaned || 'CloudDrive';
}

function allocateLoopbackPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        server.close();
        reject(new Error('Failed to allocate loopback RC port.'));
        return;
      }
      const port = addr.port;
      server.close((err) => {
        if (err) reject(err);
        else resolve(port);
      });
    });
  });
}

function parseIniSections(content: string): Map<string, Map<string, string>> {
  const sections = new Map<string, Map<string, string>>();
  let currentSection: string | null = null;

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith(';')) continue;
    const sectionMatch = line.match(/^\[([^\]]+)\]$/);
    if (sectionMatch) {
      currentSection = sectionMatch[1].trim();
      if (!sections.has(currentSection)) {
        sections.set(currentSection, new Map<string, string>());
      }
      continue;
    }
    const eqIdx = line.indexOf('=');
    if (eqIdx > 0 && currentSection) {
      const k = line.slice(0, eqIdx).trim();
      const v = line.slice(eqIdx + 1).trim();
      sections.get(currentSection)!.set(k, v);
    }
  }
  return sections;
}

function serializeIniSections(sections: Map<string, Map<string, string>>): string {
  const blocks: string[] = [];
  for (const [name, entries] of sections.entries()) {
    const lines = [`[${name}]`];
    for (const [key, value] of entries.entries()) {
      lines.push(`${key} = ${value}`);
    }
    blocks.push(lines.join('\n'));
  }
  return blocks.join('\n\n') + (blocks.length > 0 ? '\n' : '');
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return code === 'EPERM';
  }
}

export class MountService {
  private readonly rcloneDir: string;
  private readonly rcloneConfigPath: string;
  private readonly mountLogsDir: string;
  private readonly db: DatabaseService;
  private readonly crypto: CryptoService;
  private readonly auth: AuthService;
  private readonly settings: SettingsService;
  private readonly environment: EnvironmentService;
  private readonly logger: LoggerService;
  private readonly onStateChange: () => void;

  private readonly activeSessions = new Map<string, ActiveMountSession>();
  private readonly logTailers = new Map<string, LogTailer>();
  private readonly runtimeStates = new Map<string, MountRuntimeState>();

  constructor(params: {
    userDataPath: string;
    db: DatabaseService;
    crypto: CryptoService;
    auth: AuthService;
    settings: SettingsService;
    environment: EnvironmentService;
    logger: LoggerService;
    onStateChange: () => void;
  }) {
    this.rcloneDir = path.join(params.userDataPath, 'rclone');
    this.mountLogsDir = path.join(params.userDataPath, 'logs');
    fs.mkdirSync(this.rcloneDir, { recursive: true });
    fs.mkdirSync(this.mountLogsDir, { recursive: true });
    this.rcloneConfigPath = path.join(this.rcloneDir, 'rclone.conf');
    this.db = params.db;
    this.crypto = params.crypto;
    this.auth = params.auth;
    this.settings = params.settings;
    this.environment = params.environment;
    this.logger = params.logger;
    this.onStateChange = params.onStateChange;
  }

  public listMountConfigs(): MountConfig[] {
    return this.db.listMounts();
  }

  public getManagedDriveLetters(): Set<string> {
    const letters = new Set<string>();
    for (const state of this.runtimeStates.values()) {
      if (state.status === 'mounted' || state.status === 'mounting') {
        letters.add(state.driveLetter);
      }
    }
    return letters;
  }

  public async getMountRuntimeStates(): Promise<Record<string, MountRuntimeState>> {
    await this.reconcileActiveMounts();
    const mounts = this.db.listMounts();
    const accounts = new Map(this.db.listAccounts().map((a) => [a.id, a]));
    const result: Record<string, MountRuntimeState> = {};

    for (const mount of mounts) {
      const existing = this.runtimeStates.get(mount.id);
      if (existing) {
        result[mount.id] = existing;
      } else {
        const account = accounts.get(mount.accountId);
        const initial: MountRuntimeState = {
          mountId: mount.id,
          accountId: mount.accountId,
          driveLetter: mount.driveLetter,
          remoteName: account?.remoteName ?? '',
          status: 'unmounted',
          pid: null,
          startedAt: null,
          lastError: null,
          recentStderr: [],
          detectedExternally: false,
          backgroundSession: false,
        };
        this.runtimeStates.set(mount.id, initial);
        result[mount.id] = initial;
      }
    }

    return result;
  }

  public saveMountConfig(input: CreateOrUpdateMountInput): MountConfig {
    const account = this.db.getAccountWithTokens(input.accountId);
    if (!account) {
      throw new Error('Selected Google account does not exist.');
    }

    const driveLetter = normalizeDriveLetter(input.driveLetter);
    const appSettings = this.settings.getSettings();
    const vfsCacheMode =
      input.vfsCacheMode && VALID_VFS_MODES.has(input.vfsCacheMode)
        ? input.vfsCacheMode
        : appSettings.defaultVfsCacheMode;
    const rawCacheSize = input.vfsCacheMaxSizeMb ?? appSettings.defaultVfsCacheMaxSizeMb;
    const vfsCacheMaxSizeMb = Math.max(128, Math.min(Math.round(rawCacheSize), 524288));
    const volumeName = sanitizeVolumeName(input.volumeName);
    const autoMount = Boolean(input.autoMount);

    const existingMounts = this.db.listMounts();
    const letterConflict = existingMounts.find(
      (m) => m.driveLetter === driveLetter && m.id !== input.id
    );
    if (letterConflict) {
      throw new Error(`Drive letter ${driveLetter}: is already assigned to another CloudDrive mount.`);
    }

    const now = new Date().toISOString();
    let mountToSave: MountConfig;

    if (input.id) {
      const existing = this.db.getMount(input.id);
      if (!existing) {
        throw new Error('Mount configuration was not found.');
      }
      const runtime = this.runtimeStates.get(existing.id);
      if (runtime && (runtime.status === 'mounted' || runtime.status === 'mounting')) {
        throw new Error('Stop the active mount before editing its configuration.');
      }
      mountToSave = {
        ...existing,
        accountId: input.accountId,
        driveLetter,
        volumeName,
        vfsCacheMode,
        vfsCacheMaxSizeMb,
        autoMount,
        updatedAt: now,
      };
    } else {
      mountToSave = {
        id: crypto.randomUUID(),
        accountId: input.accountId,
        driveLetter,
        volumeName,
        vfsCacheMode,
        vfsCacheMaxSizeMb,
        autoMount,
        createdAt: now,
        updatedAt: now,
      };
    }

    const saved = this.db.upsertMount(mountToSave);
    this.runtimeStates.set(saved.id, {
      mountId: saved.id,
      accountId: saved.accountId,
      driveLetter: saved.driveLetter,
      remoteName: account.account.remoteName,
      status: 'unmounted',
      pid: null,
      startedAt: null,
      lastError: null,
      recentStderr: [],
      detectedExternally: false,
      backgroundSession: false,
    });
    this.logger.info('mount', 'Saved mount configuration', {
      mountId: saved.id,
      driveLetter: saved.driveLetter,
      vfsCacheMode: saved.vfsCacheMode,
      vfsCacheMaxSizeMb: saved.vfsCacheMaxSizeMb,
    });
    return saved;
  }

  public async deleteMountConfig(mountId: string): Promise<void> {
    const runtime = this.runtimeStates.get(mountId);
    if (runtime && (runtime.status === 'mounted' || runtime.status === 'mounting')) {
      await this.stopMount(mountId);
    }
    this.stopLogTailer(mountId);
    this.db.deleteMountSession(mountId);
    this.db.deleteMount(mountId);
    this.runtimeStates.delete(mountId);
    this.logger.info('mount', 'Deleted mount configuration', { mountId });
  }

  public async stopMountsForAccount(accountId: string): Promise<void> {
    const mounts = this.db.listMounts().filter((m) => m.accountId === accountId);
    const account = this.db.getAccountWithTokens(accountId);
    for (const mount of mounts) {
      const state = this.runtimeStates.get(mount.id);
      if (state && (state.status === 'mounted' || state.status === 'mounting')) {
        await this.stopMount(mount.id);
      }
    }
    if (account) {
      this.removeRcloneRemoteSection(account.account.remoteName);
    }
  }

  public async startMount(mountId: string): Promise<MountRuntimeState> {
    const mount = this.db.getMount(mountId);
    if (!mount) {
      throw new Error('Mount configuration not found.');
    }

    const accountRow = this.db.getAccountWithTokens(mount.accountId);
    if (!accountRow) {
      throw new Error('Connected Google account for this mount was not found.');
    }
    const account = accountRow.account;

    await this.reconcileActiveMounts();
    const current = this.runtimeStates.get(mountId);
    if (current && (current.status === 'mounted' || current.status === 'mounting')) {
      return current;
    }

    const env = await this.environment.getEnvironmentStatus(this.getManagedDriveLetters());
    if (!env.winfsp.installed) {
      throw new Error('WinFsp is not installed. Install WinFsp before mounting a virtual drive.');
    }
    if (!env.winfsp.serviceRunning) {
      throw new Error(
        `WinFsp.Launcher service is not running (status: ${env.winfsp.serviceStatus}).`
      );
    }
    if (!env.rclone.installed || !env.rclone.executablePath) {
      throw new Error(
        'Rclone executable not found. Install Rclone or specify rclone.exe in Settings.'
      );
    }

    const targetDrive = env.driveLetters.find((d) => d.letter === mount.driveLetter);
    if (targetDrive?.inUse || fs.existsSync(`${mount.driveLetter}:\\`)) {
      throw new Error(
        `Drive letter ${mount.driveLetter}: is currently in use (${
          targetDrive?.volumeName || 'existing volume'
        }). Select an available drive letter in Mount Manager.`
      );
    }

    const appSettings = this.settings.getSettings();
    fs.mkdirSync(appSettings.cacheDirectory, { recursive: true });

    await this.writeRcloneRemoteForAccount(account.id, account.remoteName);

    const rcPort = await allocateLoopbackPort();
    const rcUser = 'cd_rc';
    const rcPass = crypto.randomBytes(16).toString('hex');
    const logFilePath = path.join(this.mountLogsDir, `mount-${mount.driveLetter}.log`);
    this.rotateMountLogIfLarge(logFilePath);

    const args = [
      'mount',
      `${account.remoteName}:`,
      `${mount.driveLetter}:`,
      '--config',
      this.rcloneConfigPath,
      '--volname',
      mount.volumeName,
      '--cache-dir',
      appSettings.cacheDirectory,
      '--vfs-cache-mode',
      mount.vfsCacheMode,
      '--vfs-cache-max-size',
      `${mount.vfsCacheMaxSizeMb}M`,
      '--vfs-cache-max-age',
      '24h',
      '--vfs-read-chunk-size',
      '32M',
      '--vfs-read-chunk-size-limit',
      '512M',
      '--dir-cache-time',
      '5m',
      '--poll-interval',
      '30s',
      '--buffer-size',
      '16M',
      '--drive-chunk-size',
      '32M',
      '--rc',
      '--rc-addr',
      `127.0.0.1:${rcPort}`,
      '--rc-user',
      rcUser,
      '--rc-pass',
      rcPass,
      '--log-file',
      logFilePath,
      '--log-level',
      'INFO',
    ];

    const startedAt = new Date().toISOString();
    const startingState: MountRuntimeState = {
      mountId: mount.id,
      accountId: account.id,
      driveLetter: mount.driveLetter,
      remoteName: account.remoteName,
      status: 'mounting',
      pid: null,
      startedAt,
      lastError: null,
      recentStderr: [],
      detectedExternally: false,
      backgroundSession: false,
    };
    this.runtimeStates.set(mount.id, startingState);
    this.onStateChange();

    this.logger.info('mount', `Starting detached Rclone mount for ${mount.driveLetter}:`, {
      mountId: mount.id,
      remoteName: account.remoteName,
      vfsCacheMode: mount.vfsCacheMode,
      vfsCacheMaxSizeMb: mount.vfsCacheMaxSizeMb,
    });

    const startOffset = fs.existsSync(logFilePath) ? fs.statSync(logFilePath).size : 0;

    // Detached + stdio:'ignore' + --log-file ensures mounted drives keep running
    // cleanly in the background even if the CloudDrive UI exits.
    const child = spawn(env.rclone.executablePath, args, {
      detached: true,
      windowsHide: true,
      stdio: 'ignore',
    });
    child.unref();

    const pid = child.pid ?? 0;
    if (!pid) {
      startingState.status = 'error';
      startingState.lastError = 'Failed to obtain process ID for Rclone mount.';
      this.onStateChange();
      throw new Error(startingState.lastError);
    }

    const session: ActiveMountSession = {
      mountId: mount.id,
      pid,
      rcPort,
      rcUser,
      rcPass,
      logFilePath,
      stopping: false,
    };
    this.activeSessions.set(mount.id, session);
    startingState.pid = pid;

    this.db.upsertMountSession({
      mountId: mount.id,
      driveLetter: mount.driveLetter,
      remoteName: account.remoteName,
      pid,
      rcPort,
      rcUser,
      rcPassEnc: this.crypto.encrypt(rcPass),
      logFilePath,
      startedAt,
    });

    this.startLogTailer(mount.id, mount.driveLetter, logFilePath, startOffset);

    let earlyExitError: string | null = null;
    let exited = false;

    child.on('error', (err) => {
      exited = true;
      earlyExitError = err.message;
      this.handleProcessExited(mount.id, mount.driveLetter, 1, err.message);
    });

    child.on('exit', (code) => {
      exited = true;
      this.readLatestLogChunk(mount.id, mount.driveLetter, logFilePath);
      this.handleProcessExited(mount.id, mount.driveLetter, code ?? 0, null);
    });

    const deadline = Date.now() + 18_000;
    while (Date.now() < deadline) {
      if (exited || !isPidAlive(pid)) {
        this.readLatestLogChunk(mount.id, mount.driveLetter, logFilePath);
        const tailHint = startingState.recentStderr.slice(-3).join(' | ');
        throw new Error(
          earlyExitError ||
            tailHint ||
            `Rclone mount terminated before ${mount.driveLetter}: became ready.`
        );
      }
      if (fs.existsSync(`${mount.driveLetter}:\\`)) {
        startingState.status = 'mounted';
        startingState.lastError = null;
        this.logger.info('mount', `Drive ${mount.driveLetter}: mounted and ready`, {
          mountId: mount.id,
          pid,
        });
        this.onStateChange();
        return startingState;
      }
      await delay(250);
    }

    await this.stopMount(mount.id);
    const tail = startingState.recentStderr.slice(-3).join(' | ');
    const timeoutErr = tail
      ? `Timed out waiting for ${mount.driveLetter}: to mount. Rclone output: ${tail}`
      : `Timed out waiting for ${mount.driveLetter}: to appear in Windows.`;
    startingState.status = 'error';
    startingState.lastError = timeoutErr;
    this.onStateChange();
    throw new Error(timeoutErr);
  }

  public async stopMount(mountId: string): Promise<MountRuntimeState> {
    const mount = this.db.getMount(mountId);
    let state = this.runtimeStates.get(mountId);
    if (!mount) {
      throw new Error('Mount entry not found.');
    }
    if (!state) {
      await this.reconcileActiveMounts();
      state = this.runtimeStates.get(mountId);
    }
    if (!state) {
      throw new Error('Mount runtime state not found.');
    }

    let session = this.activeSessions.get(mountId);
    if (!session) {
      const stored = this.db.getMountSession(mountId);
      if (stored) {
        session = {
          mountId: stored.mountId,
          pid: stored.pid,
          rcPort: stored.rcPort,
          rcUser: stored.rcUser,
          rcPass: this.crypto.decrypt(stored.rcPassEnc),
          logFilePath: stored.logFilePath,
          stopping: true,
        };
        this.activeSessions.set(mountId, session);
      }
    }

    state.status = 'unmounting';
    this.onStateChange();

    if (session) {
      session.stopping = true;
      try {
        const basic = Buffer.from(`${session.rcUser}:${session.rcPass}`).toString('base64');
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 3000);
        await fetch(`http://127.0.0.1:${session.rcPort}/core/quit`, {
          method: 'POST',
          headers: { Authorization: `Basic ${basic}` },
          signal: controller.signal,
        }).finally(() => clearTimeout(timer));
      } catch {
        // RC endpoint may already be closed; fallback to taskkill below
      }

      const pidWaitDeadline = Date.now() + 5000;
      while (Date.now() < pidWaitDeadline && isPidAlive(session.pid)) {
        await delay(150);
      }

      if (isPidAlive(session.pid)) {
        await this.forceKillPid(session.pid);
      }
    } else if (state.pid && isPidAlive(state.pid)) {
      await this.forceKillPid(state.pid);
    }

    const unmountWaitDeadline = Date.now() + 4000;
    while (Date.now() < unmountWaitDeadline && fs.existsSync(`${mount.driveLetter}:\\`)) {
      await delay(200);
    }

    this.stopLogTailer(mountId);
    this.activeSessions.delete(mountId);
    this.db.deleteMountSession(mountId);

    if (fs.existsSync(`${mount.driveLetter}:\\`)) {
      state.status = 'error';
      state.lastError = `Drive ${mount.driveLetter}: is still present after unmount attempt.`;
    } else {
      state.status = 'unmounted';
      state.pid = null;
      state.startedAt = null;
      state.detectedExternally = false;
      state.backgroundSession = false;
      state.lastError = null;
      this.logger.info('mount', `Unmounted ${mount.driveLetter}: cleanly`, { mountId });
    }
    this.onStateChange();
    return state;
  }

  public async stopAllManagedMounts(): Promise<void> {
    await this.reconcileActiveMounts();
    const ids = new Set<string>(this.activeSessions.keys());
    for (const [mountId, state] of this.runtimeStates.entries()) {
      if (state.status === 'mounted' || state.status === 'mounting') {
        ids.add(mountId);
      }
    }
    for (const id of ids) {
      try {
        await this.stopMount(id);
      } catch (err) {
        this.logger.warn('mount', 'Failed to cleanly stop mount during shutdown', {
          mountId: id,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  public cleanupWatchers(): void {
    for (const mountId of Array.from(this.logTailers.keys())) {
      this.stopLogTailer(mountId);
    }
  }

  public async startAutoMounts(): Promise<void> {
    await this.reconcileActiveMounts();
    const autoMounts = this.db.listMounts().filter((m) => m.autoMount);
    for (const mount of autoMounts) {
      const existing = this.runtimeStates.get(mount.id);
      if (existing && (existing.status === 'mounted' || existing.status === 'mounting')) {
        continue;
      }
      try {
        await this.startMount(mount.id);
      } catch (err) {
        this.logger.warn('mount', `Auto-mount failed for ${mount.driveLetter}:`, {
          mountId: mount.id,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  public async openDriveInExplorer(driveLetter: string): Promise<void> {
    const letter = normalizeDriveLetter(driveLetter);
    const rootPath = `${letter}:\\`;
    if (!fs.existsSync(rootPath)) {
      throw new Error(`Drive ${letter}: is not currently mounted or accessible.`);
    }
    const openErr = await shell.openPath(rootPath);
    if (openErr) {
      throw new Error(`Unable to open ${rootPath} in File Explorer: ${openErr}`);
    }
  }

  private handleProcessExited(
    mountId: string,
    driveLetter: string,
    code: number,
    explicitError: string | null
  ): void {
    const session = this.activeSessions.get(mountId);
    const state = this.runtimeStates.get(mountId);
    const wasStopping = session?.stopping ?? false;

    this.stopLogTailer(mountId);
    this.activeSessions.delete(mountId);
    this.db.deleteMountSession(mountId);

    if (!state) return;
    state.pid = null;
    state.backgroundSession = false;

    if (wasStopping || code === 0) {
      state.status = 'unmounted';
      state.startedAt = null;
      if (wasStopping) state.lastError = null;
      this.logger.info('mount', `Mount ${driveLetter}: exited cleanly`, { mountId });
    } else {
      const tailHint = state.recentStderr.slice(-3).join(' | ');
      const message =
        explicitError || tailHint || `Rclone mount exited unexpectedly (code=${code}).`;
      state.status = 'error';
      state.lastError = message;
      this.logger.error('mount', `Mount ${driveLetter}: exited with error`, {
        mountId,
        code,
        error: message,
      });
    }
    this.onStateChange();
  }

  private rotateMountLogIfLarge(logFilePath: string): void {
    try {
      if (fs.existsSync(logFilePath) && fs.statSync(logFilePath).size > MAX_MOUNT_LOG_BYTES) {
        fs.writeFileSync(logFilePath, '', 'utf8');
      }
    } catch {
      // Ignore if locked
    }
  }

  private startLogTailer(
    mountId: string,
    driveLetter: string,
    logFilePath: string,
    initialOffset: number
  ): void {
    this.stopLogTailer(mountId);
    const tailer: LogTailer = {
      offset: initialOffset,
      remainder: '',
      timer: setInterval(() => {
        this.readLatestLogChunk(mountId, driveLetter, logFilePath);

        // Also detect if a re-adopted background mount exited outside this process
        const session = this.activeSessions.get(mountId);
        if (session && !session.stopping && !isPidAlive(session.pid)) {
          this.handleProcessExited(mountId, driveLetter, 0, null);
        }
      }, 1500),
    };
    this.logTailers.set(mountId, tailer);
  }

  private stopLogTailer(mountId: string): void {
    const tailer = this.logTailers.get(mountId);
    if (tailer) {
      clearInterval(tailer.timer);
      this.logTailers.delete(mountId);
    }
  }

  private readLatestLogChunk(mountId: string, driveLetter: string, logFilePath: string): void {
    const tailer = this.logTailers.get(mountId);
    const state = this.runtimeStates.get(mountId);
    if (!tailer || !state || !fs.existsSync(logFilePath)) return;

    try {
      const stat = fs.statSync(logFilePath);
      if (stat.size < tailer.offset) {
        tailer.offset = 0;
        tailer.remainder = '';
      }
      if (stat.size === tailer.offset) return;

      const bytesToRead = Math.min(stat.size - tailer.offset, 64 * 1024);
      const buffer = Buffer.alloc(bytesToRead);
      const fd = fs.openSync(logFilePath, 'r');
      try {
        fs.readSync(fd, buffer, 0, bytesToRead, tailer.offset);
      } finally {
        fs.closeSync(fd);
      }
      tailer.offset += bytesToRead;

      const chunk = tailer.remainder + buffer.toString('utf8');
      const lines = chunk.split(/\r?\n/);
      tailer.remainder = lines.pop() ?? '';

      for (const rawLine of lines) {
        const trimmed = rawLine.trim();
        if (!trimmed) continue;
        state.recentStderr = [...state.recentStderr.slice(-39), trimmed];
        if (/error|failed|fatal|critical/i.test(trimmed)) {
          this.logger.warn('rclone', `[${driveLetter}:] ${trimmed}`);
        } else {
          this.logger.debug('rclone', `[${driveLetter}:] ${trimmed}`);
        }
      }
    } catch {
      // Ignore transient log read issue
    }
  }

  private async verifyRcSessionAlive(session: StoredMountSession): Promise<boolean> {
    if (!isPidAlive(session.pid)) return false;
    try {
      const rcPass = this.crypto.decrypt(session.rcPassEnc);
      const basic = Buffer.from(`${session.rcUser}:${rcPass}`).toString('base64');
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1500);
      const res = await fetch(`http://127.0.0.1:${session.rcPort}/core/pid`, {
        method: 'POST',
        headers: { Authorization: `Basic ${basic}` },
        signal: controller.signal,
      }).finally(() => clearTimeout(timer));
      if (!res.ok) return false;
      const body = (await res.json()) as { pid?: number };
      return body.pid === session.pid;
    } catch {
      return false;
    }
  }

  private async forceKillPid(pid: number): Promise<void> {
    try {
      await execFileAsync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], {
        timeout: 5000,
        windowsHide: true,
      });
    } catch {
      // Ignore if process already exited
    }
  }

  private async writeRcloneRemoteForAccount(
    accountId: string,
    remoteName: string
  ): Promise<void> {
    const creds = this.settings.getResolvedOAuthCredentials();
    if (!creds) {
      throw new Error(
        'Google OAuth 2.0 credentials are not configured. Configure Client ID & Client Secret in Settings or .env.'
      );
    }
    const tokens = await this.auth.getValidTokens(accountId);

    const existingContent = fs.existsSync(this.rcloneConfigPath)
      ? fs.readFileSync(this.rcloneConfigPath, 'utf8')
      : '';
    const sections = parseIniSections(existingContent);

    const remoteMap = new Map<string, string>();
    remoteMap.set('type', 'drive');
    remoteMap.set('scope', 'drive');
    remoteMap.set('client_id', creds.clientId);
    if (creds.clientSecret) {
      remoteMap.set('client_secret', creds.clientSecret);
    }
    remoteMap.set(
      'token',
      JSON.stringify({
        access_token: tokens.access_token,
        token_type: tokens.token_type || 'Bearer',
        refresh_token: tokens.refresh_token,
        expiry: tokens.expiry,
      })
    );

    sections.set(remoteName, remoteMap);
    fs.writeFileSync(this.rcloneConfigPath, serializeIniSections(sections), {
      encoding: 'utf8',
      mode: 0o600,
    });
  }

  private removeRcloneRemoteSection(remoteName: string): void {
    if (!fs.existsSync(this.rcloneConfigPath)) return;
    const content = fs.readFileSync(this.rcloneConfigPath, 'utf8');
    const sections = parseIniSections(content);
    if (sections.delete(remoteName)) {
      fs.writeFileSync(this.rcloneConfigPath, serializeIniSections(sections), {
        encoding: 'utf8',
        mode: 0o600,
      });
    }
  }

  private async reconcileActiveMounts(): Promise<void> {
    const mounts = this.db.listMounts();
    const mountMap = new Map(mounts.map((m) => [m.id, m]));
    const accounts = new Map(this.db.listAccounts().map((a) => [a.id, a]));

    // 1. Reconcile persisted detached CloudDrive sessions first
    for (const stored of this.db.listMountSessions()) {
      const mount = mountMap.get(stored.mountId);
      if (!mount) {
        this.db.deleteMountSession(stored.mountId);
        continue;
      }

      const active = this.activeSessions.get(stored.mountId);
      if (active && isPidAlive(active.pid)) {
        continue;
      }

      const alive =
        (await this.verifyRcSessionAlive(stored)) ||
        (isPidAlive(stored.pid) && fs.existsSync(`${stored.driveLetter}:\\`));

      if (alive) {
        try {
          const rcPass = this.crypto.decrypt(stored.rcPassEnc);
          this.activeSessions.set(stored.mountId, {
            mountId: stored.mountId,
            pid: stored.pid,
            rcPort: stored.rcPort,
            rcUser: stored.rcUser,
            rcPass,
            logFilePath: stored.logFilePath,
            stopping: false,
          });
          const offset = fs.existsSync(stored.logFilePath)
            ? Math.max(0, fs.statSync(stored.logFilePath).size - 8192)
            : 0;
          this.runtimeStates.set(stored.mountId, {
            mountId: stored.mountId,
            accountId: mount.accountId,
            driveLetter: stored.driveLetter,
            remoteName: stored.remoteName,
            status: 'mounted',
            pid: stored.pid,
            startedAt: stored.startedAt,
            lastError: null,
            recentStderr: [],
            detectedExternally: false,
            backgroundSession: true,
          });
          this.startLogTailer(stored.mountId, stored.driveLetter, stored.logFilePath, offset);
          this.readLatestLogChunk(stored.mountId, stored.driveLetter, stored.logFilePath);
        } catch {
          this.db.deleteMountSession(stored.mountId);
        }
      } else {
        this.db.deleteMountSession(stored.mountId);
        this.activeSessions.delete(stored.mountId);
        this.stopLogTailer(stored.mountId);
        const existingState = this.runtimeStates.get(stored.mountId);
        if (existingState && existingState.status === 'mounted') {
          existingState.status = 'unmounted';
          existingState.pid = null;
          existingState.backgroundSession = false;
        }
      }
    }

    // 2. Fallback detection for external rclone.exe mounts not tracked in mount_sessions
    let runningRclone: WinProcessInfo[] = [];
    try {
      const { stdout: taskOut } = await execFileAsync(
        'tasklist.exe',
        ['/FI', 'IMAGENAME eq rclone.exe', '/FO', 'CSV', '/NH'],
        { timeout: 3000, windowsHide: true }
      );
      if (!/rclone\.exe/i.test(taskOut)) {
        for (const [mountId, state] of this.runtimeStates.entries()) {
          if (state.detectedExternally && !this.activeSessions.has(mountId)) {
            state.status = 'unmounted';
            state.pid = null;
            state.detectedExternally = false;
          }
        }
        return;
      }

      const { stdout } = await execFileAsync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          "Get-CimInstance Win32_Process -Filter \"Name='rclone.exe'\" | Select-Object ProcessId,CommandLine | ConvertTo-Json -Compress",
        ],
        { timeout: 6000, windowsHide: true }
      );
      if (stdout.trim()) {
        const parsed = JSON.parse(stdout.trim()) as WinProcessInfo | WinProcessInfo[];
        runningRclone = Array.isArray(parsed) ? parsed : [parsed];
      }
    } catch {
      return;
    }

    for (const mount of mounts) {
      if (this.activeSessions.has(mount.id)) continue;

      const account = accounts.get(mount.accountId);
      const driveToken = `${mount.driveLetter}:`;
      const match = runningRclone.find((p) => {
        const cmd = p.CommandLine || '';
        return (
          /\bmount\b/i.test(cmd) &&
          cmd.toUpperCase().includes(driveToken) &&
          (!account?.remoteName || cmd.includes(account.remoteName))
        );
      });

      const current = this.runtimeStates.get(mount.id);
      if (match && match.ProcessId && fs.existsSync(`${mount.driveLetter}:\\`)) {
        this.runtimeStates.set(mount.id, {
          mountId: mount.id,
          accountId: mount.accountId,
          driveLetter: mount.driveLetter,
          remoteName: account?.remoteName ?? '',
          status: 'mounted',
          pid: match.ProcessId,
          startedAt: current?.startedAt ?? null,
          lastError: null,
          recentStderr: current?.recentStderr ?? [],
          detectedExternally: true,
          backgroundSession: false,
        });
      } else if (current && current.detectedExternally) {
        current.status = 'unmounted';
        current.pid = null;
        current.detectedExternally = false;
      }
    }
  }
}
