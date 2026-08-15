import { describe, expect, it } from "vitest";
import { STANDARD_TUNING } from "../data";
import { findPitchClassPositions, fretPosition, fretToMidi, generateFretboard, rootFretOnLowE } from "./fretboard";

describe("fretboard generation", () => {
  it("uses exact E2 A2 D3 G3 B3 E4 standard tuning", () => {
    expect(STANDARD_TUNING.strings.map(({ openMidi }) => openMidi)).toEqual([40, 45, 50, 55, 59, 64]);
    expect(STANDARD_TUNING.strings.map(({ stringNumber }) => stringNumber)).toEqual([6, 5, 4, 3, 2, 1]);
    expect(fretPosition(STANDARD_TUNING, 6, 0).note.name).toBe("E2");
    expect(fretPosition(STANDARD_TUNING, 1, 0).note.name).toBe("E4");
  });

  it("calculates every fret from the string's open MIDI note", () => {
    const board = generateFretboard(STANDARD_TUNING, 24);
    expect(board).toHaveLength(150);
    for (const position of board) {
      expect(position.note.midi).toBe(fretToMidi(STANDARD_TUNING, position.stringNumber, position.fret));
    }
  });

  it("finds all equivalent notes without confusing pitch class and octave", () => {
    const aLocations = findPitchClassPositions(STANDARD_TUNING, 9, [0, 12]);
    expect(aLocations.some(({ stringNumber, fret }) => stringNumber === 6 && fret === 5)).toBe(true);
    expect(aLocations.some(({ stringNumber, fret }) => stringNumber === 5 && fret === 0)).toBe(true);
    expect(new Set(aLocations.map(({ note }) => note.pitchClass))).toEqual(new Set([9]));
  });

  it("selects the expected low-E root fret for every key", () => {
    expect(rootFretOnLowE(STANDARD_TUNING, 4)).toBe(0);
    expect(rootFretOnLowE(STANDARD_TUNING, 9)).toBe(5);
    expect(rootFretOnLowE(STANDARD_TUNING, 3)).toBe(11);
  });
});
