import { StatusBadge } from './StatusBadge';
import sharedStyles from './shared.module.css';
import styles from './TimerDisplay.module.css';

export type TimerState = 'idle' | 'running' | 'paused' | 'complete';

export interface TimerDisplayProps {
  ariaLabel?: string;
  className?: string;
  label: string;
  liveMessage?: string;
  secondaryLabel?: string;
  secondarySeconds?: number;
  seconds: number;
  size?: 'compact' | 'regular' | 'large';
  state?: TimerState;
}

function clampSeconds(seconds: number) {
  return Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
}

// Shared with the persistent session strip; keeping it beside the display avoids divergent formatting.
export function formatTimer(seconds: number) {
  const safeSeconds = clampSeconds(seconds);
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const remainder = safeSeconds % 60;

  return hours > 0
    ? `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`
    : `${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`;
}

function durationLabel(seconds: number) {
  const safeSeconds = clampSeconds(seconds);
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const remainder = safeSeconds % 60;
  return [
    hours ? `${hours} hour${hours === 1 ? '' : 's'}` : '',
    minutes ? `${minutes} minute${minutes === 1 ? '' : 's'}` : '',
    `${remainder} second${remainder === 1 ? '' : 's'}`,
  ]
    .filter(Boolean)
    .join(', ');
}

const stateLabels: Record<Exclude<TimerState, 'running' | 'idle'>, string> = {
  paused: 'Paused',
  complete: 'Complete',
};

export function TimerDisplay({
  ariaLabel,
  className = '',
  label,
  liveMessage,
  secondaryLabel,
  secondarySeconds,
  seconds,
  size = 'regular',
  state = 'idle',
}: TimerDisplayProps) {
  const safeSeconds = clampSeconds(seconds);

  return (
    <section
      aria-label={ariaLabel ?? `${label}, ${durationLabel(safeSeconds)}`}
      className={`${styles.timer} ${styles[size]} ${className}`.trim()}
      role="timer"
    >
      <div className={styles.headingRow}>
        <span className={styles.label}>{label}</span>
        {state === 'paused' || state === 'complete' ? (
          <StatusBadge tone={state === 'complete' ? 'positive' : 'warning'}>
            {stateLabels[state]}
          </StatusBadge>
        ) : null}
      </div>
      <time className={styles.value} dateTime={`PT${safeSeconds}S`}>
        {formatTimer(safeSeconds)}
      </time>
      {secondaryLabel && secondarySeconds !== undefined ? (
        <div className={styles.secondary}>
          <span>{secondaryLabel}</span>
          <time dateTime={`PT${clampSeconds(secondarySeconds)}S`}>
            {formatTimer(secondarySeconds)}
          </time>
        </div>
      ) : null}
      {liveMessage ? (
        <span aria-live="polite" className={sharedStyles.srOnly}>
          {liveMessage}
        </span>
      ) : null}
    </section>
  );
}
