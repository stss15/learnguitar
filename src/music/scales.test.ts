import { describe, expect, it } from "vitest";
import {
  MAJOR_PENTATONIC,
  MAJOR_SCALE,
  MINOR_PENTATONIC,
  MINOR_PENTATONIC_PATTERNS,
  NATURAL_MINOR_SCALE,
  STANDARD_TUNING,
} from "../data";
import { normalizePitchClass } from "./notes";
import {
  createCustomScaleDefinition,
  generatePatternAscendingSteps,
  generateScaleBoxExercise,
  generateScalePatternExercise,
} from "./scales";

const EXPECTED_A_FRETS = [
  [[5, 8], [5, 7], [5, 7], [5, 7], [5, 8], [5, 8]],
  [[8, 10], [7, 10], [7, 10], [7, 9], [8, 10], [8, 10]],
  [[10, 12], [10, 12], [10, 12], [9, 12], [10, 13], [10, 12]],
  [[12, 15], [12, 15], [12, 14], [12, 14], [13, 15], [12, 15]],
  [[15, 17], [15, 17], [14, 17], [14, 17], [15, 17], [15, 17]],
];

describe("scale content and generation", () => {
  it("matches the exact A-minor pentatonic Position 1 golden sequence", () => {
    const steps = generatePatternAscendingSteps({
      definition: MINOR_PENTATONIC,
      pattern: MINOR_PENTATONIC_PATTERNS[0],
      keyPitchClass: 9,
      tuning: STANDARD_TUNING,
    });
    expect(steps.map(({ stringNumber, fret, noteName, octave, midi }) => [stringNumber, fret, `${noteName}${octave}`, midi])).toEqual([
      [6, 5, "A2", 45],
      [6, 8, "C3", 48],
      [5, 5, "D3", 50],
      [5, 7, "E3", 52],
      [4, 5, "G3", 55],
      [4, 7, "A3", 57],
      [3, 5, "C4", 60],
      [3, 7, "D4", 62],
      [2, 5, "E4", 64],
      [2, 8, "G4", 67],
      [1, 5, "A4", 69],
      [1, 8, "C5", 72],
    ]);
  });

  it("stores all five checked A-minor pentatonic positions exactly", () => {
    expect(
      MINOR_PENTATONIC_PATTERNS.map((pattern) =>
        ([6, 5, 4, 3, 2, 1] as const).map((stringNumber) => pattern.fretsByString[stringNumber]),
      ),
    ).toEqual(EXPECTED_A_FRETS);
  });

  it("transposes every pentatonic position through all keys without changing its intervals", () => {
    for (let key = 0; key < 12; key += 1) {
      for (const pattern of MINOR_PENTATONIC_PATTERNS) {
        const steps = generatePatternAscendingSteps({
          definition: MINOR_PENTATONIC,
          pattern,
          keyPitchClass: key,
          tuning: STANDARD_TUNING,
        });
        expect(steps).toHaveLength(12);
        expect(steps.every(({ fret }) => fret >= 0 && fret <= 23)).toBe(true);
        expect(new Set(steps.map(({ midi }) => normalizePitchClass(midi - key)))).toEqual(
          new Set(MINOR_PENTATONIC.intervalSemitones),
        );
      }
    }
  });

  it("handles directions without playing the apex twice", () => {
    const exercise = generateScalePatternExercise({
      definition: MINOR_PENTATONIC,
      pattern: MINOR_PENTATONIC_PATTERNS[0],
      keyPitchClass: 9,
      tuning: STANDARD_TUNING,
      direction: "ascending-descending",
    });
    expect(exercise.steps).toHaveLength(23);
    expect(exercise.steps[11].midi).toBe(72);
    expect(exercise.steps[12].midi).toBe(69);
    expect(exercise.steps.at(-1)?.midi).toBe(45);
  });

  it.each([MAJOR_PENTATONIC, MAJOR_SCALE, NATURAL_MINOR_SCALE])(
    "generates a playable root-position box for $name",
    (definition) => {
      for (let key = 0; key < 12; key += 1) {
        const exercise = generateScaleBoxExercise({ definition, keyPitchClass: key, tuning: STANDARD_TUNING });
        expect(new Set(exercise.steps.map(({ intervalSemitones }) => intervalSemitones))).toEqual(
          new Set(definition.intervalSemitones),
        );
      }
    },
  );

  it("creates and generates a custom scale without UI-specific hard-coding", () => {
    const custom = createCustomScaleDefinition("custom-1", "My scale", [10, 0, 3, 7, 3]);
    expect(custom.intervalSemitones).toEqual([0, 3, 7, 10]);
    expect(custom.degreeLabels).toEqual(["1", "b3", "5", "b7"]);
    const exercise = generateScaleBoxExercise({
      definition: custom,
      keyPitchClass: 2,
      tuning: STANDARD_TUNING,
    });
    expect(exercise.kind).toBe("custom-scale");
    expect(exercise.source).toBe("custom");
    expect(new Set(exercise.steps.map(({ intervalSemitones }) => intervalSemitones))).toEqual(new Set([0, 3, 7, 10]));
  });
});
