import { useEffect, useId, useRef } from 'react';
import type { CSSProperties } from 'react';
import sharedStyles from './shared.module.css';
import styles from './TabStrip.module.css';

export interface TabStep {
  fret: number;
  id: string;
  interval?: string;
  note?: string;
  /** Zero-based: high E is 0 and low E is 5. */
  stringIndex: number;
}

export interface TabStripProps {
  ariaLabel?: string;
  className?: string;
  currentIndex?: number;
  liveAnnouncement?: string;
  steps: readonly TabStep[];
  /** Labels in visual order, high E to low E. */
  tuningLabels?: readonly string[];
}

type GridStyle = CSSProperties & { '--step-count': number };
const DEFAULT_TUNING = ['E', 'B', 'G', 'D', 'A', 'E'];

export function TabStrip({
  ariaLabel = 'Exercise tablature',
  className = '',
  currentIndex = 0,
  liveAnnouncement,
  steps,
  tuningLabels = DEFAULT_TUNING,
}: TabStripProps) {
  const descriptionId = useId();
  const currentCellRef = useRef<HTMLSpanElement>(null);
  const safeCurrentIndex = Math.min(Math.max(currentIndex, 0), Math.max(steps.length - 1, 0));
  const currentStep = steps[safeCurrentIndex];
  const gridStyle: GridStyle = { '--step-count': Math.max(steps.length, 1) };

  useEffect(() => {
    currentCellRef.current?.scrollIntoView?.({ behavior: 'auto', block: 'nearest', inline: 'center' });
  }, [safeCurrentIndex]);

  const currentDescription = currentStep
    ? `Step ${safeCurrentIndex + 1} of ${steps.length}: ${currentStep.note ?? 'note'} on string ${currentStep.stringIndex + 1}, fret ${currentStep.fret}${currentStep.interval ? `, interval ${currentStep.interval}` : ''}.`
    : 'No tablature steps.';

  return (
    <figure
      aria-describedby={descriptionId}
      aria-label={ariaLabel}
      className={`${styles.figure} ${className}`.trim()}
      role="img"
    >
      <figcaption className={sharedStyles.srOnly} id={descriptionId}>
        {currentDescription}
      </figcaption>
      {/* Scroll regions need a keyboard entry point for users who do not use a pointer. */}
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
      <div aria-label={`${ariaLabel}, horizontally scrollable`} className={styles.scroller} role="region" tabIndex={0}>
        <div aria-hidden="true" className={styles.grid} style={gridStyle}>
          {DEFAULT_TUNING.map((_, stringIndex) => (
            <div className={styles.row} key={`tab-string-${stringIndex}`}>
              <span className={styles.tuningLabel}>
                {tuningLabels[stringIndex] ?? DEFAULT_TUNING[stringIndex]}
              </span>
              {steps.length ? (
                steps.map((step, stepIndex) => {
                  const isCurrent = stepIndex === safeCurrentIndex;
                  const isNoteCell = step.stringIndex === stringIndex;
                  return (
                    <span
                      className={`${styles.cell} ${isCurrent ? styles.currentColumn : ''} ${isNoteCell ? styles.noteCell : ''}`.trim()}
                      key={`${step.id}-${stringIndex}`}
                      ref={isCurrent && isNoteCell ? currentCellRef : undefined}
                    >
                      {isNoteCell ? <span className={styles.fret}>{step.fret}</span> : null}
                    </span>
                  );
                })
              ) : (
                <span className={styles.cell} />
              )}
            </div>
          ))}
        </div>
      </div>
      {liveAnnouncement ? (
        <span aria-live="polite" className={sharedStyles.srOnly}>
          {liveAnnouncement}
        </span>
      ) : null}
    </figure>
  );
}
