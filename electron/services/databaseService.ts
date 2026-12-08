import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  AccountStatus,
  GoogleAccount,
  LogEntry,
  LogLevel,
  MountConfig,
  StorageQuota,
  VfsCacheMode,
} from '../../shared/types';

export interface StoredAccountRow {
  account: GoogleAccount;
  encryptedTokens: string;
}

export interface StoredMountSession {
  mountId: string;
  driveLetter: string;
  remoteName: string;
  pid: number;
  rcPort: number;
  rcUser: string;
  rcPassEnc: string;
  logFilePath: string;
  startedAt: string;
}

interface MountSessionDbRow {
  mount_id: string;
  drive_letter: string;
  remote_name: string;
  pid: number;
  rc_port: number;
  rc_user: string;
  rc_pass_enc: string;
  log_file_path: string;
  started_at: string;
}

interface AccountDbRow {
  id: string;
  email: string;
  display_name: string;
  photo_url: string | null;
  remote_name: string;
  encrypted_tokens: string;
  status: string;
  last_error: string | null;
  connected_at: string;
  updated_at: string;
}

interface QuotaDbRow {
  account_id: string;
  limit_bytes: number | null;
  usage_bytes: number;
  usage_in_drive_bytes: number;
  usage_in_trash_bytes: number;
  available_bytes: number | null;
  unlimited: number;
  updated_at: string;
}

interface MountDbRow {
  id: string;
  account_id: string;
  drive_letter: string;
  volume_name: string;
  vfs_cache_mode: string;
  vfs_cache_max_size_mb: number;
  auto_mount: number;
  created_at: string;
  updated_at: string;
}

interface LogDbRow {
  id: number;
  timestamp: string;
  level: string;
  scope: string;
  message: string;
  meta: string | null;
}

export class DatabaseService {
  private readonly db: DatabaseSync;
  private readonly dbPath: string;

  constructor(userDataPath: string) {
    fs.mkdirSync(userDataPath, { recursive: true });
    this.dbPath = path.join(userDataPath, 'clouddrive.db');
    this.db = new DatabaseSync(this.dbPath);
    this.initializeSchema();
  }

  public getDatabasePath(): string {
    return this.dbPath;
  }

  public close(): void {
    this.db.close();
  }

  private initializeSchema(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      PRAGMA synchronous = NORMAL;

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS accounts (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        display_name TEXT NOT NULL,
        photo_url TEXT,
        remote_name TEXT NOT NULL UNIQUE,
        encrypted_tokens TEXT NOT NULL,
        status TEXT NOT NULL,
        last_error TEXT,
        connected_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS storage_quotas (
        account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
        limit_bytes INTEGER,
        usage_bytes INTEGER NOT NULL,
        usage_in_drive_bytes INTEGER NOT NULL,
        usage_in_trash_bytes INTEGER NOT NULL,
        available_bytes INTEGER,
        unlimited INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS mounts (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        drive_letter TEXT NOT NULL UNIQUE,
        volume_name TEXT NOT NULL,
        vfs_cache_mode TEXT NOT NULL,
        vfs_cache_max_size_mb INTEGER NOT NULL,
        auto_mount INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        timestamp TEXT NOT NULL,
        level TEXT NOT NULL,
        scope TEXT NOT NULL,
        message TEXT NOT NULL,
        meta TEXT
      );

      CREATE TABLE IF NOT EXISTS mount_sessions (
        mount_id TEXT PRIMARY KEY REFERENCES mounts(id) ON DELETE CASCADE,
        drive_letter TEXT NOT NULL,
        remote_name TEXT NOT NULL,
        pid INTEGER NOT NULL,
        rc_port INTEGER NOT NULL,
        rc_user TEXT NOT NULL,
        rc_pass_enc TEXT NOT NULL,
        log_file_path TEXT NOT NULL,
        started_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_logs_timestamp ON logs(id DESC);
    `);
  }

  // Settings
  public getSetting(key: string): string | null {
    const row = this.db
      .prepare('SELECT value FROM settings WHERE key = ?')
      .get(key) as { value: string } | undefined;
    return row ? row.value : null;
  }

  public setSetting(key: string, value: string): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO settings (key, value, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .run(key, value, now);
  }

  public deleteSetting(key: string): void {
    this.db.prepare('DELETE FROM settings WHERE key = ?').run(key);
  }

  // Accounts
  private mapAccount(row: AccountDbRow): GoogleAccount {
    return {
      id: row.id,
      email: row.email,
      displayName: row.display_name,
      photoUrl: row.photo_url,
      remoteName: row.remote_name,
      connectedAt: row.connected_at,
      status: row.status as AccountStatus,
      lastError: row.last_error,
    };
  }

  public listAccounts(): GoogleAccount[] {
    const rows = this.db
      .prepare('SELECT * FROM accounts ORDER BY connected_at ASC')
      .all() as unknown as AccountDbRow[];
    return rows.map((row) => this.mapAccount(row));
  }

  public getAccountWithTokens(accountId: string): StoredAccountRow | null {
    const row = this.db
      .prepare('SELECT * FROM accounts WHERE id = ?')
      .get(accountId) as AccountDbRow | undefined;
    if (!row) return null;
    return {
      account: this.mapAccount(row),
      encryptedTokens: row.encrypted_tokens,
    };
  }

  public findAccountByEmail(email: string): StoredAccountRow | null {
    const row = this.db
      .prepare('SELECT * FROM accounts WHERE LOWER(email) = LOWER(?)')
      .get(email) as AccountDbRow | undefined;
    if (!row) return null;
    return {
      account: this.mapAccount(row),
      encryptedTokens: row.encrypted_tokens,
    };
  }

  public upsertAccount(params: {
    id: string;
    email: string;
    displayName: string;
    photoUrl: string | null;
    remoteName: string;
    encryptedTokens: string;
    status: AccountStatus;
    lastError: string | null;
    connectedAt?: string;
  }): GoogleAccount {
    const now = new Date().toISOString();
    const connectedAt = params.connectedAt ?? now;
    this.db
      .prepare(
        `INSERT INTO accounts (
          id, email, display_name, photo_url, remote_name,
          encrypted_tokens, status, last_error, connected_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          email = excluded.email,
          display_name = excluded.display_name,
          photo_url = excluded.photo_url,
          encrypted_tokens = excluded.encrypted_tokens,
          status = excluded.status,
          last_error = excluded.last_error,
          updated_at = excluded.updated_at`
      )
      .run(
        params.id,
        params.email,
        params.displayName,
        params.photoUrl,
        params.remoteName,
        params.encryptedTokens,
        params.status,
        params.lastError,
        connectedAt,
        now
      );

    const saved = this.getAccountWithTokens(params.id);
    if (!saved) {
      throw new Error('Failed to persist Google account record.');
    }
    return saved.account;
  }

  public updateAccountTokensAndStatus(
    accountId: string,
    encryptedTokens: string | null,
    status: AccountStatus,
    lastError: string | null
  ): void {
    const now = new Date().toISOString();
    if (encryptedTokens !== null) {
      this.db
        .prepare(
          `UPDATE accounts
           SET encrypted_tokens = ?, status = ?, last_error = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(encryptedTokens, status, lastError, now, accountId);
    } else {
      this.db
        .prepare(
          `UPDATE accounts
           SET status = ?, last_error = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(status, lastError, now, accountId);
    }
  }

  public deleteAccount(accountId: string): void {
    this.db.prepare('DELETE FROM accounts WHERE id = ?').run(accountId);
  }

  // Storage Quotas
  public upsertQuota(quota: StorageQuota): void {
    this.db
      .prepare(
        `INSERT INTO storage_quotas (
          account_id, limit_bytes, usage_bytes, usage_in_drive_bytes,
          usage_in_trash_bytes, available_bytes, unlimited, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(account_id) DO UPDATE SET
          limit_bytes = excluded.limit_bytes,
          usage_bytes = excluded.usage_bytes,
          usage_in_drive_bytes = excluded.usage_in_drive_bytes,
          usage_in_trash_bytes = excluded.usage_in_trash_bytes,
          available_bytes = excluded.available_bytes,
          unlimited = excluded.unlimited,
          updated_at = excluded.updated_at`
      )
      .run(
        quota.accountId,
        quota.limitBytes,
        quota.usageBytes,
        quota.usageInDriveBytes,
        quota.usageInTrashBytes,
        quota.availableBytes,
        quota.unlimited ? 1 : 0,
        quota.updatedAt
      );
  }

  public listQuotas(): Record<string, StorageQuota> {
    const rows = this.db
      .prepare('SELECT * FROM storage_quotas')
      .all() as unknown as QuotaDbRow[];
    const result: Record<string, StorageQuota> = {};
    for (const row of rows) {
      result[row.account_id] = {
        accountId: row.account_id,
        limitBytes: row.limit_bytes,
        usageBytes: row.usage_bytes,
        usageInDriveBytes: row.usage_in_drive_bytes,
        usageInTrashBytes: row.usage_in_trash_bytes,
        availableBytes: row.available_bytes,
        unlimited: row.unlimited === 1,
        updatedAt: row.updated_at,
      };
    }
    return result;
  }

  // Mounts
  private mapMount(row: MountDbRow): MountConfig {
    return {
      id: row.id,
      accountId: row.account_id,
      driveLetter: row.drive_letter,
      volumeName: row.volume_name,
      vfsCacheMode: row.vfs_cache_mode as VfsCacheMode,
      vfsCacheMaxSizeMb: row.vfs_cache_max_size_mb,
      autoMount: row.auto_mount === 1,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  public listMounts(): MountConfig[] {
    const rows = this.db
      .prepare('SELECT * FROM mounts ORDER BY created_at ASC')
      .all() as unknown as MountDbRow[];
    return rows.map((row) => this.mapMount(row));
  }

  public getMount(mountId: string): MountConfig | null {
    const row = this.db
      .prepare('SELECT * FROM mounts WHERE id = ?')
      .get(mountId) as MountDbRow | undefined;
    return row ? this.mapMount(row) : null;
  }

  public upsertMount(mount: MountConfig): MountConfig {
    this.db
      .prepare(
        `INSERT INTO mounts (
          id, account_id, drive_letter, volume_name, vfs_cache_mode,
          vfs_cache_max_size_mb, auto_mount, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          account_id = excluded.account_id,
          drive_letter = excluded.drive_letter,
          volume_name = excluded.volume_name,
          vfs_cache_mode = excluded.vfs_cache_mode,
          vfs_cache_max_size_mb = excluded.vfs_cache_max_size_mb,
          auto_mount = excluded.auto_mount,
          updated_at = excluded.updated_at`
      )
      .run(
        mount.id,
        mount.accountId,
        mount.driveLetter,
        mount.volumeName,
        mount.vfsCacheMode,
        mount.vfsCacheMaxSizeMb,
        mount.autoMount ? 1 : 0,
        mount.createdAt,
        mount.updatedAt
      );
    const saved = this.getMount(mount.id);
    if (!saved) {
      throw new Error('Failed to persist mount configuration.');
    }
    return saved;
  }

  public deleteMount(mountId: string): void {
    this.db.prepare('DELETE FROM mounts WHERE id = ?').run(mountId);
  }

  // Persisted detached mount sessions
  private mapMountSession(row: MountSessionDbRow): StoredMountSession {
    return {
      mountId: row.mount_id,
      driveLetter: row.drive_letter,
      remoteName: row.remote_name,
      pid: row.pid,
      rcPort: row.rc_port,
      rcUser: row.rc_user,
      rcPassEnc: row.rc_pass_enc,
      logFilePath: row.log_file_path,
      startedAt: row.started_at,
    };
  }

  public upsertMountSession(session: StoredMountSession): void {
    this.db
      .prepare(
        `INSERT INTO mount_sessions (
          mount_id, drive_letter, remote_name, pid, rc_port, rc_user, rc_pass_enc, log_file_path, started_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(mount_id) DO UPDATE SET
          drive_letter = excluded.drive_letter,
          remote_name = excluded.remote_name,
          pid = excluded.pid,
          rc_port = excluded.rc_port,
          rc_user = excluded.rc_user,
          rc_pass_enc = excluded.rc_pass_enc,
          log_file_path = excluded.log_file_path,
          started_at = excluded.started_at`
      )
      .run(
        session.mountId,
        session.driveLetter,
        session.remoteName,
        session.pid,
        session.rcPort,
        session.rcUser,
        session.rcPassEnc,
        session.logFilePath,
        session.startedAt
      );
  }

  public listMountSessions(): StoredMountSession[] {
    const rows = this.db
      .prepare('SELECT * FROM mount_sessions')
      .all() as unknown as MountSessionDbRow[];
    return rows.map((row) => this.mapMountSession(row));
  }

  public getMountSession(mountId: string): StoredMountSession | null {
    const row = this.db
      .prepare('SELECT * FROM mount_sessions WHERE mount_id = ?')
      .get(mountId) as MountSessionDbRow | undefined;
    return row ? this.mapMountSession(row) : null;
  }

  public deleteMountSession(mountId: string): void {
    this.db.prepare('DELETE FROM mount_sessions WHERE mount_id = ?').run(mountId);
  }

  // Logs
  public insertLog(
    timestamp: string,
    level: LogLevel,
    scope: string,
    message: string,
    meta: string | null
  ): LogEntry {
    const result = this.db
      .prepare(
        'INSERT INTO logs (timestamp, level, scope, message, meta) VALUES (?, ?, ?, ?, ?)'
      )
      .run(timestamp, level, scope, message, meta);

    // Keep SQLite logs bounded to latest 2000 records
    this.db
      .prepare(
        `DELETE FROM logs WHERE id <= (
          SELECT id FROM logs ORDER BY id DESC LIMIT 1 OFFSET 2000
        )`
      )
      .run();

    return {
      id: Number(result.lastInsertRowid),
      timestamp,
      level,
      scope,
      message,
      meta,
    };
  }

  public listLogs(limit = 250): LogEntry[] {
    const safeLimit = Math.max(1, Math.min(limit, 1000));
    const rows = this.db
      .prepare('SELECT * FROM logs ORDER BY id DESC LIMIT ?')
      .all(safeLimit) as unknown as LogDbRow[];
    return rows.map((row) => ({
      id: row.id,
      timestamp: row.timestamp,
      level: row.level as LogLevel,
      scope: row.scope,
      message: row.message,
      meta: row.meta,
    }));
  }

  public clearLogs(): void {
    this.db.prepare('DELETE FROM logs').run();
  }
}
