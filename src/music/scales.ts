import type {
  AccidentalPreference,
  Exercise,
  ExerciseDirection,
  ExerciseStep,
  GuitarStringNumber,
  GuitarTuning,
  ScaleDefinition,
  ScalePatternDefinition,
} from "../domain";
import { GUITAR_STRINGS_LOW_TO_HIGH, fretPosition, fretToMidi, rootFretOnLowE } from "./fretboard";
import { applyDirection, scaleStepFromPosition } from "./exerciseSteps";
import { normalizePitchClass, pitchClassName } from "./notes";

const CHROMATIC_DEGREE_LABELS = ["1", "b2", "2", "b3", "3", "4", "b5", "5", "b6", "6", "b7", "7"] as const;

export interface GeneratePatternExerciseOptions {
  definition: ScaleDefinition;
  pattern: ScalePatternDefinition;
  keyPitchClass: number;
  tuning: GuitarTuning;
  direction?: ExerciseDirection;
  a4FrequencyHz?: number;
  accidentalPreference?: AccidentalPreference;
}

export interface GenerateScaleBoxOptions {
  definition: ScaleDefinition;
  keyPitchClass: number;
  tuning: GuitarTuning;
  direction?: ExerciseDirection;
  startFret?: number;
  endFret?: number;
  boxWidthFrets?: number;
  maxFret?: number;
  strings?: readonly GuitarStringNumber[];
  a4FrequencyHz?: number;
  accidentalPreference?: AccidentalPreference;
  source?: "built-in" | "custom";
}

export function assertValidScaleDefinition(definition: ScaleDefinition): void {
  const intervals = definition.intervalSemitones;
  if (intervals.length < 2 || intervals[0] !== 0) {
    throw new Error(`${definition.id} must contain a root and at least one other interval.`);
  }
  if (definition.degreeLabels.length !== intervals.length) {
    throw new Error(`${definition.id} must have one degree label per interval.`);
  }
  if (intervals.some((value) => !Number.isInteger(value) || value < 0 || value > 11)) {
    throw new Error(`${definition.id} contains an interval outside 0–11.`);
  }
  if (new Set(intervals).size !== intervals.length) {
    throw new Error(`${definition.id} contains duplicate intervals.`);
  }
  if (intervals.some((value, index) => index > 0 && value <= intervals[index - 1])) {
    throw new Error(`${definition.id} intervals must be strictly ascending.`);
  }
}

export function createCustomScaleDefinition(
  id: string,
  name: string,
  intervalSemitones: readonly number[],
  degreeLabels?: readonly string[],
): ScaleDefinition {
  const intervals = [...new Set(intervalSemitones.map(normalizePitchClass))].sort((a, b) => a - b);
  if (!intervals.includes(0)) intervals.unshift(0);
  const definition: ScaleDefinition = {
    id,
    name,
    intervalSemitones: intervals,
    degreeLabels: degreeLabels ? [...degreeLabels] : intervals.map((interval) => CHROMATIC_DEGREE_LABELS[interval]),
    family: "custom",
  };
  assertValidScaleDefinition(definition);
  return definition;
}

/**
 * Transposes the checked A-minor coordinates so Position 1's string-6 root is
 * always the first occurrence of the requested key between frets 0 and 11.
 * This keeps every five-position set within frets 0–23 in standard tuning.
 */
export function patternTransposeSemitones(
  pattern: ScalePatternDefinition,
  keyPitchClass: number,
  tuning: GuitarTuning,
): number {
  return rootFretOnLowE(tuning, keyPitchClass) - pattern.referenceRootFret;
}

export function generatePatternAscendingSteps(options: GeneratePatternExerciseOptions): ExerciseStep[] {
  const {
    definition,
    pattern,
    tuning,
    a4FrequencyHz = 440,
    accidentalPreference = "sharps",
  } = options;
  const keyPitchClass = normalizePitchClass(options.keyPitchClass);
  assertValidScaleDefinition(definition);
  if (pattern.scaleId !== definition.id) {
    throw new Error(`Pattern ${pattern.id} belongs to ${pattern.scaleId}, not ${definition.id}.`);
  }
  const shift = patternTransposeSemitones(pattern, keyPitchClass, tuning);
  const prefix = `${definition.id}-${pattern.id}-${keyPitchClass}`;
  const positions = GUITAR_STRINGS_LOW_TO_HIGH.flatMap((stringNumber) =>
    pattern.fretsByString[stringNumber].map((referenceFret) => {
      const fret = referenceFret + shift;
      if (fret < 0) throw new Error(`${pattern.id} transposes below the nut for key ${keyPitchClass}.`);
      return fretPosition(tuning, stringNumber, fret, a4FrequencyHz, accidentalPreference);
    }),
  );
  return positions.map((position, index) =>
    scaleStepFromPosition(
      position,
      definition,
      keyPitchClass,
      index,
      prefix,
      a4FrequencyHz,
      accidentalPreference,
    ),
  );
}

export function generateScalePatternExercise(options: GeneratePatternExerciseOptions): Exercise {
  const direction = options.direction ?? "ascending";
  const keyPitchClass = normalizePitchClass(options.keyPitchClass);
  const ascending = generatePatternAscendingSteps(options);
  const keyName = pitchClassName(keyPitchClass, options.accidentalPreference);
  return {
    id: `exercise-${options.definition.id}-${options.pattern.id}-${keyPitchClass}-${direction}`,
    title: `${keyName} ${options.definition.name} · ${options.pattern.name}`,
    kind: "scale",
    definitionId: options.definition.id,
    keyPitchClass,
    keyName,
    patternId: options.pattern.id,
    direction,
    steps: applyDirection(ascending, direction),
    source: "built-in",
  };
}

export function generateScaleBoxAscendingSteps(options: GenerateScaleBoxOptions): ExerciseStep[] {
  const {
    definition,
    tuning,
    boxWidthFrets = 4,
    maxFret = 24,
    strings = GUITAR_STRINGS_LOW_TO_HIGH,
    a4FrequencyHz = 440,
    accidentalPreference = "sharps",
  } = options;
  assertValidScaleDefinition(definition);
  const keyPitchClass = normalizePitchClass(options.keyPitchClass);
  const startFret = options.startFret ?? rootFretOnLowE(tuning, keyPitchClass);
  const endFret = options.endFret ?? Math.min(startFret + boxWidthFrets, maxFret);
  if (!Number.isInteger(startFret) || !Number.isInteger(endFret) || startFret < 0 || endFret < startFret || endFret > maxFret) {
    throw new RangeError("Scale box fret range is invalid.");
  }
  const intervalSet = new Set(definition.intervalSemitones);
  const positions = strings.flatMap((stringNumber) => {
    const onString = [];
    for (let fret = startFret; fret <= endFret; fret += 1) {
      const interval = normalizePitchClass(fretToMidi(tuning, stringNumber, fret) - keyPitchClass);
      if (intervalSet.has(interval)) {
        onString.push(fretPosition(tuning, stringNumber, fret, a4FrequencyHz, accidentalPreference));
      }
    }
    return onString;
  });
  const prefix = `${definition.id}-box-${keyPitchClass}-${startFret}-${endFret}`;
  return positions.map((position, index) =>
    scaleStepFromPosition(
      position,
      definition,
      keyPitchClass,
      index,
      prefix,
      a4FrequencyHz,
      accidentalPreference,
    ),
  );
}

export function generateScaleBoxExercise(options: GenerateScaleBoxOptions): Exercise {
  const direction = options.direction ?? "ascending";
  const keyPitchClass = normalizePitchClass(options.keyPitchClass);
  const keyName = pitchClassName(keyPitchClass, options.accidentalPreference);
  return {
    id: `exercise-${options.definition.id}-box-${keyPitchClass}-${options.startFret ?? "root"}-${direction}`,
    title: `${keyName} ${options.definition.name} · root position`,
    kind: options.definition.family === "custom" ? "custom-scale" : "scale",
    definitionId: options.definition.id,
    keyPitchClass,
    keyName,
    patternId: "root-position-box",
    direction,
    steps: applyDirection(generateScaleBoxAscendingSteps(options), direction),
    source: options.source ?? (options.definition.family === "custom" ? "custom" : "built-in"),
  };
}
