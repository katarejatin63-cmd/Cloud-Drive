import type { AccountStatus, MountLifecycleStatus } from '@shared/types';

type Tone = 'blue' | 'green' | 'amber' | 'red' | 'gray';

interface StatusBadgeProps {
  tone: Tone;
  label: string;
  dot?: boolean;
}

export function StatusBadge({ tone, label, dot = true }: StatusBadgeProps) {
  return (
    <span className={`pill pill-${tone}`}>
      {dot && <span className={`pill-dot dot-${tone}`} aria-hidden="true" />}
      {label}
    </span>
  );
}

export function getMountStatusBadgeProps(status: MountLifecycleStatus): {
  tone: Tone;
  label: string;
} {
  switch (status) {
    case 'mounted':
      return { tone: 'green', label: 'Mounted' };
    case 'mounting':
      return { tone: 'blue', label: 'Mounting...' };
    case 'unmounting':
      return { tone: 'amber', label: 'Unmounting...' };
    case 'error':
      return { tone: 'red', label: 'Error' };
    default:
      return { tone: 'gray', label: 'Unmounted' };
  }
}

export function getAccountStatusBadgeProps(status: AccountStatus): {
  tone: Tone;
  label: string;
} {
  switch (status) {
    case 'connected':
      return { tone: 'green', label: 'Connected' };
    case 'token_expired':
      return { tone: 'amber', label: 'Token Expired' };
    case 'revoked':
      return { tone: 'red', label: 'Access Revoked' };
    default:
      return { tone: 'red', label: 'Auth Error' };
  }
}
