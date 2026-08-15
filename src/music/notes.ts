import type { AccidentalPreference, Note } from "../domain";

export const SHARP_NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"] as const;
export const FLAT_NOTE_NAMES = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"] as const;

export const DEFAULT_A4_FREQUENCY_HZ = 440;
export const MIDI_A4 = 69;

export function normalizePitchClass(value: number): number {
  if (!Number.isFinite(value)) {
    throw new RangeError("Pitch class must be a finite number.");
  }
  return ((Math.round(value) % 12) + 12) % 12;
}

export function midiToFrequency(midi: number, a4FrequencyHz = DEFAULT_A4_FREQUENCY_HZ): number {
  if (!Number.isFinite(midi) || !Number.isFinite(a4FrequencyHz) || a4FrequencyHz <= 0) {
    throw new RangeError("MIDI and A4 frequency must be finite; A4 must be positive.");
  }
  return a4FrequencyHz * 2 ** ((midi - MIDI_A4) / 12);
}

export function frequencyToMidiFloat(frequencyHz: number, a4FrequencyHz = DEFAULT_A4_FREQUENCY_HZ): number {
  if (!Number.isFinite(frequencyHz) || frequencyHz <= 0 || !Number.isFinite(a4FrequencyHz) || a4FrequencyHz <= 0) {
    throw new RangeError("Frequencies must be finite and positive.");
  }
  return MIDI_A4 + 12 * Math.log2(frequencyHz / a4FrequencyHz);
}

export function frequencyToNearestMidi(frequencyHz: number, a4FrequencyHz = DEFAULT_A4_FREQUENCY_HZ): number {
  return Math.round(frequencyToMidiFloat(frequencyHz, a4FrequencyHz));
}

export function centsFromMidi(frequencyHz: number, nearestMidi: number, a4FrequencyHz = DEFAULT_A4_FREQUENCY_HZ): number {
  return 1200 * Math.log2(frequencyHz / midiToFrequency(nearestMidi, a4FrequencyHz));
}

export function frequencyToPitch(frequencyHz: number, a4FrequencyHz = DEFAULT_A4_FREQUENCY_HZ): {
  midi: number;
  midiFloat: number;
  cents: number;
} {
  const midiFloat = frequencyToMidiFloat(frequencyHz, a4FrequencyHz);
  const midi = Math.round(midiFloat);
  return { midi, midiFloat, cents: (midiFloat - midi) * 100 };
}

export function pitchClassName(
  pitchClass: number,
  accidentalPreference: AccidentalPreference = "sharps",
): string {
  const names = accidentalPreference === "flats" ? FLAT_NOTE_NAMES : SHARP_NOTE_NAMES;
  return names[normalizePitchClass(pitchClass)];
}

export function midiToOctave(midi: number): number {
  if (!Number.isInteger(midi)) {
    throw new RangeError("A named MIDI note must be an integer.");
  }
  return Math.floor(midi / 12) - 1;
}

export function midiToNote(
  midi: number,
  a4FrequencyHz = DEFAULT_A4_FREQUENCY_HZ,
  accidentalPreference: AccidentalPreference = "sharps",
): Note {
  if (!Number.isInteger(midi)) {
    throw new RangeError("A named MIDI note must be an integer.");
  }
  const pitchClass = normalizePitchClass(midi);
  const octave = midiToOctave(midi);
  return {
    midi,
    pitchClass,
    octave,
    name: `${pitchClassName(pitchClass, accidentalPreference)}${octave}`,
    frequencyHz: midiToFrequency(midi, a4FrequencyHz),
  };
}

export function semitoneDistance(fromPitchClass: number, toPitchClass: number): number {
  return normalizePitchClass(toPitchClass - fromPitchClass);
}
