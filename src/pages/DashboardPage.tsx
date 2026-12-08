import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  ExternalLink,
  FolderOpen,
  HardDrive,
  Play,
  RefreshCw,
  Square,
  UserPlus,
} from 'lucide-react';
import {
  getAccountStatusBadgeProps,
  getMountStatusBadgeProps,
  StatusBadge,
} from '@/components/StatusBadge';
import { StorageBar } from '@/components/StorageBar';
import { formatBytes, formatDateTime } from '@/utils/format';
import type { AppStateSnapshot, PageId } from '@shared/types';

interface DashboardPageProps {
  snapshot: AppStateSnapshot;
  busyKey: string | null;
  onNavigate: (page: PageId) => void;
  onConnectGoogle: () => Promise<void>;
  onRefreshQuota: (accountId: string) => Promise<void>;
  onStartMount: (mountId: string) => Promise<void>;
  onStopMount: (mountId: string) => Promise<void>;
  onOpenExplorer: (driveLetter: string) => Promise<void>;
  onRefreshEnv: () => Promise<void>;
}

export function DashboardPage({
  snapshot,
  busyKey,
  onNavigate,
  onConnectGoogle,
  onRefreshQuota,
  onStartMount,
  onStopMount,
  onOpenExplorer,
  onRefreshEnv,
}: DashboardPageProps) {
  const { accounts, quotas, mounts, mountStates, environment, oauthConfig } = snapshot;

  const primaryAccount = accounts[0] ?? null;
  const primaryQuota = primaryAccount ? quotas[primaryAccount.id] ?? null : null;

  const quotaValues = accounts
    .map((acc) => quotas[acc.id])
    .filter((q): q is NonNullable<typeof q> => Boolean(q));

  const hasUnlimited = quotaValues.some((q) => q.unlimited);
  const totalLimitBytes =
    quotaValues.length > 0 && !hasUnlimited
      ? quotaValues.reduce((sum, q) => sum + (q.limitBytes ?? 0), 0)
      : null;
  const totalUsedBytes = quotaValues.reduce((sum, q) => sum + q.usageBytes, 0);
  const totalAvailableBytes =
    totalLimitBytes !== null ? Math.max(0, totalLimitBytes - totalUsedBytes) : null;

  const activeMountsCount = Object.values(mountStates).filter(
    (m) => m.status === 'mounted'
  ).length;
  const erroredMounts = Object.values(mountStates).filter((m) => m.status === 'error');

  const envReady =
    environment.winfsp.installed &&
    environment.winfsp.serviceRunning &&
    environment.rclone.installed;

  return (
    <div className="stack">
      <div className="page-header">
        <div>
          <h1 className="page-title">Dashboard</h1>
          <p className="page-subtitle">
            Cloud storage overview, virtual drive mount status, and quick actions.
          </p>
        </div>
        <div className="header-actions">
          <button
            type="button"
            className="btn"
            disabled={busyKey === 'env'}
            onClick={() => void onRefreshEnv()}
          >
            <RefreshCw size={15} />
            Check System
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busyKey === 'oauth' || !oauthConfig.configured}
            onClick={() => void onConnectGoogle()}
          >
            <UserPlus size={15} />
            {busyKey === 'oauth' ? 'Waiting for Google...' : 'Connect Google Account'}
          </button>
        </div>
      </div>

      {!oauthConfig.configured && (
        <div className="banner banner-warn">
          <div style={{ display: 'flex', gap: '10px', alignItems: 'flex-start' }}>
            <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: '2px' }} />
            <div>
              <strong>Google OAuth 2.0 credentials are not configured.</strong>
              <div style={{ marginTop: '2px' }}>
                Configure a Desktop App Client ID & Client Secret in Settings (or via{' '}
                <code>.env</code>) before connecting your Google Drive account.
              </div>
            </div>
          </div>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => onNavigate('settings')}
          >
            Configure OAuth
          </button>
        </div>
      )}

      {!envReady && (
        <div className="banner banner-error">
          <div style={{ display: 'flex', gap: '10px', alignItems: 'flex-start' }}>
            <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: '2px' }} />
            <div>
              <strong>Mount engine prerequisites need attention.</strong>
              <div style={{ marginTop: '2px' }}>
                {!environment.winfsp.installed && `${environment.winfsp.detail} `}
                {environment.winfsp.installed &&
                  !environment.winfsp.serviceRunning &&
                  `${environment.winfsp.detail} `}
                {!environment.rclone.installed && environment.rclone.detail}
              </div>
            </div>
          </div>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => onNavigate('settings')}
          >
            Inspect Dependencies
          </button>
        </div>
      )}

      {erroredMounts.map((errState) => (
        <div key={errState.mountId} className="banner banner-error">
          <div>
            <strong>Drive {errState.driveLetter}: mount error</strong>
            <div style={{ marginTop: '2px' }}>{errState.lastError}</div>
          </div>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => onNavigate('mounts')}
          >
            Open Mount Manager
          </button>
        </div>
      ))}

      <div className="card-grid">
        <div className="card">
          <div className="card-header">
            <span className="metric-label" style={{ marginBottom: 0 }}>
              Google Account
            </span>
            {primaryAccount ? (
              <StatusBadge {...getAccountStatusBadgeProps(primaryAccount.status)} />
            ) : (
              <StatusBadge tone="gray" label="Not Connected" />
            )}
          </div>
          <div className="metric-value" style={{ fontSize: '20px' }}>
            {primaryAccount ? primaryAccount.displayName : 'No account linked'}
          </div>
          <div className="metric-sub">
            {primaryAccount
              ? `${primaryAccount.email}${accounts.length > 1 ? ` (+${accounts.length - 1} more)` : ''}`
              : oauthConfig.configured
                ? 'Click "Connect Google Account" to sign in securely.'
                : 'OAuth configuration required in Settings.'}
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <span className="metric-label" style={{ marginBottom: 0 }}>
              Total Cloud Storage
            </span>
            <Cloud size={17} color="#2563eb" />
          </div>
          <div className="metric-value">
            {quotaValues.length === 0
              ? '—'
              : hasUnlimited
                ? 'Unlimited'
                : formatBytes(totalLimitBytes)}
          </div>
          <div className="metric-sub">
            {primaryQuota
              ? `Updated ${formatDateTime(primaryQuota.updatedAt)}`
              : 'Connect an account to read Drive quota'}
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <span className="metric-label" style={{ marginBottom: 0 }}>
              Used Storage
            </span>
            {primaryAccount && (
              <button
                type="button"
                className="btn btn-sm"
                disabled={busyKey === `quota:${primaryAccount.id}`}
                onClick={() => void onRefreshQuota(primaryAccount.id)}
              >
                <RefreshCw size={13} />
                Refresh
              </button>
            )}
          </div>
          <div className="metric-value">
            {quotaValues.length === 0 ? '—' : formatBytes(totalUsedBytes)}
          </div>
          <div className="metric-sub">
            {primaryQuota
              ? `${formatBytes(primaryQuota.usageInDriveBytes)} in Drive · ${formatBytes(
                  primaryQuota.usageInTrashBytes
                )} in Trash`
              : 'No quota data loaded'}
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <span className="metric-label" style={{ marginBottom: 0 }}>
              Available Storage
            </span>
            <HardDrive size={17} color="#059669" />
          </div>
          <div className="metric-value">
            {quotaValues.length === 0
              ? '—'
              : hasUnlimited
                ? 'Unlimited'
                : formatBytes(totalAvailableBytes)}
          </div>
          <div className="metric-sub">
            {environment.systemDiskFreeBytes !== null
              ? `Local C: free: ${formatBytes(environment.systemDiskFreeBytes)}`
              : 'Cloud-first streaming enabled'}
          </div>
        </div>
      </div>

      {primaryQuota && (
        <div className="card">
          <div className="card-header">
            <h2 className="card-title">Cloud Storage Utilization</h2>
            <span style={{ fontSize: '12.5px', color: 'var(--text-muted)' }}>
              Remote cloud storage only · local files are cached temporarily on demand
            </span>
          </div>
          <StorageBar
            usedBytes={totalUsedBytes}
            limitBytes={totalLimitBytes}
            unlimited={hasUnlimited}
          />
        </div>
      )}

      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">Virtual Drive Mounts</h2>
            <p className="card-muted" style={{ marginTop: '2px' }}>
              {activeMountsCount} active mount{activeMountsCount === 1 ? '' : 's'} ·{' '}
              {mounts.length} configured
            </p>
          </div>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => onNavigate('mounts')}
          >
            Manage Mounts
          </button>
        </div>

        {mounts.length === 0 ? (
          <div className="empty-state">
            <div style={{ fontWeight: 600, marginBottom: '6px' }}>
              No virtual drive mounts configured yet
            </div>
            <p className="card-muted" style={{ maxWidth: '460px', margin: '0 auto 14px' }}>
              {accounts.length === 0
                ? 'Connect a Google account first, then assign an available Windows drive letter in Mount Manager.'
                : 'Assign an available Windows drive letter to mount your Google Drive in File Explorer.'}
            </p>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => onNavigate(accounts.length === 0 ? 'drives' : 'mounts')}
            >
              {accounts.length === 0 ? 'Go to My Drives' : 'Configure Mount Point'}
            </button>
          </div>
        ) : (
          <div className="stack" style={{ gap: '12px' }}>
            {mounts.map((mount) => {
              const state = mountStates[mount.id];
              const status = state?.status ?? 'unmounted';
              const account = accounts.find((a) => a.id === mount.accountId);
              const badge = getMountStatusBadgeProps(status);
              const isMounted = status === 'mounted';
              const isTransitioning = status === 'mounting' || status === 'unmounting';
              const busyThis = busyKey === `mount:${mount.id}`;

              return (
                <div
                  key={mount.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '14px',
                    padding: '14px',
                    borderRadius: 'var(--radius-md)',
                    border: '1px solid var(--border-subtle)',
                    background: 'var(--bg-app)',
                    flexWrap: 'wrap',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
                    <div className="drive-badge">{mount.driveLetter}:</div>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span style={{ fontWeight: 600, fontSize: '14px' }}>
                          {mount.volumeName} ({mount.driveLetter}:)
                        </span>
                        <StatusBadge tone={badge.tone} label={badge.label} />
                        {state?.backgroundSession && (
                          <span className="pill pill-blue">Background</span>
                        )}
                      </div>
                      <div style={{ fontSize: '12.5px', color: 'var(--text-secondary)', marginTop: '3px' }}>
                        {account ? account.email : 'Unknown account'} · VFS cache:{' '}
                        <code>{mount.vfsCacheMode}</code> (max {mount.vfsCacheMaxSizeMb} MB)
                      </div>
                      {state?.lastError && (
                        <div style={{ fontSize: '12px', color: 'var(--red-600)', marginTop: '4px' }}>
                          {state.lastError}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="header-actions">
                    {isMounted && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => void onOpenExplorer(mount.driveLetter)}
                      >
                        <FolderOpen size={14} />
                        Open Explorer
                      </button>
                    )}

                    {isMounted ? (
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        disabled={busyThis || isTransitioning}
                        onClick={() => void onStopMount(mount.id)}
                      >
                        <Square size={13} />
                        {busyThis ? 'Unmounting...' : 'Unmount'}
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={!envReady || busyThis || isTransitioning}
                        onClick={() => void onStartMount(mount.id)}
                      >
                        <Play size={13} />
                        {busyThis || status === 'mounting' ? 'Mounting...' : 'Mount Drive'}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="two-col-grid">
        <div className="card">
          <div className="card-header">
            <h2 className="card-title">Mount Engine Diagnostics</h2>
            {envReady ? (
              <StatusBadge tone="green" label="Ready" />
            ) : (
              <StatusBadge tone="amber" label="Action Required" />
            )}
          </div>
          <div className="kv-list">
            <div className="kv-row">
              <span className="kv-key">WinFsp Driver</span>
              <span className="kv-val">
                {environment.winfsp.installed
                  ? `${environment.winfsp.version ?? 'Installed'} (${environment.winfsp.serviceStatus})`
                  : 'Missing'}
              </span>
            </div>
            <div className="kv-row">
              <span className="kv-key">Rclone Engine</span>
              <span className="kv-val">
                {environment.rclone.installed
                  ? `${environment.rclone.version ?? 'Detected'} (${environment.rclone.source})`
                  : 'Missing'}
              </span>
            </div>
            <div className="kv-row">
              <span className="kv-key">OAuth Configuration</span>
              <span className="kv-val">
                {oauthConfig.configured ? `Configured (${oauthConfig.source})` : 'Not configured'}
              </span>
            </div>
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <h2 className="card-title">Active Windows Drives</h2>
            <CheckCircle2 size={17} color="#2563eb" />
          </div>
          <p className="card-muted" style={{ marginBottom: '10px' }}>
            Occupied drive letters are automatically excluded when assigning new mounts.
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
            {environment.driveLetters
              .filter((d) => d.inUse)
              .map((d) => (
                <span key={d.letter} className="pill pill-gray">
                  {d.drive} {d.volumeName ? `(${d.volumeName})` : ''}
                  {d.managedByCloudDrive && <ExternalLink size={11} />}
                </span>
              ))}
          </div>
        </div>
      </div>
    </div>
  );
}
