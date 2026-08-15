import { describe, expect, it } from "vitest";
import { MAJOR_TRIAD, MINOR_TRIAD, STANDARD_TUNING } from "../data";
import type { TriadInversion } from "../domain";
import { normalizePitchClass } from "./notes";
import { ADJACENT_TRIAD_STRING_SETS, generateTriadExercise, generateTriadVoicings } from "./triads";

describe("triad generation", () => {
  it("generates known C-major inversions on strings 3–2–1", () => {
    const expected = {
      root: [[3, 5, "C4"], [2, 5, "E4"], [1, 3, "G4"]],
      first: [[3, 9, "E4"], [2, 8, "G4"], [1, 8, "C5"]],
      second: [[3, 0, "G3"], [2, 1, "C4"], [1, 0, "E4"]],
    };
    for (const inversion of ["root", "first", "second"] as const) {
      const voicing = generateTriadVoicings(MAJOR_TRIAD, 0, inversion, STANDARD_TUNING, {
        stringSets: [[3, 2, 1]],
      })[0];
      expect(voicing.positions.map(({ stringNumber, fret, note }) => [stringNumber, fret, note.name])).toEqual(
        expected[inversion],
      );
    }
  });

  it("provides every inversion on every adjacent string set in every key", () => {
    const inversions: TriadInversion[] = ["root", "first", "second"];
    for (const definition of [MAJOR_TRIAD, MINOR_TRIAD]) {
      for (let key = 0; key < 12; key += 1) {
        for (const inversion of inversions) {
          for (const stringSet of ADJACENT_TRIAD_STRING_SETS) {
            const voicings = generateTriadVoicings(definition, key, inversion, STANDARD_TUNING, {
              fretRange: [0, 15],
              stringSets: [stringSet],
            });
            expect(voicings.length).toBeGreaterThan(0);
            for (const voicing of voicings) {
              expect(new Set(voicing.positions.map(({ note }) => normalizePitchClass(note.midi - key)))).toEqual(
                new Set(definition.intervalSemitones),
              );
            }
          }
        }
      }
    }
  });

  it("turns a selected voicing into learnable exercise steps", () => {
    const exercise = generateTriadExercise(MINOR_TRIAD, 9, "root", STANDARD_TUNING, {
      stringSets: [[3, 2, 1]],
      direction: "ascending-descending",
    });
    expect(exercise.kind).toBe("triad");
    expect(exercise.steps).toHaveLength(5);
    expect(exercise.steps.map(({ intervalSemitones }) => intervalSemitones)).toEqual([0, 3, 7, 3, 0]);
  });
});
