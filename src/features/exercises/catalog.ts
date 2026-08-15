import type { AccidentalPreference, Exercise, ExerciseDirection, ScalePatternDefinition, TriadInversion } from '../../domain';
import {
  CAGED_DEFINITIONS,
  MAJOR_PENTATONIC,
  MAJOR_SCALE,
  MAJOR_TRIAD,
  MINOR_PENTATONIC,
  MINOR_PENTATONIC_PATTERNS,
  MINOR_TRIAD,
  NATURAL_MINOR_SCALE,
  STANDARD_TUNING,
  generateCagedExercise,
  generateScaleBoxExercise,
  generateScalePatternExercise,
  generateTriadExercise,
  generateTriadVoicings,
  rootFretOnLowE,
} from '../../music';

export type CatalogExerciseType =
  | 'minor-pentatonic'
  | 'major-pentatonic'
  | 'major-scale'
  | 'natural-minor'
  | 'major-triad'
  | 'minor-triad'
  | 'caged';

export interface ExerciseSelection {
  type: CatalogExerciseType;
  keyPitchClass: number;
  direction: ExerciseDirection;
  patternIndex: number;
  inversion: TriadInversion;
  voicingIndex: number;
  cagedIndex: number;
}

export const KEY_OPTIONS = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

export const EXERCISE_TYPE_OPTIONS: Array<{ value: CatalogExerciseType; label: string; group: string }> = [
  { value: 'minor-pentatonic', label: 'Minor pentatonic', group: 'Scales' },
  { value: 'major-pentatonic', label: 'Major pentatonic', group: 'Scales' },
  { value: 'major-scale', label: 'Major scale', group: 'Scales' },
  { value: 'natural-minor', label: 'Natural minor scale', group: 'Scales' },
  { value: 'major-triad', label: 'Major triad', group: 'Triads' },
  { value: 'minor-triad', label: 'Minor triad', group: 'Triads' },
  { value: 'caged', label: 'CAGED chord tones', group: 'CAGED' },
];

const majorPatterns: ScalePatternDefinition[] = MINOR_PENTATONIC_PATTERNS.map((pattern, index) => ({
  ...pattern,
  id: `major-pentatonic-position-${index + 1}`,
  name: `Position ${index + 1}${index === 0 ? ' · relative-minor shape' : ''}`,
  scaleId: MAJOR_PENTATONIC.id,
  referenceKeyPitchClass: 0,
  referenceRootFret: 8,
  positionConvention: 'Five connected major-pentatonic positions, related to the minor shapes by their relative root.',
}));

export function patternOptions(type: CatalogExerciseType): Array<{ value: number; label: string }> {
  if (type === 'minor-pentatonic') return MINOR_PENTATONIC_PATTERNS.map((pattern, index) => ({ value: index, label: pattern.name }));
  if (type === 'major-pentatonic') return majorPatterns.map((pattern, index) => ({ value: index, label: pattern.name }));
  if (type === 'caged') return CAGED_DEFINITIONS.map((definition, index) => ({ value: index, label: definition.name }));
  return [{ value: 0, label: 'Root-position pattern' }];
}

export function exerciseSpelling(keyPitchClass: number, preference: AccidentalPreference): Exclude<AccidentalPreference, 'contextual'> {
  if (preference !== 'contextual') return preference;
  return [3, 8, 10].includes(keyPitchClass) ? 'flats' : 'sharps';
}

export function triadVoicingOptions(selection: ExerciseSelection): Array<{ value: number; label: string }> {
  if (!selection.type.includes('triad')) return [];
  const definition = selection.type === 'major-triad' ? MAJOR_TRIAD : MINOR_TRIAD;
  return generateTriadVoicings(definition, selection.keyPitchClass, selection.inversion, STANDARD_TUNING)
    .map((voicing, index) => ({
      value: index,
      label: `Strings ${voicing.stringSet.join('–')} · frets ${voicing.positions.map((position) => position.fret).join('–')}`,
    }));
}

export function buildExercise(selection: ExerciseSelection, accidentalPreference: AccidentalPreference = 'sharps'): Exercise {
  const spelling = exerciseSpelling(selection.keyPitchClass, accidentalPreference);
  const common = {
    keyPitchClass: selection.keyPitchClass,
    tuning: STANDARD_TUNING,
    direction: selection.direction,
    accidentalPreference: spelling,
  };
  switch (selection.type) {
    case 'minor-pentatonic':
      return generateScalePatternExercise({
        ...common,
        definition: MINOR_PENTATONIC,
        pattern: MINOR_PENTATONIC_PATTERNS[selection.patternIndex] ?? MINOR_PENTATONIC_PATTERNS[0],
      });
    case 'major-pentatonic':
      {
        const source = majorPatterns[selection.patternIndex] ?? majorPatterns[0];
        const shift = rootFretOnLowE(STANDARD_TUNING, selection.keyPitchClass) - source.referenceRootFret;
        const minimum = Math.min(...Object.values(source.fretsByString).flat()) + shift;
        const pattern = minimum < 0
          ? {
              ...source,
              fretsByString: Object.fromEntries(
                Object.entries(source.fretsByString).map(([stringNumber, frets]) => [stringNumber, frets.map((fret) => fret + 12)]),
              ) as ScalePatternDefinition['fretsByString'],
            }
          : source;
      return generateScalePatternExercise({
        ...common,
        definition: MAJOR_PENTATONIC,
        pattern,
      });
      }
    case 'major-scale':
      return generateScaleBoxExercise({ ...common, definition: MAJOR_SCALE });
    case 'natural-minor':
      return generateScaleBoxExercise({ ...common, definition: NATURAL_MINOR_SCALE });
    case 'major-triad':
      return generateTriadExercise(MAJOR_TRIAD, selection.keyPitchClass, selection.inversion, STANDARD_TUNING, { direction: selection.direction, voicingIndex: selection.voicingIndex, accidentalPreference: spelling });
    case 'minor-triad':
      return generateTriadExercise(MINOR_TRIAD, selection.keyPitchClass, selection.inversion, STANDARD_TUNING, { direction: selection.direction, voicingIndex: selection.voicingIndex, accidentalPreference: spelling });
    case 'caged':
      return generateCagedExercise(CAGED_DEFINITIONS[selection.cagedIndex] ?? CAGED_DEFINITIONS[0], selection.keyPitchClass, STANDARD_TUNING, { direction: selection.direction, accidentalPreference: spelling });
  }
}

export const defaultExerciseSelection: ExerciseSelection = {
  type: 'minor-pentatonic',
  keyPitchClass: 9,
  direction: 'ascending-descending',
  patternIndex: 0,
  inversion: 'root',
  voicingIndex: 0,
  cagedIndex: 0,
};
