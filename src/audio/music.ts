import {
  DEFAULT_A4_HZ,
  type NoteIdentity,
  type NoteSpelling,
} from "./types";

const SHARP_NAMES = [
  "C",
  "C#",
  "D",
  "D#",
  "E",
  "F",
  "F#",
  "G",
  "G#",
  "A",
  "A#",
  "B",
] as const;

const FLAT_NAMES = [
  "C",
  "Db",
  "D",
  "Eb",
  "E",
  "F",
  "Gb",
  "G",
  "Ab",
  "A",
  "Bb",
  "B",
] as const;

export function midiToFrequency(
  midi: number,
  a4Hz: number = DEFAULT_A4_HZ,
): number {
  assertPositiveFinite(a4Hz, "A4 frequency");
  if (!Number.isFinite(midi)) {
    throw new RangeError("MIDI note must be finite");
  }
  return a4Hz * 2 ** ((midi - 69) / 12);
}

export function frequencyToMidiFloat(
  frequency: number,
  a4Hz: number = DEFAULT_A4_HZ,
): number {
  assertPositiveFinite(frequency, "Frequency");
  assertPositiveFinite(a4Hz, "A4 frequency");
  return 69 + 12 * Math.log2(frequency / a4Hz);
}

export function midiToNoteName(
  midi: number,
  spelling: NoteSpelling = "sharps",
): string {
  if (!Number.isFinite(midi)) {
    throw new RangeError("MIDI note must be finite");
  }
  const names = spelling === "flats" ? FLAT_NAMES : SHARP_NAMES;
  return names[positiveModulo(Math.round(midi), 12)];
}

export function midiToOctave(midi: number): number {
  if (!Number.isFinite(midi)) {
    throw new RangeError("MIDI note must be finite");
  }
  return Math.floor(Math.round(midi) / 12) - 1;
}

export function centsBetween(
  frequency: number,
  referenceFrequency: number,
): number {
  assertPositiveFinite(frequency, "Frequency");
  assertPositiveFinite(referenceFrequency, "Reference frequency");
  return 1200 * Math.log2(frequency / referenceFrequency);
}

export function frequencyToNote(
  frequency: number,
  options: { a4Hz?: number; spelling?: NoteSpelling } = {},
): NoteIdentity {
  const a4Hz = options.a4Hz ?? DEFAULT_A4_HZ;
  const midiFloat = frequencyToMidiFloat(frequency, a4Hz);
  const midi = Math.round(midiFloat);
  return {
    midi,
    midiFloat,
    noteName: midiToNoteName(midi, options.spelling),
    octave: midiToOctave(midi),
    frequency,
    cents: 100 * (midiFloat - midi),
  };
}

export function noteLabel(note: Pick<NoteIdentity, "noteName" | "octave">) {
  return `${note.noteName}${note.octave}`;
}

function positiveModulo(value: number, divisor: number): number {
  return ((value % divisor) + divisor) % divisor;
}

function assertPositiveFinite(value: number, label: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${label} must be a positive finite number`);
  }
}

