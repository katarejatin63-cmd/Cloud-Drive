import type { StorageQuota } from '../../shared/types';
import type { AuthService } from './authService';
import type { DatabaseService } from './databaseService';
import type { LoggerService } from './loggerService';

interface DriveAboutResponse {
  user?: {
    displayName?: string;
    emailAddress?: string;
    photoLink?: string;
  };
  storageQuota?: {
    limit?: string;
    usage?: string;
    usageInDrive?: string;
    usageInTrash?: string;
  };
  error?: {
    code?: number;
    message?: string;
  };
}

const DRIVE_ABOUT_URL =
  'https://www.googleapis.com/drive/v3/about?fields=user(displayName,emailAddress,photoLink),storageQuota(limit,usage,usageInDrive,usageInTrash)';

function parseByteString(raw?: string): number {
  if (!raw) return 0;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

export class StorageService {
  private readonly db: DatabaseService;
  private readonly auth: AuthService;
  private readonly logger: LoggerService;

  constructor(db: DatabaseService, auth: AuthService, logger: LoggerService) {
    this.db = db;
    this.auth = auth;
    this.logger = logger;
  }

  public listCachedQuotas(): Record<string, StorageQuota> {
    return this.db.listQuotas();
  }

  public async refreshQuota(accountId: string): Promise<StorageQuota> {
    let tokens = await this.auth.getValidTokens(accountId);
    let res = await fetch(DRIVE_ABOUT_URL, {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    });

    if (res.status === 401) {
      tokens = await this.auth.refreshAccountTokens(accountId, tokens);
      res = await fetch(DRIVE_ABOUT_URL, {
        headers: { Authorization: `Bearer ${tokens.access_token}` },
      });
    }

    const data = (await res.json()) as DriveAboutResponse;
    if (!res.ok || !data.storageQuota) {
      const msg = data.error?.message || `Google Drive API returned HTTP ${res.status}`;
      this.logger.error('storage', 'Failed to fetch Drive storage quota', {
        accountId,
        status: res.status,
        message: msg,
      });
      throw new Error(`Unable to fetch Drive storage info: ${msg}`);
    }

    const rawLimit = data.storageQuota.limit;
    const limitBytes = rawLimit !== undefined ? parseByteString(rawLimit) : null;
    const unlimited = limitBytes === null;
    const usageBytes = parseByteString(data.storageQuota.usage);
    const usageInDriveBytes = parseByteString(data.storageQuota.usageInDrive);
    const usageInTrashBytes = parseByteString(data.storageQuota.usageInTrash);
    const availableBytes =
      limitBytes !== null ? Math.max(0, limitBytes - usageBytes) : null;

    const quota: StorageQuota = {
      accountId,
      limitBytes,
      usageBytes,
      usageInDriveBytes,
      usageInTrashBytes,
      availableBytes,
      unlimited,
      updatedAt: new Date().toISOString(),
    };

    this.db.upsertQuota(quota);
    this.logger.info('storage', 'Updated Google Drive storage quota', {
      accountId,
      limitBytes,
      usageBytes,
    });
    return quota;
  }
}
