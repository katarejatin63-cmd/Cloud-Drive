import { app, BrowserWindow, Menu, nativeImage, shell, Tray } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { IPC_CHANNELS } from '../shared/ipc';
import type { AppMetadata, AppStateSnapshot } from '../shared/types';
import { registerIpcHandlers } from './ipc/registerHandlers';
import { AuthService } from './services/authService';
import { CryptoService } from './services/cryptoService';
import { DatabaseService } from './services/databaseService';
import { EnvironmentService } from './services/environmentService';
import { LoggerService } from './services/loggerService';
import { MountService } from './services/mountService';
import { SettingsService } from './services/settingsService';
import { StorageService } from './services/storageService';

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let dbService: DatabaseService | null = null;
let settingsService: SettingsService | null = null;
let mountService: MountService | null = null;
let isQuitting = false;
let isShuttingDown = false;
let forceUnmountOnQuit = false;
let shownTrayBalloon = false;

const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
}

function resolveAppIcon(): Electron.NativeImage {
  const iconPath = app.isPackaged
    ? path.join(process.resourcesPath, 'icon.png')
    : path.join(app.getAppPath(), 'resources', 'icon.png');
  return fs.existsSync(iconPath)
    ? nativeImage.createFromPath(iconPath)
    : nativeImage.createEmpty();
}

function getMetadata(): AppMetadata {
  const userDataPath = app.getPath('userData');
  return {
    name: 'CloudDrive',
    version: app.getVersion(),
    platform: process.platform,
    arch: process.arch,
    electronVersion: process.versions.electron,
    nodeVersion: process.versions.node,
    userDataPath,
    logsPath: path.join(userDataPath, 'logs'),
  };
}

function showMainWindow(): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) {
      mainWindow.restore();
    }
    mainWindow.show();
    mainWindow.focus();
  }
}

function rebuildTrayMenu(snapshot?: AppStateSnapshot): void {
  if (!tray) return;

  const mountedStates = snapshot
    ? Object.values(snapshot.mountStates).filter((s) => s.status === 'mounted')
    : [];
  const mountItems: Electron.MenuItemConstructorOptions[] = [];

  if (mountedStates.length > 0) {
    mountItems.push({
      label: `Active Drives (${mountedStates.length})`,
      enabled: false,
    });
    for (const st of mountedStates) {
      mountItems.push({
        label: `Open ${st.driveLetter}: in File Explorer`,
        click: () => {
          void mountService?.openDriveInExplorer(st.driveLetter).catch(() => undefined);
        },
      });
      mountItems.push({
        label: `Unmount ${st.driveLetter}:`,
        click: () => {
          void mountService?.stopMount(st.mountId).catch(() => undefined);
        },
      });
    }
    mountItems.push({ type: 'separator' });
  } else {
    mountItems.push({
      label: 'No drives mounted',
      enabled: false,
    });
    mountItems.push({ type: 'separator' });
  }

  const menu = Menu.buildFromTemplate([
    {
      label: 'Open CloudDrive',
      click: () => showMainWindow(),
    },
    { type: 'separator' },
    ...mountItems,
    {
      label: 'Quit (Keep Drives Mounted)',
      click: () => {
        forceUnmountOnQuit = false;
        isQuitting = true;
        app.quit();
      },
    },
    ...(mountedStates.length > 0
      ? [
          {
            label: 'Unmount All & Quit',
            click: () => {
              forceUnmountOnQuit = true;
              isQuitting = true;
              app.quit();
            },
          } satisfies Electron.MenuItemConstructorOptions,
        ]
      : []),
  ]);

  tray.setContextMenu(menu);
  tray.setToolTip(
    mountedStates.length > 0
      ? `CloudDrive (${mountedStates.map((m) => `${m.driveLetter}:`).join(', ')} mounted)`
      : 'CloudDrive'
  );
}

async function createMainWindow(smokeServices?: {
  getSnapshot: () => Promise<AppStateSnapshot>;
}): Promise<void> {
  const preloadPath = path.join(__dirname, 'preload.js');
  const isSmokeTest = process.env.CLOUDDRIVE_SMOKE_TEST === '1';
  const appIcon = resolveAppIcon();

  mainWindow = new BrowserWindow({
    width: 1240,
    height: 800,
    minWidth: 960,
    minHeight: 640,
    title: 'CloudDrive',
    icon: appIcon.isEmpty() ? undefined : appIcon,
    backgroundColor: '#f6f9fc',
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });

  mainWindow.once('ready-to-show', () => {
    if (!isSmokeTest) {
      mainWindow?.show();
    }
  });

  mainWindow.on('close', (event) => {
    if (isQuitting || isSmokeTest) return;
    if (settingsService?.getSettings().closeToTray) {
      event.preventDefault();
      mainWindow?.hide();
      if (!shownTrayBalloon && tray && process.platform === 'win32') {
        const activeCount = mountService?.getManagedDriveLetters().size ?? 0;
        tray.displayBalloon({
          title: 'CloudDrive is running in the background',
          content:
            activeCount > 0
              ? 'Your mounted Google Drive remains accessible in File Explorer.'
              : 'Click the CloudDrive tray icon anytime to reopen.',
        });
        shownTrayBalloon = true;
      }
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    const devUrl = process.env.VITE_DEV_SERVER_URL;
    if (devUrl && url.startsWith(devUrl)) {
      return;
    }
    if (!url.startsWith('file://')) {
      event.preventDefault();
    }
  });

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    await mainWindow.loadURL(devServerUrl);
  } else {
    const rendererIndex = path.join(__dirname, '..', '..', 'dist', 'index.html');
    await mainWindow.loadFile(rendererIndex);
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  if (isSmokeTest && mainWindow && smokeServices) {
    try {
      const result = await mainWindow.webContents.executeJavaScript(`
        (async () => {
          const wait = (ms) => new Promise(r => setTimeout(r, ms));
          for (let i = 0; i < 150; i++) {
            const h1 = document.querySelector('h1.page-title');
            if (h1 && h1.textContent && h1.textContent.trim() === 'Dashboard') break;
            await wait(100);
          }
          const visited = [];
          for (const label of ['Dashboard', 'My Drives', 'Mount Manager', 'Settings']) {
            const btn = Array.from(document.querySelectorAll('nav button')).find(b => b.textContent && b.textContent.includes(label));
            if (!btn) throw new Error('Missing nav button: ' + label);
            btn.click();
            await wait(80);
            const heading = document.querySelector('h1.page-title')?.textContent?.trim();
            if (heading !== label) throw new Error('Expected heading ' + label + ', got ' + heading);
            visited.push(heading);
          }
          const snapshot = await window.cloudDrive.getSnapshot();
          return {
            ok: true,
            visitedPages: visited,
            oauthConfigured: snapshot.oauthConfig.configured,
            oauthSource: snapshot.oauthConfig.source,
            closeToTray: snapshot.settings.closeToTray,
            keepMountsOnExit: snapshot.settings.keepMountsOnExit,
            winfspInstalled: snapshot.environment.winfsp.installed,
            winfspVersion: snapshot.environment.winfsp.version,
            rcloneInstalled: snapshot.environment.rclone.installed,
            rcloneVersion: snapshot.environment.rclone.version
          };
        })()
      `);
      console.log('SMOKE_TEST_OK:', JSON.stringify(result));
      isQuitting = true;
      app.exit(0);
    } catch (err) {
      console.error('SMOKE_TEST_FAILED:', err);
      isQuitting = true;
      app.exit(1);
    }
  }
}

app.on('second-instance', () => {
  showMainWindow();
});

app.whenReady().then(async () => {
  const isSmokeTest = process.env.CLOUDDRIVE_SMOKE_TEST === '1';
  const userDataPath = app.getPath('userData');
  dbService = new DatabaseService(userDataPath);
  const logger = new LoggerService(userDataPath, dbService);
  const crypto = new CryptoService();
  settingsService = new SettingsService(dbService, crypto, logger);
  const environment = new EnvironmentService(settingsService, logger);
  const auth = new AuthService(dbService, crypto, settingsService, logger);
  const storage = new StorageService(dbService, auth, logger);

  let broadcastPending = false;
  let broadcastQueued = false;
  const getSnapshot = async (): Promise<AppStateSnapshot> => {
    const mountStates = mountService ? await mountService.getMountRuntimeStates() : {};
    const managedLetters = mountService
      ? mountService.getManagedDriveLetters()
      : new Set<string>();
    const env = await environment.getEnvironmentStatus(managedLetters);
    return {
      metadata: getMetadata(),
      environment: env,
      oauthConfig: settingsService!.getOAuthConfigStatus(),
      accounts: auth.listAccounts(),
      quotas: storage.listCachedQuotas(),
      mounts: mountService ? mountService.listMountConfigs() : [],
      mountStates,
      settings: settingsService!.getSettings(),
    };
  };

  const broadcastStateChanged = async (): Promise<void> => {
    if (broadcastPending) {
      broadcastQueued = true;
      return;
    }
    broadcastPending = true;
    try {
      do {
        broadcastQueued = false;
        const snapshot = await getSnapshot();
        rebuildTrayMenu(snapshot);
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send(IPC_CHANNELS.EVENTS_STATE_CHANGED, snapshot);
        }
      } while (broadcastQueued);
    } finally {
      broadcastPending = false;
    }
  };

  mountService = new MountService({
    userDataPath,
    db: dbService,
    crypto,
    auth,
    settings: settingsService,
    environment,
    logger,
    onStateChange: () => {
      void broadcastStateChanged();
    },
  });

  if (!isSmokeTest) {
    const appIcon = resolveAppIcon();
    tray = new Tray(appIcon);
    tray.on('click', () => showMainWindow());
    tray.on('double-click', () => showMainWindow());
    rebuildTrayMenu();
  }

  logger.info('app', 'CloudDrive main services initialized', {
    dpapiAvailable: crypto.isAvailable(),
    dbPath: dbService.getDatabasePath(),
  });

  registerIpcHandlers({
    getMetadata,
    getMainWindow: () => mainWindow,
    getSnapshot,
    broadcastStateChanged,
    logger,
    settings: settingsService,
    environment,
    auth,
    storage,
    mounts: mountService,
  });

  await createMainWindow({ getSnapshot });

  if (!isSmokeTest) {
    await mountService.startAutoMounts();
    void broadcastStateChanged();
  }
});

app.on('before-quit', (event) => {
  isQuitting = true;
  if (isShuttingDown) return;

  const isSmokeTest = process.env.CLOUDDRIVE_SMOKE_TEST === '1';
  if (isSmokeTest) {
    mountService?.cleanupWatchers();
    return;
  }

  const keepMounts = settingsService?.getSettings().keepMountsOnExit ?? true;
  const shouldUnmount = forceUnmountOnQuit || !keepMounts;

  if (shouldUnmount && mountService && mountService.getManagedDriveLetters().size > 0) {
    event.preventDefault();
    isShuttingDown = true;
    mountService
      .stopAllManagedMounts()
      .catch(() => undefined)
      .finally(() => {
        mountService?.cleanupWatchers();
        app.quit();
      });
  } else {
    mountService?.cleanupWatchers();
  }
});

app.on('will-quit', () => {
  tray?.destroy();
  tray = null;
  dbService?.close();
});

app.on('window-all-closed', () => {
  if (isQuitting || !tray || !settingsService?.getSettings().closeToTray) {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  }
});
