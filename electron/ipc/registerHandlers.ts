import { app, BrowserWindow, dialog, ipcMain } from 'electron';
import { IPC_CHANNELS } from '../../shared/ipc';
import type {
  AppMetadata,
  AppStateSnapshot,
  CreateOrUpdateMountInput,
  LogEntry,
  UpdateAppSettingsInput,
} from '../../shared/types';
import type { AuthService } from '../services/authService';
import type { EnvironmentService } from '../services/environmentService';
import type { LoggerService } from '../services/loggerService';
import type { MountService } from '../services/mountService';
import type { SettingsService } from '../services/settingsService';
import type { StorageService } from '../services/storageService';

export interface CoreHandlerDeps {
  getMetadata: () => AppMetadata;
  getMainWindow: () => BrowserWindow | null;
  getSnapshot: () => Promise<AppStateSnapshot>;
  broadcastStateChanged: () => Promise<void>;
  logger: LoggerService;
  settings: SettingsService;
  environment: EnvironmentService;
  auth: AuthService;
  storage: StorageService;
  mounts: MountService;
}

export function registerIpcHandlers(deps: CoreHandlerDeps): void {
  ipcMain.handle(IPC_CHANNELS.APP_GET_METADATA, () => deps.getMetadata());

  ipcMain.handle(IPC_CHANNELS.APP_GET_SNAPSHOT, () => deps.getSnapshot());

  ipcMain.handle(IPC_CHANNELS.ENV_REFRESH, async () => {
    const status = await deps.environment.getEnvironmentStatus(
      deps.mounts.getManagedDriveLetters()
    );
    await deps.broadcastStateChanged();
    return status;
  });

  ipcMain.handle(IPC_CHANNELS.AUTH_GET_CONFIG_STATUS, () =>
    deps.settings.getOAuthConfigStatus()
  );

  ipcMain.handle(IPC_CHANNELS.AUTH_CONNECT_GOOGLE, async () => {
    const account = await deps.auth.connectGoogleAccount();
    try {
      await deps.storage.refreshQuota(account.id);
    } catch (err) {
      deps.logger.warn('storage', 'Connected account but initial quota refresh failed', {
        accountId: account.id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
    await deps.broadcastStateChanged();
    return account;
  });

  ipcMain.handle(IPC_CHANNELS.AUTH_DISCONNECT_ACCOUNT, async (_event, accountId: string) => {
    await deps.mounts.stopMountsForAccount(accountId);
    await deps.auth.disconnectAccount(accountId);
    await deps.broadcastStateChanged();
  });

  ipcMain.handle(IPC_CHANNELS.STORAGE_REFRESH_QUOTA, async (_event, accountId: string) => {
    const quota = await deps.storage.refreshQuota(accountId);
    await deps.broadcastStateChanged();
    return quota;
  });

  ipcMain.handle(
    IPC_CHANNELS.MOUNTS_SAVE_CONFIG,
    async (_event, input: CreateOrUpdateMountInput) => {
      const saved = deps.mounts.saveMountConfig(input);
      await deps.broadcastStateChanged();
      return saved;
    }
  );

  ipcMain.handle(IPC_CHANNELS.MOUNTS_DELETE_CONFIG, async (_event, mountId: string) => {
    await deps.mounts.deleteMountConfig(mountId);
    await deps.broadcastStateChanged();
  });

  ipcMain.handle(IPC_CHANNELS.MOUNTS_START, async (_event, mountId: string) => {
    const state = await deps.mounts.startMount(mountId);
    await deps.broadcastStateChanged();
    return state;
  });

  ipcMain.handle(IPC_CHANNELS.MOUNTS_STOP, async (_event, mountId: string) => {
    const state = await deps.mounts.stopMount(mountId);
    await deps.broadcastStateChanged();
    return state;
  });

  ipcMain.handle(IPC_CHANNELS.MOUNTS_OPEN_EXPLORER, async (_event, driveLetter: string) => {
    await deps.mounts.openDriveInExplorer(driveLetter);
  });

  ipcMain.handle(IPC_CHANNELS.SETTINGS_GET, () => deps.settings.getSettings());

  ipcMain.handle(
    IPC_CHANNELS.SETTINGS_UPDATE,
    async (_event, input: UpdateAppSettingsInput) => {
      const updated = deps.settings.updateSettings(input);
      await deps.broadcastStateChanged();
      return updated;
    }
  );

  ipcMain.handle(IPC_CHANNELS.SETTINGS_BROWSE_CACHE_DIR, async () => {
    const win = deps.getMainWindow();
    const options: Electron.OpenDialogOptions = {
      title: 'Select VFS Cache Directory',
      properties: ['openDirectory', 'createDirectory'],
      defaultPath: deps.settings.getSettings().cacheDirectory,
    };
    const res = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });

  ipcMain.handle(IPC_CHANNELS.SETTINGS_BROWSE_RCLONE_EXE, async () => {
    const win = deps.getMainWindow();
    const options: Electron.OpenDialogOptions = {
      title: 'Select rclone.exe Executable',
      properties: ['openFile'],
      filters: [{ name: 'Rclone Binary', extensions: ['exe'] }],
    };
    const res = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });

  ipcMain.handle(IPC_CHANNELS.LOGS_LIST, (_event, limit?: number): LogEntry[] =>
    deps.logger.list(limit)
  );

  ipcMain.handle(IPC_CHANNELS.LOGS_CLEAR, () => {
    deps.logger.clear();
  });

  deps.logger.onLogAppended((entry) => {
    const win = deps.getMainWindow();
    if (win && !win.isDestroyed()) {
      win.webContents.send(IPC_CHANNELS.EVENTS_LOG_APPENDED, entry);
    }
  });

  app.on('will-quit', () => {
    deps.logger.info('app', 'Application shutting down');
  });
}
