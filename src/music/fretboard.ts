import type { AccidentalPreference, FretPosition, GuitarStringNumber, GuitarTuning } from "../domain";
import { midiToNote, normalizePitchClass } from "./notes";

export const GUITAR_STRINGS_LOW_TO_HIGH: GuitarStringNumber[] = [6, 5, 4, 3, 2, 1];

export function validateTuning(tuning: GuitarTuning): void {
  const strings = tuning.strings.map(({ stringNumber }) => stringNumber);
  const unique = new Set(strings);
  if (strings.length !== 6 || unique.size !== 6 || GUITAR_STRINGS_LOW_TO_HIGH.some((value) => !unique.has(value))) {
    throw new Error(`Tuning ${tuning.id} must define guitar strings 6 through 1 exactly once.`);
  }
  if (tuning.strings.some(({ openMidi }) => !Number.isInteger(openMidi))) {
    throw new Error(`Tuning ${tuning.id} contains a non-integer MIDI note.`);
  }
}

export function openMidiForString(tuning: GuitarTuning, stringNumber: GuitarStringNumber): number {
  const tuningString = tuning.strings.find((item) => item.stringNumber === stringNumber);
  if (!tuningString) {
    throw new Error(`Tuning ${tuning.id} has no string ${stringNumber}.`);
  }
  return tuningString.openMidi;
}

export function fretToMidi(tuning: GuitarTuning, stringNumber: GuitarStringNumber, fret: number): number {
  if (!Number.isInteger(fret) || fret < 0) {
    throw new RangeError("Fret must be a non-negative integer.");
  }
  return openMidiForString(tuning, stringNumber) + fret;
}

export function fretPosition(
  tuning: GuitarTuning,
  stringNumber: GuitarStringNumber,
  fret: number,
  a4FrequencyHz = 440,
  accidentalPreference: AccidentalPreference = "sharps",
): FretPosition {
  return {
    stringNumber,
    fret,
    note: midiToNote(fretToMidi(tuning, stringNumber, fret), a4FrequencyHz, accidentalPreference),
  };
}

export function generateFretboard(
  tuning: GuitarTuning,
  fretCount: number,
  a4FrequencyHz = 440,
  accidentalPreference: AccidentalPreference = "sharps",
): FretPosition[] {
  validateTuning(tuning);
  if (!Number.isInteger(fretCount) || fretCount < 0) {
    throw new RangeError("Fret count must be a non-negative integer.");
  }
  return GUITAR_STRINGS_LOW_TO_HIGH.flatMap((stringNumber) =>
    Array.from({ length: fretCount + 1 }, (_, fret) =>
      fretPosition(tuning, stringNumber, fret, a4FrequencyHz, accidentalPreference),
    ),
  );
}

export function findPitchClassPositions(
  tuning: GuitarTuning,
  pitchClass: number,
  fretRange: readonly [number, number],
  strings: readonly GuitarStringNumber[] = GUITAR_STRINGS_LOW_TO_HIGH,
): FretPosition[] {
  const [startFret, endFret] = fretRange;
  if (!Number.isInteger(startFret) || !Number.isInteger(endFret) || startFret < 0 || endFret < startFret) {
    throw new RangeError("Fret range must contain non-negative integers in ascending order.");
  }
  const wanted = normalizePitchClass(pitchClass);
  return strings.flatMap((stringNumber) => {
    const positions: FretPosition[] = [];
    for (let fret = startFret; fret <= endFret; fret += 1) {
      if (normalizePitchClass(fretToMidi(tuning, stringNumber, fret)) === wanted) {
        positions.push(fretPosition(tuning, stringNumber, fret));
      }
    }
    return positions;
  });
}

/** The first occurrence of a pitch class on string 6 between frets 0 and 11. */
export function rootFretOnLowE(tuning: GuitarTuning, pitchClass: number): number {
  const openPitchClass = normalizePitchClass(openMidiForString(tuning, 6));
  return normalizePitchClass(pitchClass - openPitchClass);
}
