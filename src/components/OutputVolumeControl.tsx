import styles from './OutputVolumeControl.module.css';

export interface OutputVolumeControlProps {
  id: string;
  label?: string;
  onChange: (value: number) => void;
  value: number;
}

export function OutputVolumeControl({
  id,
  label = 'App volume',
  onChange,
  value,
}: OutputVolumeControlProps) {
  const percentage = Math.round(Math.min(1, Math.max(0, value)) * 100);
  return (
    <label className={styles.control} htmlFor={id}>
      <span>{label}</span>
      <input
        aria-valuetext={`${percentage} percent`}
        id={id}
        max="100"
        min="0"
        onChange={(event) => onChange(Number(event.target.value) / 100)}
        step="1"
        type="range"
        value={percentage}
      />
      <output>{percentage}%</output>
    </label>
  );
}
