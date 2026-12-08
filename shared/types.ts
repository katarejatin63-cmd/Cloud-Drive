export type PageId = 'dashboard' | 'drives' | 'mounts' | 'settings';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export type VfsCacheMode = 'off' | 'minimal' | 'writes' | 'full';

export type AccountStatus = 'connected' | 'token_expired' | 'revoked' | 'error';

export type MountLifecycleStatus =
  | 'unmounted'
  | 'mounting'
  | 'mounted'
  | 'unmounting'
  | 'error';

export interface AppMetadata {
  name: string;
  version: string;
  platform: string;
  arch: string;
  electronVersion: string;
  nodeVersion: string;
  userDataPath: string;
  logsPath: string;
}

export interface WinFspStatus {
  installed: boolean;
  version: string | null;
  installPath: string | null;
  serviceRunning: boolean;
  serviceStatus: string;
  detail: string;
}

export interface RcloneStatus {
  installed: boolean;
  source: 'bundled' | 'custom' | 'system' | 'missing';
  executablePath: string | null;
  version: string | null;
  detail: string;
}

export interface DriveLetterInfo {
  letter: string;
  drive: string;
  inUse: boolean;
  volumeName: string | null;
  fileSystem: string | null;
  freeBytes: number | null;
  totalBytes: number | null;
  managedByCloudDrive: boolean;
}

export interface EnvironmentStatus {
  winfsp: WinFspStatus;
  rclone: RcloneStatus;
  driveLetters: DriveLetterInfo[];
  systemDiskFreeBytes: number | null;
  checkedAt: string;
}

export interface OAuthConfigStatus {
  configured: boolean;
  source: 'env' | 'settings' | 'none';
  clientIdMasked: string | null;
  hasClientSecret: boolean;
}

export interface GoogleAccount {
  id: string;
  email: string;
  displayName: string;
  photoUrl: string | null;
  remoteName: string;
  connectedAt: string;
  status: AccountStatus;
  lastError: string | null;
}

export interface StorageQuota {
  accountId: string;
  limitBytes: number | null;
  usageBytes: number;
  usageInDriveBytes: number;
  usageInTrashBytes: number;
  availableBytes: number | null;
  unlimited: boolean;
  updatedAt: string;
}

export interface MountConfig {
  id: string;
  accountId: string;
  driveLetter: string;
  volumeName: string;
  vfsCacheMode: VfsCacheMode;
  vfsCacheMaxSizeMb: number;
  autoMount: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface MountRuntimeState {
  mountId: string;
  accountId: string;
  driveLetter: string;
  remoteName: string;
  status: MountLifecycleStatus;
  pid: number | null;
  startedAt: string | null;
  lastError: string | null;
  recentStderr: string[];
  detectedExternally: boolean;
  backgroundSession: boolean;
}

export interface AppSettings {
  launchOnStartup: boolean;
  closeToTray: boolean;
  keepMountsOnExit: boolean;
  cacheDirectory: string;
  defaultVfsCacheMode: VfsCacheMode;
  defaultVfsCacheMaxSizeMb: number;
  customRclonePath: string;
  oauthClientId: string;
  hasOauthClientSecret: boolean;
}

export interface UpdateAppSettingsInput {
  launchOnStartup?: boolean;
  closeToTray?: boolean;
  keepMountsOnExit?: boolean;
  cacheDirectory?: string;
  defaultVfsCacheMode?: VfsCacheMode;
  defaultVfsCacheMaxSizeMb?: number;
  customRclonePath?: string;
  oauthClientId?: string;
  oauthClientSecret?: string;
  clearOauthClientSecret?: boolean;
}

export interface CreateOrUpdateMountInput {
  id?: string;
  accountId: string;
  driveLetter: string;
  volumeName?: string;
  vfsCacheMode?: VfsCacheMode;
  vfsCacheMaxSizeMb?: number;
  autoMount?: boolean;
}

export interface LogEntry {
  id: number;
  timestamp: string;
  level: LogLevel;
  scope: string;
  message: string;
  meta: string | null;
}

export interface AppStateSnapshot {
  metadata: AppMetadata;
  environment: EnvironmentStatus;
  oauthConfig: OAuthConfigStatus;
  accounts: GoogleAccount[];
  quotas: Record<string, StorageQuota>;
  mounts: MountConfig[];
  mountStates: Record<string, MountRuntimeState>;
  settings: AppSettings;
}
