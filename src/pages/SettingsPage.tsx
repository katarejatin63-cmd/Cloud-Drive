import { useEffect, useState } from 'react';
import { FolderSearch, RefreshCw, Save, ShieldCheck, Trash2 } from 'lucide-react';
import { StatusBadge } from '@/components/StatusBadge';
import { formatBytes, formatTimeOnly } from '@/utils/format';
import type {
  AppStateSnapshot,
  LogEntry,
  LogLevel,
  UpdateAppSettingsInput,
  VfsCacheMode,
} from '@shared/types';

interface SettingsPageProps {
  snapshot: AppStateSnapshot;
  logs: LogEntry[];
  busyKey: string | null;
  onUpdateSettings: (input: UpdateAppSettingsInput) => Promise<void>;
  onRefreshEnv: () => Promise<void>;
  onRefreshLogs: () => Promise<void>;
  onClearLogs: () => Promise<void>;
}

export function SettingsPage({
  snapshot,
  logs,
  busyKey,
  onUpdateSettings,
  onRefreshEnv,
  onRefreshLogs,
  onClearLogs,
}: SettingsPageProps) {
  const { settings, environment, oauthConfig, metadata } = snapshot;

  const [launchOnStartup, setLaunchOnStartup] = useState(settings.launchOnStartup);
  const [closeToTray, setCloseToTray] = useState(settings.closeToTray);
  const [keepMountsOnExit, setKeepMountsOnExit] = useState(settings.keepMountsOnExit);
  const [cacheDirectory, setCacheDirectory] = useState(settings.cacheDirectory);
  const [defaultVfsCacheMode, setDefaultVfsCacheMode] = useState<VfsCacheMode>(
    settings.defaultVfsCacheMode
  );
  const [defaultVfsCacheMaxSizeMb, setDefaultVfsCacheMaxSizeMb] = useState(
    settings.defaultVfsCacheMaxSizeMb
  );
  const [customRclonePath, setCustomRclonePath] = useState(settings.customRclonePath);
  const [oauthClientId, setOauthClientId] = useState(settings.oauthClientId);
  const [oauthClientSecret, setOauthClientSecret] = useState('');
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [logFilter, setLogFilter] = useState<'all' | LogLevel>('all');

  useEffect(() => {
    setLaunchOnStartup(settings.launchOnStartup);
    setCloseToTray(settings.closeToTray);
    setKeepMountsOnExit(settings.keepMountsOnExit);
    setCacheDirectory(settings.cacheDirectory);
    setDefaultVfsCacheMode(settings.defaultVfsCacheMode);
    setDefaultVfsCacheMaxSizeMb(settings.defaultVfsCacheMaxSizeMb);
    setCustomRclonePath(settings.customRclonePath);
    setOauthClientId(settings.oauthClientId);
  }, [settings]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavedNotice(null);
    await onUpdateSettings({
      launchOnStartup,
      closeToTray,
      keepMountsOnExit,
      cacheDirectory,
      defaultVfsCacheMode,
      defaultVfsCacheMaxSizeMb,
      customRclonePath,
      oauthClientId,
      ...(oauthClientSecret.trim() ? { oauthClientSecret: oauthClientSecret.trim() } : {}),
    });
    setOauthClientSecret('');
    setSavedNotice('Settings saved.');
  };

  const handleBrowseCacheDir = async () => {
    const selected = await window.cloudDrive.browseCacheDirectory();
    if (selected) setCacheDirectory(selected);
  };

  const handleBrowseRclone = async () => {
    const selected = await window.cloudDrive.browseRcloneExecutable();
    if (selected) setCustomRclonePath(selected);
  };

  const filteredLogs =
    logFilter === 'all' ? logs : logs.filter((entry) => entry.level === logFilter);

  return (
    <div className="stack">
      <div className="page-header">
        <div>
          <h1 className="page-title">Settings</h1>
          <p className="page-subtitle">
            Startup behavior, VFS cache limits, Rclone & WinFsp diagnostics, OAuth setup, and logs.
          </p>
        </div>
      </div>

      {savedNotice && <div className="banner banner-success">{savedNotice}</div>}

      <div className="two-col-grid">
        <div className="card">
          <div className="card-header">
            <h2 className="card-title">WinFsp Detection</h2>
            {environment.winfsp.installed && environment.winfsp.serviceRunning ? (
              <StatusBadge tone="green" label="Installed & Running" />
            ) : environment.winfsp.installed ? (
              <StatusBadge tone="amber" label={environment.winfsp.serviceStatus} />
            ) : (
              <StatusBadge tone="red" label="Not Installed" />
            )}
          </div>
          <div className="kv-list">
            <div className="kv-row">
              <span className="kv-key">DLL Version</span>
              <span className="kv-val">{environment.winfsp.version ?? '—'}</span>
            </div>
            <div className="kv-row">
              <span className="kv-key">Install Directory</span>
              <span className="kv-val">{environment.winfsp.installPath ?? 'Not detected'}</span>
            </div>
            <div className="kv-row">
              <span className="kv-key">WinFsp.Launcher Service</span>
              <span className="kv-val">{environment.winfsp.serviceStatus}</span>
            </div>
          </div>
          <p className="card-muted" style={{ marginTop: '10px' }}>
            {environment.winfsp.detail}
          </p>
        </div>

        <div className="card">
          <div className="card-header">
            <h2 className="card-title">Rclone Detection</h2>
            {environment.rclone.installed ? (
              <StatusBadge
                tone="green"
                label={`${environment.rclone.version ?? 'Detected'} (${environment.rclone.source})`}
              />
            ) : (
              <StatusBadge tone="red" label="Missing" />
            )}
          </div>
          <div className="kv-list">
            <div className="kv-row">
              <span className="kv-key">Resolved Binary</span>
              <span className="kv-val">{environment.rclone.executablePath ?? 'Not found'}</span>
            </div>
            <div className="kv-row">
              <span className="kv-key">Detection Priority</span>
              <span className="kv-val">Bundled → Custom → System PATH / WinGet</span>
            </div>
          </div>
          <div style={{ marginTop: '12px' }}>
            <button
              type="button"
              className="btn btn-sm"
              disabled={busyKey === 'env'}
              onClick={() => void onRefreshEnv()}
            >
              <RefreshCw size={13} />
              {busyKey === 'env' ? 'Checking...' : 'Re-check WinFsp & Rclone'}
            </button>
          </div>
        </div>
      </div>

      <form className="card stack" onSubmit={(e) => void handleSave(e)}>
        <div className="card-header" style={{ marginBottom: 0 }}>
          <h2 className="card-title">Application, Cache & Engine Configuration</h2>
          {environment.systemDiskFreeBytes !== null && (
            <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
              C: Free Space: {formatBytes(environment.systemDiskFreeBytes)}
            </span>
          )}
        </div>

        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={closeToTray}
            onChange={(e) => setCloseToTray(e.target.checked)}
          />
          <span>Minimize to Windows System Tray when closing the CloudDrive window</span>
        </label>

        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={keepMountsOnExit}
            onChange={(e) => setKeepMountsOnExit(e.target.checked)}
          />
          <span>Keep mounted drives active in the background even after quitting CloudDrive</span>
        </label>

        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={launchOnStartup}
            onChange={(e) => setLaunchOnStartup(e.target.checked)}
          />
          <span>Launch CloudDrive automatically on Windows startup (applies to packaged builds)</span>
        </label>

        <div className="form-grid">
          <label className="field">
            <span className="field-label">VFS Cache Directory</span>
            <div className="input-row">
              <input
                type="text"
                className="input"
                value={cacheDirectory}
                onChange={(e) => setCacheDirectory(e.target.value)}
              />
              <button type="button" className="btn btn-sm" onClick={() => void handleBrowseCacheDir()}>
                <FolderSearch size={14} />
                Browse
              </button>
            </div>
          </label>

          <label className="field">
            <span className="field-label">Custom rclone.exe Path (Optional)</span>
            <div className="input-row">
              <input
                type="text"
                className="input"
                value={customRclonePath}
                onChange={(e) => setCustomRclonePath(e.target.value)}
                placeholder="Leave blank to auto-detect"
              />
              <button type="button" className="btn btn-sm" onClick={() => void handleBrowseRclone()}>
                <FolderSearch size={14} />
                Browse
              </button>
            </div>
          </label>

          <label className="field">
            <span className="field-label">Default VFS Cache Mode</span>
            <select
              className="select"
              value={defaultVfsCacheMode}
              onChange={(e) => setDefaultVfsCacheMode(e.target.value as VfsCacheMode)}
            >
              <option value="writes">writes (Recommended — minimal local disk)</option>
              <option value="minimal">minimal</option>
              <option value="off">off</option>
              <option value="full">full</option>
            </select>
          </label>

          <label className="field">
            <span className="field-label">Default Max Cache Size (MB)</span>
            <input
              type="number"
              className="input"
              min={128}
              max={524288}
              step={128}
              value={defaultVfsCacheMaxSizeMb}
              onChange={(e) => setDefaultVfsCacheMaxSizeMb(Number(e.target.value))}
            />
          </label>
        </div>

        <div className="divider" style={{ margin: '4px 0' }} />

        <div className="card-header" style={{ marginBottom: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <ShieldCheck size={17} color="#2563eb" />
            <h3 className="card-title">Google OAuth 2.0 Desktop Credentials</h3>
          </div>
          {oauthConfig.configured ? (
            <StatusBadge tone="green" label={`Configured (${oauthConfig.source})`} />
          ) : (
            <StatusBadge tone="amber" label="Not Configured" />
          )}
        </div>

        <p className="card-muted">
          Credentials are never hardcoded and secrets are encrypted at rest via Windows DPAPI (
          <code>safeStorage</code>) in the main process. Environment variables{' '}
          <code>GOOGLE_CLIENT_ID</code> / <code>GOOGLE_CLIENT_SECRET</code> in <code>.env</code>{' '}
          take precedence when set.
        </p>

        <div className="form-grid">
          <label className="field">
            <span className="field-label">OAuth Desktop Client ID</span>
            <input
              type="text"
              className="input"
              value={oauthClientId}
              onChange={(e) => setOauthClientId(e.target.value)}
              placeholder="xxxxxxxxxx.apps.googleusercontent.com"
            />
          </label>

          <label className="field">
            <span className="field-label">
              OAuth Client Secret{' '}
              {settings.hasOauthClientSecret ? '(Stored encrypted — enter to replace)' : ''}
            </span>
            <input
              type="password"
              className="input"
              value={oauthClientSecret}
              onChange={(e) => setOauthClientSecret(e.target.value)}
              placeholder={
                settings.hasOauthClientSecret
                  ? '•••••••••••••••• (leave blank to keep existing)'
                  : 'Enter Desktop OAuth Client Secret'
              }
            />
          </label>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          {settings.hasOauthClientSecret ? (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => void onUpdateSettings({ clearOauthClientSecret: true })}
            >
              Clear Stored Secret
            </button>
          ) : (
            <span />
          )}

          <button
            type="submit"
            className="btn btn-primary"
            disabled={busyKey === 'settings'}
          >
            <Save size={15} />
            {busyKey === 'settings' ? 'Saving...' : 'Save Settings'}
          </button>
        </div>
      </form>

      <div className="card">
        <div className="card-header" style={{ flexWrap: 'wrap' }}>
          <div>
            <h2 className="card-title">Application Logs</h2>
            <p className="card-muted" style={{ marginTop: '2px' }}>
              Log directory: <code>{metadata.logsPath}</code>
            </p>
          </div>
          <div className="header-actions">
            <select
              className="select"
              style={{ width: 'auto' }}
              value={logFilter}
              onChange={(e) => setLogFilter(e.target.value as 'all' | LogLevel)}
            >
              <option value="all">All Levels</option>
              <option value="info">Info</option>
              <option value="warn">Warnings</option>
              <option value="error">Errors</option>
              <option value="debug">Debug</option>
            </select>
            <button type="button" className="btn btn-sm" onClick={() => void onRefreshLogs()}>
              <RefreshCw size={13} />
              Refresh
            </button>
            <button type="button" className="btn btn-danger btn-sm" onClick={() => void onClearLogs()}>
              <Trash2 size={13} />
              Clear
            </button>
          </div>
        </div>

        <div className="log-box">
          {filteredLogs.length === 0 ? (
            <div style={{ color: '#94a3b8' }}>No log entries recorded for this filter.</div>
          ) : (
            filteredLogs.map((entry) => (
              <div key={entry.id} className="log-line">
                <span style={{ color: '#64748b' }}>{formatTimeOnly(entry.timestamp)}</span>
                <span className={`log-level-${entry.level}`}>{entry.level.toUpperCase()}</span>
                <span style={{ color: '#cbd5e1' }}>[{entry.scope}]</span>
                <span>
                  {entry.message}
                  {entry.meta ? ` · ${entry.meta}` : ''}
                </span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
