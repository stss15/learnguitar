import type {
  AccidentalPreference,
  CagedDefinition,
  Exercise,
  ExerciseDirection,
  GuitarStringNumber,
  GuitarTuning,
} from "../domain";
import { fretPosition } from "./fretboard";
import { applyDirection, stepFromPosition } from "./exerciseSteps";
import { normalizePitchClass, pitchClassName } from "./notes";

const MAJOR_TRIAD_INTERVALS = [0, 4, 7] as const;
const MAJOR_TRIAD_LABELS = ["1", "3", "5"] as const;
const STRING_FOR_CAGED_INDEX: GuitarStringNumber[] = [6, 5, 4, 3, 2, 1];

export function cagedShiftForKey(definition: CagedDefinition, keyPitchClass: number): number {
  return normalizePitchClass(keyPitchClass - definition.baseRootPitchClass);
}

export function generateCagedExercise(
  definition: CagedDefinition,
  keyPitchClassInput: number,
  tuning: GuitarTuning,
  options: {
    direction?: ExerciseDirection;
    a4FrequencyHz?: number;
    accidentalPreference?: AccidentalPreference;
  } = {},
): Exercise {
  const keyPitchClass = normalizePitchClass(keyPitchClassInput);
  const shift = cagedShiftForKey(definition, keyPitchClass);
  const positions = definition.openFrets.flatMap((openFret, index) => {
    if (openFret === null) return [];
    const stringNumber = STRING_FOR_CAGED_INDEX[index];
    return [fretPosition(tuning, stringNumber, openFret + shift, options.a4FrequencyHz, options.accidentalPreference)];
  });
  const ascending = positions.map((position, index) =>
    stepFromPosition(
      position,
      keyPitchClass,
      MAJOR_TRIAD_INTERVALS,
      MAJOR_TRIAD_LABELS,
      index,
      `${definition.id}-k${keyPitchClass}`,
      options.a4FrequencyHz,
      options.accidentalPreference,
    ),
  );
  const direction = options.direction ?? "ascending";
  const keyName = pitchClassName(keyPitchClass, options.accidentalPreference);
  return {
    id: `exercise-${definition.id}-${keyPitchClass}-${direction}`,
    title: `${keyName} ${definition.name}`,
    kind: "caged",
    definitionId: definition.id,
    keyPitchClass,
    keyName,
    patternId: definition.form,
    direction,
    steps: applyDirection(ascending, direction),
    source: "built-in",
  };
}
