import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  FolderOpen,
  Play,
  Plus,
  Square,
  Trash2,
} from 'lucide-react';
import { getMountStatusBadgeProps, StatusBadge } from '@/components/StatusBadge';
import { formatBytes } from '@/utils/format';
import type {
  AppStateSnapshot,
  CreateOrUpdateMountInput,
  PageId,
  VfsCacheMode,
} from '@shared/types';

interface MountManagerPageProps {
  snapshot: AppStateSnapshot;
  busyKey: string | null;
  onNavigate: (page: PageId) => void;
  onSaveMount: (input: CreateOrUpdateMountInput) => Promise<void>;
  onDeleteMount: (mountId: string) => Promise<void>;
  onStartMount: (mountId: string) => Promise<void>;
  onStopMount: (mountId: string) => Promise<void>;
  onOpenExplorer: (driveLetter: string) => Promise<void>;
}

export function MountManagerPage({
  snapshot,
  busyKey,
  onNavigate,
  onSaveMount,
  onDeleteMount,
  onStartMount,
  onStopMount,
  onOpenExplorer,
}: MountManagerPageProps) {
  const { accounts, mounts, mountStates, environment, settings } = snapshot;

  const availableLetters = useMemo(
    () =>
      environment.driveLetters.filter(
        (d) =>
          d.letter !== 'C' &&
          !d.inUse &&
          !mounts.some((m) => m.driveLetter === d.letter)
      ),
    [environment.driveLetters, mounts]
  );

  const [accountId, setAccountId] = useState<string>(accounts[0]?.id ?? '');
  const [driveLetter, setDriveLetter] = useState<string>(
    availableLetters.find((d) => d.letter === 'G')?.letter ??
      availableLetters.find((d) => d.letter === 'H')?.letter ??
      availableLetters[0]?.letter ??
      'H'
  );
  const [volumeName, setVolumeName] = useState<string>('CloudDrive');
  const [vfsCacheMode, setVfsCacheMode] = useState<VfsCacheMode>(
    settings.defaultVfsCacheMode
  );
  const [vfsCacheMaxSizeMb, setVfsCacheMaxSizeMb] = useState<number>(
    settings.defaultVfsCacheMaxSizeMb
  );
  const [autoMount, setAutoMount] = useState<boolean>(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (!accountId && accounts[0]) {
      setAccountId(accounts[0].id);
    }
  }, [accountId, accounts]);

  useEffect(() => {
    const stillFree = availableLetters.some((d) => d.letter === driveLetter);
    if (!stillFree && availableLetters[0]) {
      setDriveLetter(
        availableLetters.find((d) => d.letter === 'H')?.letter ??
          availableLetters[0].letter
      );
    }
  }, [availableLetters, driveLetter]);

  const envReady =
    environment.winfsp.installed &&
    environment.winfsp.serviceRunning &&
    environment.rclone.installed;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    try {
      await onSaveMount({
        accountId,
        driveLetter,
        volumeName,
        vfsCacheMode,
        vfsCacheMaxSizeMb,
        autoMount,
      });
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="stack">
      <div className="page-header">
        <div>
          <h1 className="page-title">Mount Manager</h1>
          <p className="page-subtitle">
            Assign Windows drive letters, configure cloud-first VFS caching, and control live mounts.
          </p>
        </div>
      </div>

      {accounts.length === 0 ? (
        <div className="banner banner-info">
          <div>
            <strong>Connect a Google account first.</strong> Once an account is connected, you can
            bind it to a Windows drive letter here.
          </div>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => onNavigate('drives')}
          >
            Go to My Drives
          </button>
        </div>
      ) : (
        <form className="card stack" onSubmit={(e) => void handleSubmit(e)}>
          <div className="card-header" style={{ marginBottom: 0 }}>
            <h2 className="card-title">Create Virtual Drive Mount</h2>
            {environment.systemDiskFreeBytes !== null && (
              <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                Local C: free: {formatBytes(environment.systemDiskFreeBytes)}
              </span>
            )}
          </div>

          {formError && <div className="banner banner-error">{formError}</div>}

          <div className="form-grid">
            <label className="field">
              <span className="field-label">Google Account</span>
              <select
                className="select"
                value={accountId}
                onChange={(e) => setAccountId(e.target.value)}
                required
              >
                {accounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.displayName} ({acc.email})
                  </option>
                ))}
              </select>
            </label>

            <label className="field">
              <span className="field-label">Drive Letter</span>
              <select
                className="select"
                value={driveLetter}
                onChange={(e) => setDriveLetter(e.target.value)}
                required
              >
                {environment.driveLetters
                  .filter((d) => d.letter !== 'C')
                  .map((d) => {
                    const alreadyConfigured = mounts.some((m) => m.driveLetter === d.letter);
                    const disabled = d.inUse || alreadyConfigured;
                    let note = 'Available';
                    if (d.inUse) {
                      note = `In use${d.volumeName ? ` (${d.volumeName})` : ''}`;
                    } else if (alreadyConfigured) {
                      note = 'Assigned in CloudDrive';
                    }
                    return (
                      <option key={d.letter} value={d.letter} disabled={disabled}>
                        {d.drive} — {note}
                      </option>
                    );
                  })}
              </select>
            </label>

            <label className="field">
              <span className="field-label">Explorer Volume Label</span>
              <input
                type="text"
                className="input"
                maxLength={32}
                value={volumeName}
                onChange={(e) => setVolumeName(e.target.value)}
                placeholder="CloudDrive"
              />
            </label>

            <label className="field">
              <span className="field-label">VFS Cache Mode</span>
              <select
                className="select"
                value={vfsCacheMode}
                onChange={(e) => setVfsCacheMode(e.target.value as VfsCacheMode)}
              >
                <option value="writes">writes (Recommended — cloud-first)</option>
                <option value="minimal">minimal (Lightest local footprint)</option>
                <option value="off">off (Direct streaming only)</option>
                <option value="full">full (Range-cached random reads)</option>
              </select>
            </label>

            <label className="field">
              <span className="field-label">Max VFS Cache Size (MB)</span>
              <input
                type="number"
                className="input"
                min={128}
                max={524288}
                step={128}
                value={vfsCacheMaxSizeMb}
                onChange={(e) => setVfsCacheMaxSizeMb(Number(e.target.value))}
              />
              <span className="field-hint">
                Limits temporary local file cache ({formatBytes(vfsCacheMaxSizeMb * 1024 * 1024)}).
              </span>
            </label>
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '12px',
              flexWrap: 'wrap',
            }}
          >
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={autoMount}
                onChange={(e) => setAutoMount(e.target.checked)}
              />
              <span>Auto-mount when CloudDrive starts</span>
            </label>

            <button
              type="submit"
              className="btn btn-primary"
              disabled={busyKey === 'save-mount' || availableLetters.length === 0}
            >
              <Plus size={15} />
              {busyKey === 'save-mount' ? 'Saving...' : 'Add Mount Point'}
            </button>
          </div>
        </form>
      )}

      <div className="stack">
        {mounts.map((mount) => {
          const state = mountStates[mount.id];
          const status = state?.status ?? 'unmounted';
          const badge = getMountStatusBadgeProps(status);
          const account = accounts.find((a) => a.id === mount.accountId);
          const isMounted = status === 'mounted';
          const isTransitioning = status === 'mounting' || status === 'unmounting';
          const busyThis = busyKey === `mount:${mount.id}`;

          return (
            <div key={mount.id} className="card">
              <div className="card-header" style={{ flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
                  <div className="drive-badge">{mount.driveLetter}:</div>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      <span style={{ fontWeight: 700, fontSize: '15.5px' }}>
                        {mount.volumeName} ({mount.driveLetter}:)
                      </span>
                      <StatusBadge tone={badge.tone} label={badge.label} />
                      {state?.backgroundSession && (
                        <span className="pill pill-blue">Background Session</span>
                      )}
                      {state?.detectedExternally && (
                        <span className="pill pill-blue">Detected Existing Mount</span>
                      )}
                    </div>
                    <div style={{ fontSize: '12.5px', color: 'var(--text-secondary)', marginTop: '3px' }}>
                      {account ? `${account.email} (${account.remoteName}:)` : 'Missing account'} ·{' '}
                      Mode: <code>{mount.vfsCacheMode}</code> · Max cache:{' '}
                      {formatBytes(mount.vfsCacheMaxSizeMb * 1024 * 1024)}
                      {state?.pid ? ` · PID ${state.pid}` : ''}
                    </div>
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
                      {busyThis ? 'Stopping...' : 'Stop Mount'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={!envReady || busyThis || isTransitioning}
                      onClick={() => void onStartMount(mount.id)}
                    >
                      <Play size={13} />
                      {busyThis || status === 'mounting' ? 'Starting...' : 'Start Mount'}
                    </button>
                  )}

                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={isMounted || isTransitioning || busyThis}
                    onClick={() => void onDeleteMount(mount.id)}
                    title={isMounted ? 'Unmount before removing' : 'Remove mount configuration'}
                  >
                    <Trash2 size={13} />
                    Remove
                  </button>
                </div>
              </div>

              {state?.lastError && (
                <div className="banner banner-error" style={{ marginTop: '8px' }}>
                  <div style={{ display: 'flex', gap: '8px', alignItems: 'flex-start' }}>
                    <AlertCircle size={16} style={{ flexShrink: 0, marginTop: '2px' }} />
                    <div>
                      <strong>Mount Error:</strong> {state.lastError}
                    </div>
                  </div>
                </div>
              )}

              {state && state.recentStderr.length > 0 && (
                <details style={{ marginTop: '10px' }}>
                  <summary
                    style={{
                      fontSize: '12.5px',
                      fontWeight: 600,
                      color: 'var(--text-secondary)',
                      cursor: 'pointer',
                    }}
                  >
                    Rclone Process Output ({state.recentStderr.length} lines)
                  </summary>
                  <div className="log-box" style={{ marginTop: '8px', maxHeight: '170px' }}>
                    {state.recentStderr.map((line, idx) => (
                      <div key={idx} style={{ padding: '1px 0' }}>
                        {line}
                      </div>
                    ))}
                  </div>
                </details>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
