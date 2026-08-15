import { useId } from 'react';
import sharedStyles from './shared.module.css';
import styles from './Fretboard.module.css';

export type FretMarkerState =
  | 'default'
  | 'current'
  | 'previous'
  | 'next'
  | 'correct'
  | 'wrong'
  | 'uncertain';

export interface FretboardPosition {
  ariaLabel?: string;
  fret: number;
  id: string;
  interval?: string;
  isRoot?: boolean;
  note: string;
  state?: FretMarkerState;
  /** Zero-based: high E is 0 and low E is 5. */
  stringIndex: number;
}

export interface FretboardProps {
  accessibleDescription?: string;
  ariaLabel?: string;
  className?: string;
  endFret?: number;
  handedness?: 'right' | 'left';
  liveAnnouncement?: string;
  positions?: readonly FretboardPosition[];
  showFretNumbers?: boolean;
  showIntervals?: boolean;
  showNoteNames?: boolean;
  startFret?: number;
  /** Labels in visual order, high E to low E. */
  tuningLabels?: readonly string[];
}

const MAX_WIDTH = 1200;
const HEIGHT = 304;
const BOARD_NEAR = 112;
const STRING_Y = [52, 92, 132, 172, 212, 252];
const DEFAULT_TUNING = ['E', 'B', 'G', 'D', 'A', 'E'];
const SINGLE_INLAYS = new Set([3, 5, 7, 9]);

function physicalDistance(fret: number) {
  return 1 - 2 ** (-Math.max(0, fret) / 12);
}

function sequence(start: number, end: number) {
  return Array.from({ length: Math.max(0, end - start + 1) }, (_, index) => start + index);
}

function markerLabel(
  position: FretboardPosition,
  showNoteNames: boolean,
  showIntervals: boolean,
) {
  if (showNoteNames && showIntervals) return [position.note, position.interval ?? ''];
  if (showNoteNames) return [position.note];
  if (showIntervals) return [position.interval ?? ''];
  return [];
}

export function Fretboard({
  accessibleDescription,
  ariaLabel,
  className = '',
  endFret = 12,
  handedness = 'right',
  liveAnnouncement,
  positions = [],
  showFretNumbers = true,
  showIntervals = false,
  showNoteNames = true,
  startFret = 0,
  tuningLabels = DEFAULT_TUNING,
}: FretboardProps) {
  const titleId = useId();
  const descriptionId = useId();
  const safeStart = Math.max(0, Math.floor(startFret));
  const safeEnd = Math.max(Math.max(1, safeStart), Math.floor(endFret));
  const firstFretted = Math.max(1, safeStart);
  const frets = sequence(firstFretted, safeEnd);
  const visibleFretCount = frets.length + (safeStart === 0 ? 1 : 0);
  const width = Math.min(MAX_WIDTH, 320 + 74 * visibleFretCount);
  const boardFar = width - 38;
  const leftBoardNear = width - BOARD_NEAR;
  const leftBoardFar = width - boardFar;
  const lowerDistance = physicalDistance(firstFretted - 1);
  const upperDistance = physicalDistance(safeEnd);
  const distanceSpan = Math.max(0.0001, upperDistance - lowerDistance);
  const isLeftHanded = handedness === 'left';
  const nearX = isLeftHanded ? leftBoardNear : BOARD_NEAR;
  const farX = isLeftHanded ? leftBoardFar : boardFar;
  const boardMinX = Math.min(nearX, farX);
  const boardMaxX = Math.max(nearX, farX);
  const openX = isLeftHanded ? nearX + 40 : nearX - 40;
  const tuningX = isLeftHanded ? width - 24 : 24;

  const fretBoundaryX = (fret: number) => {
    const normalized = (physicalDistance(fret) - lowerDistance) / distanceSpan;
    return nearX + normalized * (farX - nearX);
  };

  const fretCenterX = (fret: number) => (fretBoundaryX(fret - 1) + fretBoundaryX(fret)) / 2;
  const title =
    ariaLabel ??
    `Guitar fretboard, frets ${safeStart} to ${safeEnd}, ${handedness}-handed orientation`;
  const visiblePositions = positions.filter(
    (position) =>
      position.stringIndex >= 0 &&
      position.stringIndex < STRING_Y.length &&
      ((position.fret === 0 && safeStart === 0) ||
        (position.fret >= firstFretted && position.fret <= safeEnd)),
  );
  const describedPositions = visiblePositions
    .map(
      (position) =>
        position.ariaLabel ??
        `${position.note}${position.interval ? `, ${position.interval}` : ''} on string ${position.stringIndex + 1}, ${position.fret === 0 ? 'open' : `fret ${position.fret}`}${position.isRoot ? ', root' : ''}${position.state && position.state !== 'default' ? `, ${position.state}` : ''}`,
    )
    .join('. ');
  const description =
    accessibleDescription ??
    `${visiblePositions.length} highlighted position${visiblePositions.length === 1 ? '' : 's'}. High E is the top string.${describedPositions ? ` ${describedPositions}.` : ''}`;

  return (
    <figure className={`${styles.figure} ${className}`.trim()}>
      <svg
        aria-describedby={descriptionId}
        aria-labelledby={titleId}
        className={styles.fretboard}
        preserveAspectRatio="xMidYMid meet"
        role="img"
        viewBox={`0 0 ${width} ${HEIGHT}`}
      >
        <title id={titleId}>{title}</title>
        <desc id={descriptionId}>{description}</desc>

        <rect
          className={styles.board}
          height="240"
          rx="8"
          width={boardMaxX - boardMinX}
          x={boardMinX}
          y="32"
        />

        {frets.map((fret) => {
          const marker = fret % 12;
          if (!SINGLE_INLAYS.has(marker) && marker !== 0) return null;
          const x = fretCenterX(fret);
          return marker === 0 ? (
            <g aria-hidden="true" className={styles.inlay} key={`inlay-${fret}`}>
              <circle cx={x} cy="122" r="6" />
              <circle cx={x} cy="182" r="6" />
            </g>
          ) : (
            <circle
              aria-hidden="true"
              className={styles.inlay}
              cx={x}
              cy="152"
              key={`inlay-${fret}`}
              r="6"
            />
          );
        })}

        {sequence(firstFretted - 1, safeEnd).map((boundary) => {
          const x = fretBoundaryX(boundary);
          const isNut = boundary === 0;
          return (
            <line
              aria-hidden="true"
              className={isNut ? styles.nut : styles.fretWire}
              key={`boundary-${boundary}`}
              vectorEffect="non-scaling-stroke"
              x1={x}
              x2={x}
              y1="32"
              y2="272"
            />
          );
        })}

        {STRING_Y.map((y, index) => {
          const stringStart =
            safeStart === 0 ? (isLeftHanded ? farX : openX - 14) : boardMinX;
          const stringEnd =
            safeStart === 0 ? (isLeftHanded ? openX + 14 : farX) : boardMaxX;
          return (
            <g aria-hidden="true" key={`string-${index}`}>
              <text
                className={styles.tuningLabel}
                dominantBaseline="middle"
                textAnchor="middle"
                x={tuningX}
                y={y}
              >
                {tuningLabels[index] ?? DEFAULT_TUNING[index]}
              </text>
              <line
                className={styles.string}
                strokeWidth={1.2 + index * 0.36}
                vectorEffect="non-scaling-stroke"
                x1={stringStart}
                x2={stringEnd}
                y1={y}
                y2={y}
              />
            </g>
          );
        })}

        {showFretNumbers
          ? frets.map((fret) => (
              <text
                aria-hidden="true"
                className={styles.fretNumber}
                key={`number-${fret}`}
                textAnchor="middle"
                x={fretCenterX(fret)}
                y="20"
              >
                {fret}
              </text>
            ))
          : null}

        {safeStart === 0 ? (
          <text
            aria-hidden="true"
            className={styles.openLabel}
            textAnchor="middle"
            x={openX}
            y="20"
          >
            open
          </text>
        ) : null}

        {visiblePositions.map((position) => {
          const state = position.state ?? 'default';
          const x = position.fret === 0 ? openX : fretCenterX(position.fret);
          const y = STRING_Y[position.stringIndex];
          const labels = markerLabel(position, showNoteNames, showIntervals).filter(Boolean);
          const markerClass = `${styles.marker} ${styles[state]}`;

          return (
            <g
              aria-hidden="true"
              className={markerClass}
              data-label={position.ariaLabel}
              key={position.id}
              transform={`translate(${x} ${y})`}
            >
              {state === 'current' ? <circle className={styles.currentHalo} r="25" /> : null}
              <circle className={styles.markerDisc} r={state === 'current' ? 26 : 22} />
              {position.isRoot ? <circle className={styles.rootRing} r={state === 'current' ? 21 : 17} /> : null}
              {state === 'next' ? <circle className={styles.nextRing} r="22" /> : null}
              {state === 'current' ? <path className={styles.pointer} d="M-5-28 0-34 5-28Z" /> : null}
              {state === 'previous' || state === 'correct' ? (
                <path className={styles.check} d="m-7 0 5 5 10-11" />
              ) : null}
              {state === 'wrong' ? (
                <path className={styles.cross} d="M-6-6 6 6M6-6-6 6" />
              ) : null}
              {state !== 'wrong' && state !== 'previous' && state !== 'correct' && labels.length ? (
                <text className={styles.markerText} textAnchor="middle">
                  {labels.length === 1 ? (
                    <tspan dominantBaseline="middle" x="0" y="1">
                      {labels[0]}
                    </tspan>
                  ) : (
                    <>
                      <tspan className={styles.noteName} x="0" y="-2">
                        {labels[0]}
                      </tspan>
                      <tspan className={styles.interval} x="0" y="10">
                        {labels[1]}
                      </tspan>
                    </>
                  )}
                </text>
              ) : null}
            </g>
          );
        })}
      </svg>
      {liveAnnouncement ? (
        <span aria-live="polite" className={sharedStyles.srOnly}>
          {liveAnnouncement}
        </span>
      ) : null}
    </figure>
  );
}
