import {
  FolderOpen,
  HardDrive,
  Play,
  RefreshCw,
  Square,
  Trash2,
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

interface MyDrivesPageProps {
  snapshot: AppStateSnapshot;
  busyKey: string | null;
  onNavigate: (page: PageId) => void;
  onConnectGoogle: () => Promise<void>;
  onDisconnectAccount: (accountId: string) => Promise<void>;
  onRefreshQuota: (accountId: string) => Promise<void>;
  onStartMount: (mountId: string) => Promise<void>;
  onStopMount: (mountId: string) => Promise<void>;
  onOpenExplorer: (driveLetter: string) => Promise<void>;
}

export function MyDrivesPage({
  snapshot,
  busyKey,
  onNavigate,
  onConnectGoogle,
  onDisconnectAccount,
  onRefreshQuota,
  onStartMount,
  onStopMount,
  onOpenExplorer,
}: MyDrivesPageProps) {
  const { accounts, quotas, mounts, mountStates, oauthConfig, environment } = snapshot;
  const envReady =
    environment.winfsp.installed &&
    environment.winfsp.serviceRunning &&
    environment.rclone.installed;

  return (
    <div className="stack">
      <div className="page-header">
        <div>
          <h1 className="page-title">My Drives</h1>
          <p className="page-subtitle">
            Connected Google accounts, storage quotas, assigned drive letters, and mount statuses.
          </p>
        </div>
        <div className="header-actions">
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
          <div>
            <strong>OAuth credentials required.</strong> Configure your Google Cloud Desktop OAuth
            Client ID and Secret in Settings before linking a Google account.
          </div>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => onNavigate('settings')}
          >
            Open Settings
          </button>
        </div>
      )}

      {accounts.length === 0 ? (
        <div className="empty-state">
          <HardDrive size={30} color="#64748b" style={{ marginBottom: '10px' }} />
          <div style={{ fontWeight: 600, fontSize: '15px', marginBottom: '6px' }}>
            No Google Drive accounts connected
          </div>
          <p className="card-muted" style={{ maxWidth: '460px', margin: '0 auto 14px' }}>
            Connect a Google account using Google OAuth 2.0 to inspect storage quota and mount it as
            a virtual Windows drive.
          </p>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!oauthConfig.configured || busyKey === 'oauth'}
            onClick={() => void onConnectGoogle()}
          >
            <UserPlus size={15} />
            Connect Google Account
          </button>
        </div>
      ) : (
        <div className="stack">
          {accounts.map((account) => {
            const quota = quotas[account.id] ?? null;
            const accountMounts = mounts.filter((m) => m.accountId === account.id);
            const authBadge = getAccountStatusBadgeProps(account.status);
            const initials = (account.displayName || account.email)
              .slice(0, 2)
              .toUpperCase();

            return (
              <div key={account.id} className="card">
                <div className="card-header" style={{ flexWrap: 'wrap' }}>
                  <div className="account-row">
                    {account.photoUrl ? (
                      <img src={account.photoUrl} alt="" className="avatar" />
                    ) : (
                      <div className="avatar">{initials}</div>
                    )}
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span style={{ fontWeight: 700, fontSize: '15.5px' }}>
                          {account.displayName}
                        </span>
                        <StatusBadge tone={authBadge.tone} label={authBadge.label} />
                      </div>
                      <div style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>
                        {account.email}
                      </div>
                    </div>
                  </div>

                  <div className="header-actions">
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={busyKey === `quota:${account.id}`}
                      onClick={() => void onRefreshQuota(account.id)}
                    >
                      <RefreshCw size={13} />
                      {busyKey === `quota:${account.id}` ? 'Refreshing...' : 'Refresh Quota'}
                    </button>
                    {account.status !== 'connected' && (
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={!oauthConfig.configured || busyKey === 'oauth'}
                        onClick={() => void onConnectGoogle()}
                      >
                        Reconnect
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      disabled={busyKey === `disconnect:${account.id}`}
                      onClick={() => void onDisconnectAccount(account.id)}
                    >
                      <Trash2 size={13} />
                      Disconnect
                    </button>
                  </div>
                </div>

                {account.lastError && (
                  <div className="banner banner-error" style={{ marginBottom: '12px' }}>
                    {account.lastError}
                  </div>
                )}

                <div className="kv-list" style={{ marginBottom: '12px' }}>
                  <div className="kv-row">
                    <span className="kv-key">Rclone Remote</span>
                    <span className="kv-val">
                      <code>{account.remoteName}:</code>
                    </span>
                  </div>
                  <div className="kv-row">
                    <span className="kv-key">Connected</span>
                    <span className="kv-val">{formatDateTime(account.connectedAt)}</span>
                  </div>
                  <div className="kv-row">
                    <span className="kv-key">Storage Breakdown</span>
                    <span className="kv-val">
                      {quota
                        ? `${formatBytes(quota.usageInDriveBytes)} Drive · ${formatBytes(
                            quota.usageInTrashBytes
                          )} Trash · ${
                            quota.unlimited ? 'Unlimited' : formatBytes(quota.availableBytes)
                          } Free`
                        : 'Quota not fetched yet'}
                    </span>
                  </div>
                </div>

                {quota && (
                  <StorageBar
                    usedBytes={quota.usageBytes}
                    limitBytes={quota.limitBytes}
                    unlimited={quota.unlimited}
                    compact
                  />
                )}

                <div className="divider" />

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                  <span style={{ fontSize: '13px', fontWeight: 600 }}>Assigned Drive Letters</span>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => onNavigate('mounts')}
                  >
                    Configure in Mount Manager
                  </button>
                </div>

                {accountMounts.length === 0 ? (
                  <p className="card-muted">
                    No drive letter assigned yet. Use Mount Manager to assign a drive letter such as{' '}
                    <code>H:</code> or <code>G:</code> (when free).
                  </p>
                ) : (
                  <div className="stack" style={{ gap: '8px' }}>
                    {accountMounts.map((mount) => {
                      const state = mountStates[mount.id];
                      const status = state?.status ?? 'unmounted';
                      const badge = getMountStatusBadgeProps(status);
                      const isMounted = status === 'mounted';
                      const busyThis = busyKey === `mount:${mount.id}`;
                      return (
                        <div
                          key={mount.id}
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            gap: '12px',
                            padding: '10px 12px',
                            borderRadius: 'var(--radius-md)',
                            border: '1px solid var(--border-subtle)',
                            background: 'var(--bg-app)',
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                            <strong style={{ fontSize: '14px' }}>{mount.driveLetter}:</strong>
                            <span style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>
                              {mount.volumeName}
                            </span>
                            <StatusBadge tone={badge.tone} label={badge.label} />
                          </div>
                          <div className="header-actions">
                            {isMounted && (
                              <button
                                type="button"
                                className="btn btn-sm"
                                onClick={() => void onOpenExplorer(mount.driveLetter)}
                              >
                                <FolderOpen size={13} />
                                Explorer
                              </button>
                            )}
                            {isMounted ? (
                              <button
                                type="button"
                                className="btn btn-danger btn-sm"
                                disabled={busyThis}
                                onClick={() => void onStopMount(mount.id)}
                              >
                                <Square size={12} />
                                Unmount
                              </button>
                            ) : (
                              <button
                                type="button"
                                className="btn btn-primary btn-sm"
                                disabled={!envReady || busyThis}
                                onClick={() => void onStartMount(mount.id)}
                              >
                                <Play size={12} />
                                Mount
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
