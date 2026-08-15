import type { CSSProperties } from 'react';
import styles from './AudioLevelMeter.module.css';

export interface AudioLevelMeterProps {
  className?: string;
  clipThreshold?: number;
  confidence?: number;
  label?: string;
  level: number;
  orientation?: 'horizontal' | 'vertical';
  showValue?: boolean;
  silenceThreshold?: number;
}

type MeterStyle = CSSProperties & {
  '--clip-zone': `${number}%`;
  '--level': number;
  '--threshold': number;
};

const clamp01 = (value: number) => Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));

function describeLevel(level: number, silenceThreshold: number, clipThreshold: number) {
  if (level < silenceThreshold) return 'Quiet';
  if (level >= clipThreshold) return 'Too loud';
  if (level < Math.max(silenceThreshold * 2.5, 0.18)) return 'Low input';
  return 'Good input';
}

export function AudioLevelMeter({
  className = '',
  clipThreshold = 0.94,
  confidence,
  label = 'Input level',
  level,
  orientation = 'horizontal',
  showValue = false,
  silenceThreshold = 0.06,
}: AudioLevelMeterProps) {
  const safeLevel = clamp01(level);
  const safeSilence = clamp01(silenceThreshold);
  const safeClip = Math.max(safeSilence, clamp01(clipThreshold));
  const description = describeLevel(safeLevel, safeSilence, safeClip);
  const percentage = Math.round(safeLevel * 100);
  const style: MeterStyle = {
    '--clip-zone': `${Math.max(0, (1 - safeClip) * 100)}%`,
    '--level': safeLevel,
    '--threshold': safeSilence,
  };

  return (
    <div className={`${styles.wrapper} ${styles[orientation]} ${className}`.trim()}>
      <div className={styles.labelRow}>
        <span className={styles.label}>{label}</span>
        <span className={styles.readout}>
          {description}
          {showValue ? ` · ${percentage}%` : ''}
        </span>
      </div>
      <div
        aria-label={label}
        aria-valuemax={100}
        aria-valuemin={0}
        aria-valuenow={percentage}
        aria-valuetext={`${description}, ${percentage} percent`}
        className={styles.track}
        role="meter"
        style={style}
      >
        <span className={styles.fill} />
        <span aria-hidden="true" className={styles.threshold} title="Silence threshold" />
        <span aria-hidden="true" className={styles.clipZone} />
      </div>
      {confidence !== undefined ? (
        <span className={styles.confidence}>Confidence {Math.round(clamp01(confidence) * 100)}%</span>
      ) : null}
    </div>
  );
}
