import { useId } from 'react';
import type { CSSProperties } from 'react';
import sharedStyles from './shared.module.css';
import styles from './PracticeRail.module.css';

export interface PracticeRailSegment {
  active?: boolean;
  /** Finished or skipped: shown filled and ticked so past blocks read as behind you. */
  done?: boolean;
  id: string;
  label: string;
  minutes?: number;
  percentage: number;
}

export type PracticeRailEventStatus = 'correct' | 'wrong' | 'uncertain' | 'missed';

export interface PracticeRailEvent {
  ariaLabel: string;
  id: string;
  /** Position from 0 at the start to 1 at the end. */
  position: number;
  status: PracticeRailEventStatus;
  /** Zero-based: high E is 0 and low E is 5. Omit for a centre-line event. */
  stringIndex?: number;
}

export interface PracticeRailProps {
  ariaLabel?: string;
  beatActive?: boolean;
  beatPosition?: number;
  className?: string;
  events?: readonly PracticeRailEvent[];
  segments?: readonly PracticeRailSegment[];
  showLabels?: boolean;
}

type SegmentStyle = CSSProperties & { '--segment-size': `${number}%` };
const STRING_Y = [12, 22, 32, 42, 52, 62];
const X_START = 16;
const X_END = 984;

const clamp01 = (value: number) => Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));

function normalizeSegments(segments: readonly PracticeRailSegment[]) {
  const total = segments.reduce((sum, segment) => sum + Math.max(0, segment.percentage), 0);
  if (!segments.length) return [];
  if (total <= 0) return segments.map((segment) => ({ ...segment, percentage: 100 / segments.length }));
  return segments.map((segment) => ({
    ...segment,
    percentage: (Math.max(0, segment.percentage) / total) * 100,
  }));
}

function xAt(position: number) {
  return X_START + clamp01(position) * (X_END - X_START);
}

export function PracticeRail({
  ariaLabel = 'Practice progress rail',
  beatActive = false,
  beatPosition,
  className = '',
  events = [],
  segments = [],
  showLabels = true,
}: PracticeRailProps) {
  const titleId = useId();
  const normalizedSegments = normalizeSegments(segments);

  return (
    <figure className={`${styles.figure} ${className}`.trim()}>
      <svg
        aria-labelledby={titleId}
        className={styles.rail}
        preserveAspectRatio="xMidYMid meet"
        role="img"
        viewBox="0 0 1000 74"
      >
        <title id={titleId}>{ariaLabel}</title>
        {normalizedSegments.map((segment, index) => {
          const start = normalizedSegments
            .slice(0, index)
            .reduce((sum, current) => sum + current.percentage, 0);
          return (
            <rect
              aria-hidden="true"
              className={segment.active ? styles.activeSegment : segment.done ? styles.doneSegment : styles.segment}
              height="66"
              key={segment.id}
              width={(segment.percentage / 100) * (X_END - X_START)}
              x={xAt(start / 100)}
              y="4"
            />
          );
        })}

        {STRING_Y.map((y, index) => (
          <line
            aria-hidden="true"
            className={styles.string}
            key={`rail-string-${index}`}
            strokeWidth={1 + index * 0.23}
            vectorEffect="non-scaling-stroke"
            x1={X_START}
            x2={X_END}
            y1={y}
            y2={y}
          />
        ))}

        {normalizedSegments.slice(0, -1).map((segment, index) => {
          const position = normalizedSegments
            .slice(0, index + 1)
            .reduce((sum, current) => sum + current.percentage, 0);
          return (
            <line
              aria-hidden="true"
              className={styles.divider}
              key={`divider-${segment.id}`}
              x1={xAt(position / 100)}
              x2={xAt(position / 100)}
              y1="4"
              y2="70"
            />
          );
        })}

        {beatPosition !== undefined ? (
          <line
            aria-hidden="true"
            className={`${styles.beat} ${beatActive ? styles.beatActive : ''}`.trim()}
            x1={xAt(beatPosition)}
            x2={xAt(beatPosition)}
            y1="3"
            y2="71"
          />
        ) : null}

        {events.map((event) => {
          const x = xAt(event.position);
          const y =
            event.stringIndex === undefined
              ? 37
              : STRING_Y[Math.min(5, Math.max(0, event.stringIndex))];
          if (event.status === 'wrong') {
            return (
              <path
                aria-hidden="true"
                className={styles.wrongEvent}
                d={`M${x - 4} ${y - 4} ${x + 4} ${y + 4}M${x + 4} ${y - 4} ${x - 4} ${y + 4}`}
                key={event.id}
              />
            );
          }
          if (event.status === 'missed') {
            return (
              <path
                aria-hidden="true"
                className={styles.missedEvent}
                d={`M${x} ${y - 9}V${y - 3}M${x} ${y + 3}V${y + 9}`}
                key={event.id}
              />
            );
          }
          return (
            <circle
              aria-hidden="true"
              className={event.status === 'uncertain' ? styles.uncertainEvent : styles.correctEvent}
              cx={x}
              cy={y}
              key={event.id}
              r="4.5"
            />
          );
        })}
      </svg>

      {showLabels && normalizedSegments.length ? (
        <div aria-hidden="true" className={styles.labels}>
          {normalizedSegments.map((segment) => {
            const style: SegmentStyle = { '--segment-size': `${segment.percentage}%` };
            return (
              <span
                className={`${styles.segmentLabel} ${segment.done ? styles.doneLabel : ''} ${segment.active ? styles.activeLabel : ''}`.trim()}
                key={segment.id}
                style={style}
              >
                <strong>{segment.done ? <span className={styles.doneTick}>✓</span> : null}{segment.label}</strong>
                <small>
                  {segment.minutes !== undefined ? `${segment.minutes} min · ` : ''}
                  {Math.round(segment.percentage)}%
                </small>
              </span>
            );
          })}
        </div>
      ) : null}

      <figcaption className={sharedStyles.srOnly}>
        {normalizedSegments.length
          ? normalizedSegments
              .map(
                (segment) =>
                  `${segment.label}, ${Math.round(segment.percentage)} percent${segment.minutes !== undefined ? `, ${segment.minutes} minutes` : ''}${segment.active ? ', current' : segment.done ? ', done' : ''}`,
              )
              .join('. ')
          : ariaLabel}
        {events.length ? `. ${events.map((event) => event.ariaLabel).join('. ')}` : ''}
      </figcaption>
    </figure>
  );
}
