import { describe, expect, it } from "vitest";
import { CAGED_DEFINITIONS, STANDARD_TUNING } from "../data";
import { cagedShiftForKey, generateCagedExercise } from "./caged";

describe("CAGED chord-tone maps", () => {
  it("uses the canonical open C A G E D forms", () => {
    expect(CAGED_DEFINITIONS.map(({ form, openFrets }) => [form, openFrets])).toEqual([
      ["C", [null, 3, 2, 0, 1, 0]],
      ["A", [null, 0, 2, 2, 2, 0]],
      ["G", [3, 2, 0, 0, 0, 3]],
      ["E", [0, 2, 2, 1, 0, 0]],
      ["D", [null, null, 0, 2, 3, 2]],
    ]);
  });

  it("places the five C-major forms at shifts 0, 3, 5, 8 and 10", () => {
    expect(CAGED_DEFINITIONS.map((definition) => cagedShiftForKey(definition, 0))).toEqual([0, 3, 5, 8, 10]);
  });

  it("transposes every form through all keys while retaining only 1, 3 and 5", () => {
    for (const definition of CAGED_DEFINITIONS) {
      for (let key = 0; key < 12; key += 1) {
        const exercise = generateCagedExercise(definition, key, STANDARD_TUNING);
        expect(new Set(exercise.steps.map(({ intervalSemitones }) => intervalSemitones))).toEqual(new Set([0, 4, 7]));
        expect(exercise.steps.some(({ isRoot }) => isRoot)).toBe(true);
      }
    }
  });
});
