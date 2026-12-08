import type {
  AppMetadata,
  AppSettings,
  AppStateSnapshot,
  CreateOrUpdateMountInput,
  EnvironmentStatus,
  GoogleAccount,
  LogEntry,
  MountConfig,
  MountRuntimeState,
  OAuthConfigStatus,
  StorageQuota,
  UpdateAppSettingsInput,
} from './types';

export const IPC_CHANNELS = {
  APP_GET_METADATA: 'app:get-metadata',
  APP_GET_SNAPSHOT: 'app:get-snapshot',
  ENV_REFRESH: 'env:refresh',
  AUTH_GET_CONFIG_STATUS: 'auth:get-config-status',
  AUTH_CONNECT_GOOGLE: 'auth:connect-google',
  AUTH_DISCONNECT_ACCOUNT: 'auth:disconnect-account',
  STORAGE_REFRESH_QUOTA: 'storage:refresh-quota',
  MOUNTS_SAVE_CONFIG: 'mounts:save-config',
  MOUNTS_DELETE_CONFIG: 'mounts:delete-config',
  MOUNTS_START: 'mounts:start',
  MOUNTS_STOP: 'mounts:stop',
  MOUNTS_OPEN_EXPLORER: 'mounts:open-explorer',
  SETTINGS_GET: 'settings:get',
  SETTINGS_UPDATE: 'settings:update',
  SETTINGS_BROWSE_CACHE_DIR: 'settings:browse-cache-dir',
  SETTINGS_BROWSE_RCLONE_EXE: 'settings:browse-rclone-exe',
  LOGS_LIST: 'logs:list',
  LOGS_CLEAR: 'logs:clear',
  EVENTS_STATE_CHANGED: 'events:state-changed',
  EVENTS_LOG_APPENDED: 'events:log-appended',
} as const;

export interface CloudDriveBridge {
  getMetadata: () => Promise<AppMetadata>;
  getSnapshot: () => Promise<AppStateSnapshot>;
  refreshEnvironment: () => Promise<EnvironmentStatus>;
  getOAuthConfigStatus: () => Promise<OAuthConfigStatus>;
  connectGoogleAccount: () => Promise<GoogleAccount>;
  disconnectAccount: (accountId: string) => Promise<void>;
  refreshStorageQuota: (accountId: string) => Promise<StorageQuota>;
  saveMountConfig: (input: CreateOrUpdateMountInput) => Promise<MountConfig>;
  deleteMountConfig: (mountId: string) => Promise<void>;
  startMount: (mountId: string) => Promise<MountRuntimeState>;
  stopMount: (mountId: string) => Promise<MountRuntimeState>;
  openDriveInExplorer: (driveLetter: string) => Promise<void>;
  getSettings: () => Promise<AppSettings>;
  updateSettings: (input: UpdateAppSettingsInput) => Promise<AppSettings>;
  browseCacheDirectory: () => Promise<string | null>;
  browseRcloneExecutable: () => Promise<string | null>;
  listLogs: (limit?: number) => Promise<LogEntry[]>;
  clearLogs: () => Promise<void>;
  onStateChanged: (listener: (snapshot: AppStateSnapshot) => void) => () => void;
  onLogAppended: (listener: (entry: LogEntry) => void) => () => void;
}
