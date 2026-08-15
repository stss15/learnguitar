import type {
  AccidentalPreference,
  Exercise,
  ExerciseDirection,
  GuitarStringNumber,
  GuitarTuning,
  TriadDefinition,
  TriadInversion,
  TriadVoicing,
} from "../domain";
import { fretPosition, fretToMidi } from "./fretboard";
import { applyDirection, stepFromPosition } from "./exerciseSteps";
import { normalizePitchClass, pitchClassName } from "./notes";

export const ADJACENT_TRIAD_STRING_SETS: Array<[GuitarStringNumber, GuitarStringNumber, GuitarStringNumber]> = [
  [6, 5, 4],
  [5, 4, 3],
  [4, 3, 2],
  [3, 2, 1],
];

const INVERSION_BASS_INTERVAL_INDEX: Record<TriadInversion, 0 | 1 | 2> = {
  root: 0,
  first: 1,
  second: 2,
};

export interface GenerateTriadVoicingsOptions {
  fretRange?: readonly [number, number];
  maxFretSpan?: number;
  stringSets?: ReadonlyArray<readonly [GuitarStringNumber, GuitarStringNumber, GuitarStringNumber]>;
  a4FrequencyHz?: number;
  accidentalPreference?: AccidentalPreference;
}

export function generateTriadVoicings(
  definition: TriadDefinition,
  keyPitchClassInput: number,
  inversion: TriadInversion,
  tuning: GuitarTuning,
  options: GenerateTriadVoicingsOptions = {},
): TriadVoicing[] {
  const keyPitchClass = normalizePitchClass(keyPitchClassInput);
  const [startFret, endFret] = options.fretRange ?? [0, 12];
  const maxFretSpan = options.maxFretSpan ?? 5;
  const stringSets = options.stringSets ?? ADJACENT_TRIAD_STRING_SETS;
  const chordIntervals = new Set<number>(definition.intervalSemitones);
  const requiredBassInterval = definition.intervalSemitones[INVERSION_BASS_INTERVAL_INDEX[inversion]];
  const results: TriadVoicing[] = [];

  for (const stringSet of stringSets) {
    const candidates = stringSet.map((stringNumber) => {
      const found = [];
      for (let fret = startFret; fret <= endFret; fret += 1) {
        const interval = normalizePitchClass(fretToMidi(tuning, stringNumber, fret) - keyPitchClass);
        if (chordIntervals.has(interval)) found.push(fretPosition(tuning, stringNumber, fret));
      }
      return found;
    });

    for (const low of candidates[0]) {
      for (const middle of candidates[1]) {
        for (const high of candidates[2]) {
          const positions = [low, middle, high] as const;
          const midis = positions.map((position) => position.note.midi);
          if (!(midis[0] < midis[1] && midis[1] < midis[2])) continue;
          if (midis[2] - midis[0] >= 12) continue;
          const frets = positions.map((position) => position.fret);
          if (Math.max(...frets) - Math.min(...frets) > maxFretSpan) continue;
          const intervals = positions.map((position) =>
            normalizePitchClass(position.note.pitchClass - keyPitchClass),
          );
          if (new Set(intervals).size !== 3 || intervals.some((interval) => !chordIntervals.has(interval))) continue;
          if (intervals[0] !== requiredBassInterval) continue;
          const fretId = frets.join("-");
          results.push({
            id: `${definition.id}-k${keyPitchClass}-${inversion}-s${stringSet.join("")}-f${fretId}`,
            triadId: definition.id,
            keyPitchClass,
            inversion,
            stringSet: [...stringSet],
            positions: [...positions],
          });
        }
      }
    }
  }

  return results.sort((a, b) => {
    const lowestFretA = Math.min(...a.positions.map(({ fret }) => fret));
    const lowestFretB = Math.min(...b.positions.map(({ fret }) => fret));
    return lowestFretA - lowestFretB || a.stringSet[0] - b.stringSet[0] || a.positions[0].fret - b.positions[0].fret;
  });
}

export function generateTriadExercise(
  definition: TriadDefinition,
  keyPitchClassInput: number,
  inversion: TriadInversion,
  tuning: GuitarTuning,
  options: GenerateTriadVoicingsOptions & {
    direction?: ExerciseDirection;
    voicingIndex?: number;
  } = {},
): Exercise {
  const keyPitchClass = normalizePitchClass(keyPitchClassInput);
  const voicings = generateTriadVoicings(definition, keyPitchClass, inversion, tuning, options);
  const voicing = voicings[options.voicingIndex ?? 0];
  if (!voicing) throw new Error(`No ${definition.name} ${inversion}-inversion voicing is available in this fret range.`);
  const direction = options.direction ?? "ascending";
  const keyName = pitchClassName(keyPitchClass, options.accidentalPreference);
  const ascending = voicing.positions.map((position, index) =>
    stepFromPosition(
      position,
      keyPitchClass,
      definition.intervalSemitones,
      definition.degreeLabels,
      index,
      voicing.id,
      options.a4FrequencyHz,
      options.accidentalPreference,
    ),
  );
  return {
    id: `exercise-${voicing.id}-${direction}`,
    title: `${keyName} ${definition.name} · ${inversion} inversion · strings ${voicing.stringSet.join("–")}`,
    kind: "triad",
    definitionId: definition.id,
    keyPitchClass,
    keyName,
    patternId: voicing.id,
    direction,
    steps: applyDirection(ascending, direction),
    source: "built-in",
  };
}
