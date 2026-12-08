import { formatBytes } from '@/utils/format';

interface StorageBarProps {
  usedBytes: number;
  limitBytes: number | null;
  unlimited?: boolean;
  compact?: boolean;
}

export function StorageBar({
  usedBytes,
  limitBytes,
  unlimited = false,
  compact = false,
}: StorageBarProps) {
  const percent =
    !unlimited && limitBytes && limitBytes > 0
      ? Math.min(100, Math.max(0, (usedBytes / limitBytes) * 100))
      : 0;

  return (
    <div className={compact ? 'storage-bar-wrap compact' : 'storage-bar-wrap'}>
      <div className="storage-track" role="progressbar" aria-valuenow={Math.round(percent)}>
        <div
          className={`storage-fill ${percent > 90 ? 'danger' : percent > 75 ? 'warn' : ''}`}
          style={{ width: unlimited ? '18%' : `${Math.max(percent, usedBytes > 0 ? 1.5 : 0)}%` }}
        />
      </div>
      <div className="storage-caption">
        <span>{formatBytes(usedBytes)} used</span>
        <span>
          {unlimited ? 'Unlimited quota' : limitBytes ? `${percent.toFixed(1)}% of ${formatBytes(limitBytes)}` : 'Quota unknown'}
        </span>
      </div>
    </div>
  );
}
