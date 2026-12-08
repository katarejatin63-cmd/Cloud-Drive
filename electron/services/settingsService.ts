import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AppSettings,
  OAuthConfigStatus,
  UpdateAppSettingsInput,
  VfsCacheMode,
} from '../../shared/types';
import type { CryptoService } from './cryptoService';
import type { DatabaseService } from './databaseService';
import type { LoggerService } from './loggerService';

export interface ResolvedOAuthCredentials {
  clientId: string;
  clientSecret: string;
  source: 'env' | 'settings';
}

const VALID_VFS_MODES = new Set<VfsCacheMode>(['off', 'minimal', 'writes', 'full']);

function maskClientId(clientId: string): string {
  const trimmed = clientId.trim();
  if (trimmed.length <= 12) return 'Configured';
  return `${trimmed.slice(0, 8)}...${trimmed.slice(-16)}`;
}

function parseDotEnvFile(filePath: string): Record<string, string> {
  if (!fs.existsSync(filePath)) return {};
  const result: Record<string, string> = {};
  const content = fs.readFileSync(filePath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    let value = line.slice(eqIdx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    result[key] = value;
  }
  return result;
}

export class SettingsService {
  private readonly db: DatabaseService;
  private readonly crypto: CryptoService;
  private readonly logger: LoggerService;
  private readonly envVars: Record<string, string>;

  constructor(db: DatabaseService, crypto: CryptoService, logger: LoggerService) {
    this.db = db;
    this.crypto = crypto;
    this.logger = logger;
    this.envVars = this.loadDotEnv();
    this.ensureDefaultCacheDir();
  }

  private loadDotEnv(): Record<string, string> {
    const candidates = [
      path.join(process.cwd(), '.env'),
      path.join(path.dirname(process.execPath), '.env'),
      process.env.PORTABLE_EXECUTABLE_DIR
        ? path.join(process.env.PORTABLE_EXECUTABLE_DIR, '.env')
        : '',
      app.isPackaged ? '' : path.join(app.getAppPath(), '.env'),
      path.join(app.getPath('userData'), '.env'),
    ].filter(Boolean);

    const merged: Record<string, string> = {};
    for (const candidate of candidates) {
      Object.assign(merged, parseDotEnvFile(candidate));
    }
    return merged;
  }

  private getDefaultCacheDirectory(): string {
    return path.join(app.getPath('userData'), 'vfs-cache');
  }

  private ensureDefaultCacheDir(): void {
    const dir = this.db.getSetting('cacheDirectory') || this.getDefaultCacheDirectory();
    fs.mkdirSync(dir, { recursive: true });
  }

  public getSettings(): AppSettings {
    const launchOnStartup = this.db.getSetting('launchOnStartup') === 'true';
    const closeToTray = this.db.getSetting('closeToTray') !== 'false';
    const keepMountsOnExit = this.db.getSetting('keepMountsOnExit') !== 'false';
    const cacheDirectory = this.db.getSetting('cacheDirectory') || this.getDefaultCacheDirectory();
    const rawCacheMode = this.db.getSetting('defaultVfsCacheMode') as VfsCacheMode | null;
    const defaultVfsCacheMode =
      rawCacheMode && VALID_VFS_MODES.has(rawCacheMode) ? rawCacheMode : 'writes';
    const rawMaxSize = Number(this.db.getSetting('defaultVfsCacheMaxSizeMb') || '1024');
    const defaultVfsCacheMaxSizeMb =
      Number.isFinite(rawMaxSize) && rawMaxSize >= 128 ? Math.round(rawMaxSize) : 1024;
    const customRclonePath = this.db.getSetting('customRclonePath') || '';
    const oauthClientId = this.db.getSetting('oauthClientId') || '';
    const hasOauthClientSecret = Boolean(this.db.getSetting('oauthClientSecretEnc'));

    return {
      launchOnStartup,
      closeToTray,
      keepMountsOnExit,
      cacheDirectory,
      defaultVfsCacheMode,
      defaultVfsCacheMaxSizeMb,
      customRclonePath,
      oauthClientId,
      hasOauthClientSecret,
    };
  }

  public updateSettings(input: UpdateAppSettingsInput): AppSettings {
    if (typeof input.launchOnStartup === 'boolean') {
      this.db.setSetting('launchOnStartup', String(input.launchOnStartup));
      try {
        if (app.isPackaged) {
          app.setLoginItemSettings({ openAtLogin: input.launchOnStartup });
        }
      } catch (err) {
        this.logger.warn('settings', 'Could not update Windows login item setting', {
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    if (typeof input.closeToTray === 'boolean') {
      this.db.setSetting('closeToTray', String(input.closeToTray));
    }

    if (typeof input.keepMountsOnExit === 'boolean') {
      this.db.setSetting('keepMountsOnExit', String(input.keepMountsOnExit));
    }

    if (typeof input.cacheDirectory === 'string') {
      const normalized = path.resolve(input.cacheDirectory.trim() || this.getDefaultCacheDirectory());
      fs.mkdirSync(normalized, { recursive: true });
      this.db.setSetting('cacheDirectory', normalized);
    }

    if (input.defaultVfsCacheMode && VALID_VFS_MODES.has(input.defaultVfsCacheMode)) {
      this.db.setSetting('defaultVfsCacheMode', input.defaultVfsCacheMode);
    }

    if (typeof input.defaultVfsCacheMaxSizeMb === 'number') {
      const clamped = Math.max(128, Math.min(Math.round(input.defaultVfsCacheMaxSizeMb), 524288));
      this.db.setSetting('defaultVfsCacheMaxSizeMb', String(clamped));
    }

    if (typeof input.customRclonePath === 'string') {
      this.db.setSetting('customRclonePath', input.customRclonePath.trim());
    }

    if (typeof input.oauthClientId === 'string') {
      this.db.setSetting('oauthClientId', input.oauthClientId.trim());
    }

    if (input.clearOauthClientSecret) {
      this.db.deleteSetting('oauthClientSecretEnc');
    } else if (typeof input.oauthClientSecret === 'string' && input.oauthClientSecret.trim()) {
      const encrypted = this.crypto.encrypt(input.oauthClientSecret.trim());
      this.db.setSetting('oauthClientSecretEnc', encrypted);
    }

    this.logger.info('settings', 'Updated application settings');
    return this.getSettings();
  }

  public getOAuthConfigStatus(): OAuthConfigStatus {
    const envClientId = (process.env.GOOGLE_CLIENT_ID || this.envVars.GOOGLE_CLIENT_ID || '').trim();
    const envClientSecret = (
      process.env.GOOGLE_CLIENT_SECRET ||
      this.envVars.GOOGLE_CLIENT_SECRET ||
      ''
    ).trim();

    if (envClientId) {
      return {
        configured: true,
        source: 'env',
        clientIdMasked: maskClientId(envClientId),
        hasClientSecret: Boolean(envClientSecret),
      };
    }

    const storedClientId = (this.db.getSetting('oauthClientId') || '').trim();
    const storedSecretEnc = this.db.getSetting('oauthClientSecretEnc');
    if (storedClientId) {
      return {
        configured: true,
        source: 'settings',
        clientIdMasked: maskClientId(storedClientId),
        hasClientSecret: Boolean(storedSecretEnc),
      };
    }

    return {
      configured: false,
      source: 'none',
      clientIdMasked: null,
      hasClientSecret: false,
    };
  }

  public getResolvedOAuthCredentials(): ResolvedOAuthCredentials | null {
    const envClientId = (process.env.GOOGLE_CLIENT_ID || this.envVars.GOOGLE_CLIENT_ID || '').trim();
    const envClientSecret = (
      process.env.GOOGLE_CLIENT_SECRET ||
      this.envVars.GOOGLE_CLIENT_SECRET ||
      ''
    ).trim();
    if (envClientId) {
      return {
        clientId: envClientId,
        clientSecret: envClientSecret,
        source: 'env',
      };
    }

    const storedClientId = (this.db.getSetting('oauthClientId') || '').trim();
    if (!storedClientId) return null;

    const storedSecretEnc = this.db.getSetting('oauthClientSecretEnc');
    let clientSecret = '';
    if (storedSecretEnc) {
      clientSecret = this.crypto.decrypt(storedSecretEnc);
    }

    return {
      clientId: storedClientId,
      clientSecret,
      source: 'settings',
    };
  }
}
