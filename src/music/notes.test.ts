import { describe, expect, it } from "vitest";
import {
  centsFromMidi,
  frequencyToNearestMidi,
  frequencyToPitch,
  midiToFrequency,
  midiToNote,
  normalizePitchClass,
  pitchClassName,
} from "./notes";

describe("note conversion", () => {
  it("uses ISO concert pitch and round-trips MIDI notes", () => {
    expect(midiToFrequency(69)).toBe(440);
    expect(midiToFrequency(40)).toBeCloseTo(82.4069, 4);
    for (let midi = 40; midi <= 88; midi += 1) {
      const frequency = midiToFrequency(midi);
      expect(frequencyToNearestMidi(frequency)).toBe(midi);
      expect(frequencyToPitch(frequency).cents).toBeCloseTo(0, 8);
      expect(centsFromMidi(frequency, midi)).toBeCloseTo(0, 8);
    }
  });

  it("names MIDI notes with correct octaves and spelling", () => {
    expect(midiToNote(40).name).toBe("E2");
    expect(midiToNote(64).name).toBe("E4");
    expect(midiToNote(88).name).toBe("E6");
    expect(pitchClassName(1, "sharps")).toBe("C#");
    expect(pitchClassName(1, "flats")).toBe("Db");
  });

  it("normalizes pitch classes in either direction", () => {
    expect(normalizePitchClass(-1)).toBe(11);
    expect(normalizePitchClass(12)).toBe(0);
    expect(normalizePitchClass(25)).toBe(1);
  });
});
