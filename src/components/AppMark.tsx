import { useId } from 'react';
import styles from './AppMark.module.css';

export interface AppMarkProps {
  className?: string;
  size?: number;
  title?: string;
}

const stringY = [9, 15, 21, 27, 33, 39];

export function AppMark({ className = '', size = 44, title }: AppMarkProps) {
  const titleId = useId();

  return (
    <svg
      aria-hidden={title ? undefined : true}
      aria-labelledby={title ? titleId : undefined}
      className={`${styles.mark} ${className}`.trim()}
      height={size}
      role={title ? 'img' : undefined}
      viewBox="0 0 48 48"
      width={size}
    >
      {title ? <title id={titleId}>{title}</title> : null}
      <path className={styles.fret} d="M13 6v36M35 6v36" />
      {stringY.map((y, index) => (
        <line
          className={styles.string}
          key={y}
          strokeWidth={1 + index * 0.22}
          x1="6"
          x2="42"
          y1={y}
          y2={y}
        />
      ))}
      <circle className={styles.noteHalo} cx="27" cy="21" r="5.25" />
      <circle className={styles.note} cx="27" cy="21" r="3.25" />
    </svg>
  );
}
