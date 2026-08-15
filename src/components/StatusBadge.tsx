import type { ReactNode } from 'react';
import styles from './StatusBadge.module.css';

export type StatusTone =
  | 'neutral'
  | 'accent'
  | 'positive'
  | 'warning'
  | 'danger'
  | 'uncertain';

export interface StatusBadgeProps {
  children: ReactNode;
  className?: string;
  icon?: ReactNode;
  live?: 'off' | 'polite' | 'assertive';
  tone?: StatusTone;
}

const toneIcons: Record<StatusTone, string> = {
  neutral: '•',
  accent: '◆',
  positive: '✓',
  warning: '!',
  danger: '×',
  uncertain: '?',
};

export function StatusBadge({
  children,
  className = '',
  icon,
  live = 'off',
  tone = 'neutral',
}: StatusBadgeProps) {
  const role = live === 'assertive' ? 'alert' : live === 'polite' ? 'status' : undefined;

  return (
    <span
      aria-live={live}
      className={`${styles.badge} ${styles[tone]} ${className}`.trim()}
      role={role}
    >
      <span aria-hidden="true" className={styles.icon}>
        {icon ?? toneIcons[tone]}
      </span>
      <span>{children}</span>
    </span>
  );
}
