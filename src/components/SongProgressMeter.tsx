import {
  SONG_PROGRESS_LABELS,
  SONG_PROGRESS_STEPS,
  songProgressIndex,
  type SongProgress,
} from '../domain';
import styles from './SongProgressMeter.module.css';

export function SongProgressMeter({ progress, compact = false }: { progress: SongProgress; compact?: boolean }) {
  const index = songProgressIndex(progress);
  const label = SONG_PROGRESS_LABELS[progress];

  return (
    <span className={`${styles.meter} ${compact ? styles.compact : ''}`}>
      <span className={styles.label}>{label}</span>
      <span
        aria-label={`Song progress: ${label}`}
        aria-valuemax={SONG_PROGRESS_STEPS.length}
        aria-valuemin={1}
        aria-valuenow={index + 1}
        aria-valuetext={label}
        className={styles.track}
        role="progressbar"
      >
        {SONG_PROGRESS_STEPS.map((step, stepIndex) => (
          <span className={stepIndex <= index ? styles.reached : ''} key={step} />
        ))}
      </span>
    </span>
  );
}
