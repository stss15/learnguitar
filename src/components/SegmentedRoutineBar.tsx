import { useId, useRef } from 'react';
import type { CSSProperties, KeyboardEvent, PointerEvent } from 'react';
import sharedStyles from './shared.module.css';
import styles from './SegmentedRoutineBar.module.css';

export interface RoutineBarSegment {
  active?: boolean;
  id: string;
  label: string;
  minutes?: number;
  percentage: number;
}

export interface SegmentedRoutineBarProps<T extends RoutineBarSegment = RoutineBarSegment> {
  ariaLabel?: string;
  className?: string;
  disabled?: boolean;
  largeStep?: number;
  minPercentage?: number;
  onChange: (segments: T[]) => void;
  segments: readonly T[];
  step?: number;
}

type SegmentStyle = CSSProperties & {
  '--segment-left': `${number}%`;
  '--segment-width': `${number}%`;
};

type BoundaryStyle = CSSProperties & { '--boundary-left': `${number}%` };

function normalizeSegments<T extends RoutineBarSegment>(segments: readonly T[]): T[] {
  if (!segments.length) return [];
  const total = segments.reduce((sum, segment) => sum + Math.max(0, segment.percentage), 0);
  const round = (value: number) => Math.round(value * 10_000) / 10_000;
  const normalized =
    total > 0
      ? segments.map((segment) => ({
          ...segment,
          percentage: round((Math.max(0, segment.percentage) / total) * 100),
        }))
      : segments.map((segment) => ({ ...segment, percentage: round(100 / segments.length) }));
  const precedingTotal = normalized
    .slice(0, -1)
    .reduce((sum, segment) => sum + segment.percentage, 0);
  normalized[normalized.length - 1] = {
    ...normalized[normalized.length - 1],
    percentage: round(100 - precedingTotal),
  };
  return normalized;
}

export function SegmentedRoutineBar<T extends RoutineBarSegment>({
  ariaLabel = 'Routine allocation',
  className = '',
  disabled = false,
  largeStep = 5,
  minPercentage = 0,
  onChange,
  segments,
  step = 1,
}: SegmentedRoutineBarProps<T>) {
  const barRef = useRef<HTMLDivElement>(null);
  const instructionsId = useId();
  const normalized = normalizeSegments(segments);
  const safeMinimum = Math.max(0, Math.min(minPercentage, normalized.length ? 100 / normalized.length : 0));
  const safeStep = Math.max(0.1, step);
  const safeLargeStep = Math.max(safeStep, largeStep);

  const adjustBoundary = (index: number, requestedDelta: number) => {
    const left = normalized[index];
    const right = normalized[index + 1];
    if (!left || !right || disabled) return;
    const delta = Math.min(
      Math.max(requestedDelta, -(left.percentage - safeMinimum)),
      right.percentage - safeMinimum,
    );
    if (Math.abs(delta) < 0.0001) return;

    const next = normalized.map((segment, segmentIndex) => {
      if (segmentIndex === index) return { ...segment, percentage: roundForOutput(segment.percentage + delta) };
      if (segmentIndex === index + 1) return { ...segment, percentage: roundForOutput(segment.percentage - delta) };
      return { ...segment };
    });
    onChange(next);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>, index: number) => {
    const amount = event.shiftKey ? safeLargeStep : safeStep;
    const left = normalized[index];
    const right = normalized[index + 1];
    if (!left || !right) return;

    let delta: number | undefined;
    switch (event.key) {
      case 'ArrowLeft':
      case 'ArrowDown':
        delta = -amount;
        break;
      case 'ArrowRight':
      case 'ArrowUp':
        delta = amount;
        break;
      case 'PageDown':
        delta = -safeLargeStep;
        break;
      case 'PageUp':
        delta = safeLargeStep;
        break;
      case 'Home':
        delta = -(left.percentage - safeMinimum);
        break;
      case 'End':
        delta = right.percentage - safeMinimum;
        break;
      default:
        return;
    }
    event.preventDefault();
    adjustBoundary(index, delta);
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>, index: number) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId) || !barRef.current) return;
    const rect = barRef.current.getBoundingClientRect();
    if (rect.width <= 0) return;
    const desiredBoundary = Math.min(100, Math.max(0, ((event.clientX - rect.left) / rect.width) * 100));
    const currentBoundary = normalized
      .slice(0, index + 1)
      .reduce((sum, segment) => sum + segment.percentage, 0);
    adjustBoundary(index, desiredBoundary - currentBoundary);
  };

  return (
    <section
      aria-describedby={instructionsId}
      aria-label={ariaLabel}
      className={`${styles.wrapper} ${disabled ? styles.disabled : ''} ${className}`.trim()}
    >
      <p className={sharedStyles.srOnly} id={instructionsId}>
        Move each boundary with the arrow keys. Hold Shift for larger changes. Percentages always total 100.
      </p>
      <div className={styles.bar} ref={barRef} role="group">
        {normalized.map((segment, index) => {
          const start = normalized
            .slice(0, index)
            .reduce((sum, current) => sum + current.percentage, 0);
          const style: SegmentStyle = {
            '--segment-left': `${start}%`,
            '--segment-width': `${segment.percentage}%`,
          };
          return (
            <span
              aria-hidden="true"
              className={`${styles.segment} ${segment.active ? styles.activeSegment : ''}`.trim()}
              key={segment.id}
              style={style}
            />
          );
        })}

        {normalized.slice(0, -1).map((segment, index) => {
          const previousTotal = normalized
            .slice(0, index)
            .reduce((sum, current) => sum + current.percentage, 0);
          const boundary = previousTotal + segment.percentage;
          const right = normalized[index + 1];
          const style: BoundaryStyle = { '--boundary-left': `${boundary}%` };

          return (
            <div
              aria-disabled={disabled}
              aria-label={`Boundary between ${segment.label} and ${right.label}`}
              aria-orientation="horizontal"
              aria-valuemax={Math.round((previousTotal + segment.percentage + right.percentage - safeMinimum) * 10) / 10}
              aria-valuemin={Math.round((previousTotal + safeMinimum) * 10) / 10}
              aria-valuenow={Math.round(boundary * 10) / 10}
              aria-valuetext={`${segment.label} ${Math.round(segment.percentage)} percent; ${right.label} ${Math.round(right.percentage)} percent`}
              className={styles.boundary}
              key={`boundary-${segment.id}`}
              onKeyDown={(event) => handleKeyDown(event, index)}
              onPointerDown={(event) => {
                if (disabled) return;
                event.currentTarget.setPointerCapture(event.pointerId);
              }}
              onPointerMove={(event) => handlePointerMove(event, index)}
              role="slider"
              style={style}
              tabIndex={disabled ? -1 : 0}
            >
              <span aria-hidden="true" className={styles.grip} />
            </div>
          );
        })}
      </div>

      <div className={styles.legend}>
        {normalized.map((segment) => (
          <div className={styles.legendItem} key={`legend-${segment.id}`}>
            <span className={styles.legendLabel}>{segment.label}</span>
            <span className={styles.legendValue}>
              {segment.minutes !== undefined ? `${segment.minutes} min · ` : ''}
              {Math.round(segment.percentage)}%
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}

function roundForOutput(value: number) {
  return Math.round(value * 10_000) / 10_000;
}
