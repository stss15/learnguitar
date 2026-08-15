import type { GuitarStringNumber, TuningString } from '../../domain';
import { centsFromMidi } from '../../music';

/** Physical tuning order: lowest-pitched sixth string through highest first string. */
export function orderedOpenStrings(strings: readonly TuningString[]): TuningString[] {
  return [...strings].sort((left, right) => right.stringNumber - left.stringNumber);
}

export function nextOpenString(
  strings: readonly TuningString[],
  currentStringNumber: GuitarStringNumber,
): TuningString | undefined {
  const ordered = orderedOpenStrings(strings);
  const currentIndex = ordered.findIndex(
    (string) => string.stringNumber === currentStringNumber,
  );
  return currentIndex < 0 ? ordered[0] : ordered[currentIndex + 1];
}

/** Cents from the selected open string, even when another note is nearer. */
export function targetRelativeCents(
  detectedFrequencyHz: number,
  targetMidi: number,
  a4FrequencyHz = 440,
): number {
  return centsFromMidi(detectedFrequencyHz, targetMidi, a4FrequencyHz);
}
