import { describe, expect, it } from "vitest";
import {
  centsBetween,
  frequencyToNote,
  midiToFrequency,
  midiToNoteName,
  midiToOctave,
} from "./music";

describe("music frequency conversion", () => {
  it("maps the standard guitar range accurately", () => {
    expect(midiToFrequency(40)).toBeCloseTo(82.4069, 3);
    expect(midiToFrequency(88)).toBeCloseTo(1318.5102, 3);
    expect(frequencyToNote(82.4069)).toMatchObject({
      midi: 40,
      noteName: "E",
      octave: 2,
    });
    expect(frequencyToNote(1318.5102)).toMatchObject({
      midi: 88,
      noteName: "E",
      octave: 6,
    });
  });

  it("supports sharps, flats, octaves, and cents", () => {
    expect(midiToNoteName(58)).toBe("A#");
    expect(midiToNoteName(58, "flats")).toBe("Bb");
    expect(midiToOctave(60)).toBe(4);
    expect(centsBetween(midiToFrequency(69.35), 440)).toBeCloseTo(35, 6);
  });
});

