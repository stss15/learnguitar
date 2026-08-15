import { describe, expect, it } from "vitest";
import {
  classifyPitchAgainstTarget,
  derivePitchToleranceRecommendation,
  describePitchMiss,
  MAX_PITCH_TOLERANCE_CENTS,
  normalizePitchToleranceCents,
  pitchAcceptanceBand,
  SEMITONE_GUARD_CENTS,
  type PitchResponseReading,
} from "./pitchTolerance";

describe("pitch tolerance", () => {
  it("separates target-note identity from intonation", () => {
    const boundary = classifyPitchAgainstTarget(69.3, 69, 30);
    expect(boundary).toMatchObject({
      kind: "within-tolerance",
      nearestMidi: 69,
    });
    expect(boundary.centsDelta).toBeCloseTo(30, 8);
    expect(classifyPitchAgainstTarget(69.51, 69, 45)).toMatchObject({
      kind: "different-note",
      nearestMidi: 70,
    });
    expect(classifyPitchAgainstTarget(70, 69, 45).kind).toBe(
      "different-note",
    );
  });

  it("allows more room sharp than flat, because fretting pushes notes sharp", () => {
    // A tolerance of 30 accepts 30 cents flat but 40 cents sharp.
    expect(classifyPitchAgainstTarget(69 - 0.3, 69, 30).kind).toBe(
      "within-tolerance",
    );
    expect(classifyPitchAgainstTarget(69 - 0.31, 69, 30).kind).toBe(
      "same-note-out-of-tune",
    );
    expect(classifyPitchAgainstTarget(69 + 0.4, 69, 30).kind).toBe(
      "within-tolerance",
    );
    expect(classifyPitchAgainstTarget(69 + 0.41, 69, 30).kind).toBe(
      "same-note-out-of-tune",
    );
  });

  it("accepts a firmly fretted note but not a sloppy one", () => {
    // Heavy first-position fretting on a roughly tuned guitar reads sharp.
    expect(classifyPitchAgainstTarget(52.22, 52).kind).toBe("within-tolerance");
    // Half a semitone out is not the note, however it was fretted.
    expect(classifyPitchAgainstTarget(52.45, 52).kind).toBe(
      "same-note-out-of-tune",
    );
  });

  it("never lets the accept band reach the semitone boundary", () => {
    const widest = pitchAcceptanceBand(MAX_PITCH_TOLERANCE_CENTS);
    expect(widest.sharpLimitCents).toBe(SEMITONE_GUARD_CENTS);
    expect(widest.sharpLimitCents).toBeLessThan(50);
    expect(Math.abs(widest.flatLimitCents)).toBeLessThan(50);
    // An adjacent semitone stays a different note at any tolerance.
    expect(classifyPitchAgainstTarget(69.5, 69, MAX_PITCH_TOLERANCE_CENTS).kind)
      .toBe("different-note");
  });

  it("gives the correction that matches the direction of the miss", () => {
    expect(describePitchMiss(18)).toBe(
      "18¢ sharp · ease off the fretting pressure, or check your tuning",
    );
    expect(describePitchMiss(-22.4)).toBe(
      "22¢ flat · fret just behind the wire, or check your tuning",
    );
  });

  it("keeps every configured tolerance below the semitone boundary", () => {
    expect(normalizePitchToleranceCents(10)).toBe(20);
    expect(normalizePitchToleranceCents(42.4)).toBe(42);
    expect(normalizePitchToleranceCents(99)).toBe(
      MAX_PITCH_TOLERANCE_CENTS,
    );
    expect(MAX_PITCH_TOLERANCE_CENTS).toBeLessThan(50);
  });

  it("recommends modest headroom from typical fretted-note response", () => {
    const result = derivePitchToleranceRecommendation(
      readingsFor([
        [8, 9, 10, 11, 45],
        [13, 14, 15, 16, -42],
        [17, 18, 19, 20, 48],
        [20, 21, 22, 23, -49],
      ]),
    );

    expect(result).toMatchObject({
      targetCount: 4,
      readingCount: 20,
      recommendedToleranceCents: 30,
    });
    expect(result.medianAbsoluteCents).toBeCloseTo(16.5, 2);
    expect(result.variationCents).toBeLessThan(3);
    // 30 cents flat, 40 sharp — comfortably clear of this response.
    expect(pitchAcceptanceBand(result.recommendedToleranceCents)).toEqual({
      flatLimitCents: -30,
      sharpLimitCents: 40,
    });
  });

  it("raises and safely caps the recommendation for a variable response", () => {
    const result = derivePitchToleranceRecommendation(
      readingsFor([
        [24, 28, 31, 34],
        [28, 32, 35, 39],
        [31, 35, 39, 43],
        [34, 38, 42, 46],
      ]),
    );

    expect(result.recommendedToleranceCents).toBe(45);
    expect(result.recommendedToleranceCents).toBeLessThan(50);
  });

  it("requires several steady readings from four different targets", () => {
    expect(() =>
      derivePitchToleranceRecommendation(readingsFor([
        [5, 6, 7, 8],
        [9, 10, 11, 12],
        [13, 14, 15, 16],
      ])),
    ).toThrow(/4 fretted notes/);
  });
});

function readingsFor(groups: number[][]): PitchResponseReading[] {
  return groups.flatMap((centsValues, index) => {
    const targetMidi = 50 + index * 4;
    return centsValues.map((cents) => ({
      targetMidi,
      detectedMidi: targetMidi + cents / 100,
    }));
  });
}
