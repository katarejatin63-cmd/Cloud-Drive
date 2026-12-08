import { useCallback, useEffect, useState } from 'react';
import {
  Cloud,
  HardDrive,
  LayoutDashboard,
  Settings,
  Sliders,
  X,
} from 'lucide-react';
import { DashboardPage } from '@/pages/DashboardPage';
import { MountManagerPage } from '@/pages/MountManagerPage';
import { MyDrivesPage } from '@/pages/MyDrivesPage';
import { SettingsPage } from '@/pages/SettingsPage';
import type {
  AppStateSnapshot,
  CreateOrUpdateMountInput,
  LogEntry,
  PageId,
  UpdateAppSettingsInput,
} from '@shared/types';

const NAV_ITEMS: Array<{ id: PageId; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'drives', label: 'My Drives', icon: HardDrive },
  { id: 'mounts', label: 'Mount Manager', icon: Sliders },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export default function App() {
  const [activePage, setActivePage] = useState<PageId>('dashboard');
  const [snapshot, setSnapshot] = useState<AppStateSnapshot | null>(null);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const loadInitial = useCallback(async () => {
    try {
      const [initialSnapshot, initialLogs] = await Promise.all([
        window.cloudDrive.getSnapshot(),
        window.cloudDrive.listLogs(250),
      ]);
      setSnapshot(initialSnapshot);
      setLogs(initialLogs);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    void loadInitial();

    const unsubState = window.cloudDrive.onStateChanged((nextSnapshot) => {
      setSnapshot(nextSnapshot);
    });
    const unsubLogs = window.cloudDrive.onLogAppended((entry) => {
      setLogs((prev) => [entry, ...prev].slice(0, 250));
    });

    return () => {
      unsubState();
      unsubLogs();
    };
  }, [loadInitial]);

  const runAction = async (key: string, fn: () => Promise<unknown>) => {
    setActionError(null);
    setBusyKey(key);
    try {
      await fn();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyKey(null);
    }
  };

  const handleConnectGoogle = () =>
    runAction('oauth', () => window.cloudDrive.connectGoogleAccount());

  const handleDisconnectAccount = (accountId: string) =>
    runAction(`disconnect:${accountId}`, () =>
      window.cloudDrive.disconnectAccount(accountId)
    );

  const handleRefreshQuota = (accountId: string) =>
    runAction(`quota:${accountId}`, () =>
      window.cloudDrive.refreshStorageQuota(accountId)
    );

  const handleSaveMount = (input: CreateOrUpdateMountInput) =>
    runAction('save-mount', () => window.cloudDrive.saveMountConfig(input));

  const handleDeleteMount = (mountId: string) =>
    runAction(`mount:${mountId}`, () => window.cloudDrive.deleteMountConfig(mountId));

  const handleStartMount = (mountId: string) =>
    runAction(`mount:${mountId}`, () => window.cloudDrive.startMount(mountId));

  const handleStopMount = (mountId: string) =>
    runAction(`mount:${mountId}`, () => window.cloudDrive.stopMount(mountId));

  const handleOpenExplorer = (driveLetter: string) =>
    runAction(`explorer:${driveLetter}`, () =>
      window.cloudDrive.openDriveInExplorer(driveLetter)
    );

  const handleUpdateSettings = (input: UpdateAppSettingsInput) =>
    runAction('settings', () => window.cloudDrive.updateSettings(input));

  const handleRefreshEnv = () =>
    runAction('env', () => window.cloudDrive.refreshEnvironment());

  const handleRefreshLogs = async () => {
    const latest = await window.cloudDrive.listLogs(250);
    setLogs(latest);
  };

  const handleClearLogs = async () => {
    await window.cloudDrive.clearLogs();
    setLogs([]);
  };

  const activeMounts = snapshot
    ? Object.values(snapshot.mountStates).filter((s) => s.status === 'mounted').length
    : 0;

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div>
          <div className="brand">
            <div className="brand-mark">
              <Cloud size={20} strokeWidth={2.2} />
            </div>
            <div>
              <div className="brand-title">CloudDrive</div>
              <div className="brand-subtitle">Virtual Google Drive</div>
            </div>
          </div>

          <nav className="nav-list" aria-label="Primary Navigation">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`nav-item ${activePage === item.id ? 'active' : ''}`}
                  onClick={() => setActivePage(item.id)}
                >
                  <Icon size={17} />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="sidebar-footer">
          <div className="health-card">
            <div style={{ fontSize: '12px', fontWeight: 700, marginBottom: '6px' }}>
              Engine Status
            </div>
            <div className="health-row">
              <span>WinFsp</span>
              <span
                style={{
                  fontWeight: 600,
                  color: snapshot?.environment.winfsp.serviceRunning
                    ? 'var(--emerald-600)'
                    : 'var(--amber-600)',
                }}
              >
                {snapshot
                  ? snapshot.environment.winfsp.serviceRunning
                    ? 'Ready'
                    : snapshot.environment.winfsp.installed
                      ? snapshot.environment.winfsp.serviceStatus
                      : 'Missing'
                  : '...'}
              </span>
            </div>
            <div className="health-row">
              <span>Rclone</span>
              <span
                style={{
                  fontWeight: 600,
                  color: snapshot?.environment.rclone.installed
                    ? 'var(--emerald-600)'
                    : 'var(--red-600)',
                }}
              >
                {snapshot
                  ? snapshot.environment.rclone.installed
                    ? snapshot.environment.rclone.version ?? 'Ready'
                    : 'Missing'
                  : '...'}
              </span>
            </div>
            <div className="health-row">
              <span>Active Mounts</span>
              <span style={{ fontWeight: 600 }}>{activeMounts}</span>
            </div>
          </div>

          <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', padding: '0 4px' }}>
            {snapshot
              ? `v${snapshot.metadata.version} · Electron ${snapshot.metadata.electronVersion}`
              : 'Loading runtime...'}
          </div>
        </div>
      </aside>

      <main className="main-area">
        {actionError && (
          <div className="banner banner-error" style={{ marginBottom: '18px' }}>
            <div>{actionError}</div>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setActionError(null)}
              aria-label="Dismiss error"
            >
              <X size={13} />
            </button>
          </div>
        )}

        {!snapshot ? (
          <div className="card">
            <h2 className="card-title">Initializing CloudDrive</h2>
            <p className="card-muted">
              Inspecting WinFsp, Rclone, Windows drive letters, and local storage...
            </p>
          </div>
        ) : activePage === 'dashboard' ? (
          <DashboardPage
            snapshot={snapshot}
            busyKey={busyKey}
            onNavigate={setActivePage}
            onConnectGoogle={handleConnectGoogle}
            onRefreshQuota={handleRefreshQuota}
            onStartMount={handleStartMount}
            onStopMount={handleStopMount}
            onOpenExplorer={handleOpenExplorer}
            onRefreshEnv={handleRefreshEnv}
          />
        ) : activePage === 'drives' ? (
          <MyDrivesPage
            snapshot={snapshot}
            busyKey={busyKey}
            onNavigate={setActivePage}
            onConnectGoogle={handleConnectGoogle}
            onDisconnectAccount={handleDisconnectAccount}
            onRefreshQuota={handleRefreshQuota}
            onStartMount={handleStartMount}
            onStopMount={handleStopMount}
            onOpenExplorer={handleOpenExplorer}
          />
        ) : activePage === 'mounts' ? (
          <MountManagerPage
            snapshot={snapshot}
            busyKey={busyKey}
            onNavigate={setActivePage}
            onSaveMount={handleSaveMount}
            onDeleteMount={handleDeleteMount}
            onStartMount={handleStartMount}
            onStopMount={handleStopMount}
            onOpenExplorer={handleOpenExplorer}
          />
        ) : (
          <SettingsPage
            snapshot={snapshot}
            logs={logs}
            busyKey={busyKey}
            onUpdateSettings={handleUpdateSettings}
            onRefreshEnv={handleRefreshEnv}
            onRefreshLogs={handleRefreshLogs}
            onClearLogs={handleClearLogs}
          />
        )}
      </main>
    </div>
  );
}
