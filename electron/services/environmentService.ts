import { app } from 'electron';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  DriveLetterInfo,
  EnvironmentStatus,
  RcloneStatus,
  WinFspStatus,
} from '../../shared/types';
import type { LoggerService } from './loggerService';
import type { SettingsService } from './settingsService';

const execFileAsync = promisify(execFile);

interface LogicalDiskRaw {
  DeviceID?: string;
  VolumeName?: string | null;
  FileSystem?: string | null;
  Size?: number | null;
  FreeSpace?: number | null;
}

async function runCommand(
  file: string,
  args: string[],
  timeoutMs = 5000
): Promise<{ ok: boolean; stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await execFileAsync(file, args, {
      timeout: timeoutMs,
      windowsHide: true,
      maxBuffer: 1024 * 1024,
    });
    return { ok: true, stdout: stdout.trim(), stderr: stderr.trim() };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; message?: string };
    return {
      ok: false,
      stdout: (e.stdout || '').trim(),
      stderr: (e.stderr || e.message || '').trim(),
    };
  }
}

export class EnvironmentService {
  private readonly settings: SettingsService;
  private readonly logger: LoggerService;
  private cachedDllVersion: { path: string; mtimeMs: number; version: string } | null = null;

  constructor(settings: SettingsService, logger: LoggerService) {
    this.settings = settings;
    this.logger = logger;
  }

  public async getEnvironmentStatus(
    managedLetters: Set<string> = new Set()
  ): Promise<EnvironmentStatus> {
    const [winfsp, rclone, driveLetters] = await Promise.all([
      this.detectWinFsp(),
      this.detectRclone(),
      this.listDriveLetters(managedLetters),
    ]);

    const systemDrive = driveLetters.find((d) => d.letter === 'C');
    let systemDiskFreeBytes = systemDrive?.freeBytes ?? null;
    if (systemDiskFreeBytes === null) {
      try {
        const stat = fs.statfsSync('C:\\');
        systemDiskFreeBytes = Number(stat.bavail) * Number(stat.bsize);
      } catch {
        systemDiskFreeBytes = null;
      }
    }

    return {
      winfsp,
      rclone,
      driveLetters,
      systemDiskFreeBytes,
      checkedAt: new Date().toISOString(),
    };
  }

  public async detectWinFsp(): Promise<WinFspStatus> {
    if (process.platform !== 'win32') {
      return {
        installed: false,
        version: null,
        installPath: null,
        serviceRunning: false,
        serviceStatus: 'UNSUPPORTED_OS',
        detail: 'WinFsp is only supported on Windows.',
      };
    }

    let installPath: string | null = null;
    for (const regKey of ['HKLM\\SOFTWARE\\WOW6432Node\\WinFsp', 'HKLM\\SOFTWARE\\WinFsp']) {
      const regRes = await runCommand('reg.exe', ['query', regKey, '/v', 'InstallDir']);
      if (regRes.ok) {
        const match = regRes.stdout.match(/InstallDir\s+REG_SZ\s+(.+)/i);
        if (match && match[1]) {
          const candidate = match[1].trim();
          if (fs.existsSync(candidate)) {
            installPath = candidate;
            break;
          }
        }
      }
    }

    if (!installPath) {
      for (const fallback of [
        'C:\\Program Files (x86)\\WinFsp',
        'C:\\Program Files\\WinFsp',
      ]) {
        if (fs.existsSync(fallback)) {
          installPath = fallback;
          break;
        }
      }
    }

    const dllCandidates = installPath
      ? [
          path.join(installPath, 'bin', 'winfsp-x64.dll'),
          path.join(installPath, 'bin', 'winfsp-x86.dll'),
        ]
      : [];
    const dllPath = dllCandidates.find((p) => fs.existsSync(p)) ?? null;

    let version: string | null = null;
    if (dllPath) {
      try {
        const stat = fs.statSync(dllPath);
        if (
          this.cachedDllVersion &&
          this.cachedDllVersion.path === dllPath &&
          this.cachedDllVersion.mtimeMs === stat.mtimeMs
        ) {
          version = this.cachedDllVersion.version;
        } else {
          const psRes = await runCommand(
            'powershell.exe',
            [
              '-NoProfile',
              '-NonInteractive',
              '-Command',
              `(Get-Item -LiteralPath '${dllPath.replace(/'/g, "''")}').VersionInfo.FileVersion`,
            ],
            10000
          );
          if (psRes.ok && psRes.stdout) {
            version = psRes.stdout.split(/\r?\n/)[0].trim();
            this.cachedDllVersion = {
              path: dllPath,
              mtimeMs: stat.mtimeMs,
              version,
            };
          }
        }
      } catch {
        version = null;
      }
    }

    const scRes = await runCommand('sc.exe', ['query', 'WinFsp.Launcher']);
    let serviceRunning = false;
    let serviceStatus = 'NOT_FOUND';
    if (scRes.ok) {
      const stateMatch = scRes.stdout.match(/STATE\s*:\s*\d+\s+(\w+)/i);
      serviceStatus = stateMatch ? stateMatch[1].toUpperCase() : 'UNKNOWN';
      serviceRunning = serviceStatus === 'RUNNING';
    }

    const installed = Boolean(installPath && dllPath);
    let detail = 'WinFsp is not installed. Install WinFsp before mounting virtual drives.';
    if (installed && serviceRunning) {
      detail = `WinFsp ${version ?? 'detected'} is installed and WinFsp.Launcher service is running.`;
    } else if (installed) {
      detail = `WinFsp ${version ?? 'detected'} is installed, but WinFsp.Launcher service state is ${serviceStatus}.`;
    }

    return {
      installed,
      version,
      installPath,
      serviceRunning,
      serviceStatus,
      detail,
    };
  }

  public async detectRclone(): Promise<RcloneStatus> {
    const candidates: Array<{ source: 'bundled' | 'custom' | 'system'; exePath: string }> = [];

    const bundledPaths = [
      path.join(process.resourcesPath, 'bin', 'rclone.exe'),
      path.join(app.getAppPath(), 'resources', 'bin', 'rclone.exe'),
    ];
    for (const p of bundledPaths) {
      if (fs.existsSync(p)) {
        candidates.push({ source: 'bundled', exePath: p });
      }
    }

    const customPath = this.settings.getSettings().customRclonePath;
    if (customPath && fs.existsSync(customPath)) {
      candidates.push({ source: 'custom', exePath: customPath });
    }

    const whereRes = await runCommand('where.exe', ['rclone']);
    if (whereRes.ok && whereRes.stdout) {
      for (const line of whereRes.stdout.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (trimmed && fs.existsSync(trimmed)) {
          candidates.push({ source: 'system', exePath: trimmed });
        }
      }
    }

    const wingetPkgDir = path.join(
      process.env.LOCALAPPDATA || '',
      'Microsoft',
      'WinGet',
      'Packages'
    );
    if (wingetPkgDir && fs.existsSync(wingetPkgDir)) {
      try {
        for (const pkgEntry of fs.readdirSync(wingetPkgDir, { withFileTypes: true })) {
          if (!pkgEntry.isDirectory() || !pkgEntry.name.startsWith('Rclone.Rclone')) continue;
          const pkgPath = path.join(wingetPkgDir, pkgEntry.name);
          const directExe = path.join(pkgPath, 'rclone.exe');
          if (fs.existsSync(directExe)) {
            candidates.push({ source: 'system', exePath: directExe });
          }
          for (const subEntry of fs.readdirSync(pkgPath, { withFileTypes: true })) {
            if (!subEntry.isDirectory()) continue;
            const nestedExe = path.join(pkgPath, subEntry.name, 'rclone.exe');
            if (fs.existsSync(nestedExe)) {
              candidates.push({ source: 'system', exePath: nestedExe });
            }
          }
        }
      } catch {
        // Ignore inaccessible WinGet directory
      }
    }

    const commonPaths = [
      path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WinGet', 'Links', 'rclone.exe'),
      'C:\\Program Files\\rclone\\rclone.exe',
      'C:\\rclone\\rclone.exe',
      path.join(process.env.USERPROFILE || '', 'scoop', 'shims', 'rclone.exe'),
      'C:\\ProgramData\\chocolatey\\bin\\rclone.exe',
    ];
    for (const p of commonPaths) {
      if (p && fs.existsSync(p)) {
        candidates.push({ source: 'system', exePath: p });
      }
    }

    const seen = new Set<string>();
    for (const candidate of candidates) {
      const normalized = path.resolve(candidate.exePath);
      if (seen.has(normalized.toLowerCase())) continue;
      seen.add(normalized.toLowerCase());

      const verRes = await runCommand(normalized, ['version'], 10000);
      if (verRes.ok && verRes.stdout) {
        const firstLine = verRes.stdout.split(/\r?\n/)[0].trim();
        const match = firstLine.match(/^rclone\s+(v[^\s]+)/i);
        const version = match ? match[1] : firstLine;
        return {
          installed: true,
          source: candidate.source,
          executablePath: normalized,
          version,
          detail: `Using ${candidate.source} Rclone (${version}) at ${normalized}.`,
        };
      }
      this.logger.debug('environment', 'Rclone candidate failed version check', {
        path: normalized,
        stderr: verRes.stderr,
      });
    }

    this.logger.warn('environment', 'Rclone executable was not found');
    return {
      installed: false,
      source: 'missing',
      executablePath: null,
      version: null,
      detail:
        'Rclone not found. Install Rclone (winget install Rclone.Rclone), place rclone.exe in resources/bin, or configure a custom path in Settings.',
    };
  }

  public async listDriveLetters(
    managedLetters: Set<string> = new Set()
  ): Promise<DriveLetterInfo[]> {
    const diskMap = new Map<string, LogicalDiskRaw>();

    const psRes = await runCommand(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        'Get-CimInstance Win32_LogicalDisk | Select-Object DeviceID,VolumeName,FileSystem,Size,FreeSpace | ConvertTo-Json -Compress',
      ],
      10000
    );

    if (psRes.ok && psRes.stdout) {
      try {
        const parsed = JSON.parse(psRes.stdout) as LogicalDiskRaw | LogicalDiskRaw[];
        const list = Array.isArray(parsed) ? parsed : [parsed];
        for (const disk of list) {
          if (disk.DeviceID) {
            const letter = disk.DeviceID.replace(':', '').toUpperCase();
            diskMap.set(letter, disk);
          }
        }
      } catch {
        // Fallback to fs.existsSync below
      }
    }

    const letters: DriveLetterInfo[] = [];
    for (let code = 'C'.charCodeAt(0); code <= 'Z'.charCodeAt(0); code += 1) {
      const letter = String.fromCharCode(code);
      const drive = `${letter}:`;
      const disk = diskMap.get(letter);
      let inUse = Boolean(disk);

      if (!inUse) {
        try {
          inUse = fs.existsSync(`${drive}\\`);
        } catch {
          inUse = false;
        }
      }

      letters.push({
        letter,
        drive,
        inUse,
        volumeName: disk?.VolumeName ?? null,
        fileSystem: disk?.FileSystem ?? null,
        freeBytes: typeof disk?.FreeSpace === 'number' ? disk.FreeSpace : null,
        totalBytes: typeof disk?.Size === 'number' ? disk.Size : null,
        managedByCloudDrive: managedLetters.has(letter),
      });
    }

    return letters;
  }
}
