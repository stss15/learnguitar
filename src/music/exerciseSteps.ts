import type {
  AccidentalPreference,
  ExerciseDirection,
  ExerciseStep,
  FretPosition,
  ScaleDefinition,
} from "../domain";
import { midiToNote, normalizePitchClass, pitchClassName } from "./notes";

export function stepFromPosition(
  position: FretPosition,
  keyPitchClass: number,
  intervals: readonly number[],
  degreeLabels: readonly string[],
  index: number,
  idPrefix: string,
  a4FrequencyHz = 440,
  accidentalPreference: AccidentalPreference = "sharps",
): ExerciseStep {
  const intervalSemitones = normalizePitchClass(position.note.pitchClass - keyPitchClass);
  const degreeIndex = intervals.indexOf(intervalSemitones);
  if (degreeIndex < 0) {
    throw new Error(
      `Position ${position.stringNumber}/${position.fret} has interval ${intervalSemitones}, outside the definition.`,
    );
  }
  const note = midiToNote(position.note.midi, a4FrequencyHz, accidentalPreference);
  return {
    id: `${idPrefix}-s${position.stringNumber}f${position.fret}-${index}`,
    index,
    stringNumber: position.stringNumber,
    fret: position.fret,
    midi: note.midi,
    pitchClass: note.pitchClass,
    octave: note.octave,
    noteName: pitchClassName(note.pitchClass, accidentalPreference),
    frequencyHz: note.frequencyHz,
    intervalSemitones,
    degreeLabel: degreeLabels[degreeIndex] ?? `${intervalSemitones}st`,
    isRoot: intervalSemitones === 0,
  };
}

export function scaleStepFromPosition(
  position: FretPosition,
  definition: ScaleDefinition,
  keyPitchClass: number,
  index: number,
  idPrefix: string,
  a4FrequencyHz = 440,
  accidentalPreference: AccidentalPreference = "sharps",
): ExerciseStep {
  return stepFromPosition(
    position,
    keyPitchClass,
    definition.intervalSemitones,
    definition.degreeLabels,
    index,
    idPrefix,
    a4FrequencyHz,
    accidentalPreference,
  );
}

/**
 * Applies direction without duplicating the apex. A repeated pitch at two
 * deliberately different fret positions remains intact.
 */
export function applyDirection(ascending: readonly ExerciseStep[], direction: ExerciseDirection): ExerciseStep[] {
  if (ascending.length === 0) return [];
  const ordered =
    direction === "ascending"
      ? [...ascending]
      : direction === "descending"
        ? [...ascending].reverse()
        : [...ascending, ...ascending.slice(0, -1).reverse()];

  return ordered.map((step, index) => ({
    ...step,
    id: `${step.id.split("-step-")[0] ?? step.id}-step-${index}`,
    index,
  }));
}
