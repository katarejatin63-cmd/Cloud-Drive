import { contextBridge, ipcRenderer } from 'electron';
import { IPC_CHANNELS, type CloudDriveBridge } from '../shared/ipc';
import type {
  AppStateSnapshot,
  CreateOrUpdateMountInput,
  LogEntry,
  UpdateAppSettingsInput,
} from '../shared/types';

const cloudDriveApi: CloudDriveBridge = {
  getMetadata: () => ipcRenderer.invoke(IPC_CHANNELS.APP_GET_METADATA),
  getSnapshot: () => ipcRenderer.invoke(IPC_CHANNELS.APP_GET_SNAPSHOT),
  refreshEnvironment: () => ipcRenderer.invoke(IPC_CHANNELS.ENV_REFRESH),
  getOAuthConfigStatus: () => ipcRenderer.invoke(IPC_CHANNELS.AUTH_GET_CONFIG_STATUS),
  connectGoogleAccount: () => ipcRenderer.invoke(IPC_CHANNELS.AUTH_CONNECT_GOOGLE),
  disconnectAccount: (accountId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.AUTH_DISCONNECT_ACCOUNT, accountId),
  refreshStorageQuota: (accountId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.STORAGE_REFRESH_QUOTA, accountId),
  saveMountConfig: (input: CreateOrUpdateMountInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.MOUNTS_SAVE_CONFIG, input),
  deleteMountConfig: (mountId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.MOUNTS_DELETE_CONFIG, mountId),
  startMount: (mountId: string) => ipcRenderer.invoke(IPC_CHANNELS.MOUNTS_START, mountId),
  stopMount: (mountId: string) => ipcRenderer.invoke(IPC_CHANNELS.MOUNTS_STOP, mountId),
  openDriveInExplorer: (driveLetter: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.MOUNTS_OPEN_EXPLORER, driveLetter),
  getSettings: () => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_GET),
  updateSettings: (input: UpdateAppSettingsInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_UPDATE, input),
  browseCacheDirectory: () => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_BROWSE_CACHE_DIR),
  browseRcloneExecutable: () => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_BROWSE_RCLONE_EXE),
  listLogs: (limit?: number) => ipcRenderer.invoke(IPC_CHANNELS.LOGS_LIST, limit),
  clearLogs: () => ipcRenderer.invoke(IPC_CHANNELS.LOGS_CLEAR),
  onStateChanged: (listener: (snapshot: AppStateSnapshot) => void) => {
    const wrapped = (_event: Electron.IpcRendererEvent, snapshot: AppStateSnapshot) => {
      listener(snapshot);
    };
    ipcRenderer.on(IPC_CHANNELS.EVENTS_STATE_CHANGED, wrapped);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.EVENTS_STATE_CHANGED, wrapped);
    };
  },
  onLogAppended: (listener: (entry: LogEntry) => void) => {
    const wrapped = (_event: Electron.IpcRendererEvent, entry: LogEntry) => {
      listener(entry);
    };
    ipcRenderer.on(IPC_CHANNELS.EVENTS_LOG_APPENDED, wrapped);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.EVENTS_LOG_APPENDED, wrapped);
    };
  },
};

contextBridge.exposeInMainWorld('cloudDrive', cloudDriveApi);
