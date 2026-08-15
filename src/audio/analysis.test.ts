import { describe, expect, it } from "vitest";
import { MpmPitchDetector, choosePitchFrameSize } from "./pitchDetector";
import { centsBetween, midiToFrequency } from "./music";
import { renderSyntheticScript } from "./synthetic";
import { PitchStreamAnalyser } from "./analysis";
import {
  clarityThresholdsForConfidence,
  DEFAULT_PITCH_ANALYSIS_CONFIG,
} from "./types";

describe("MPM pitch analysis", () => {
  it("uses guitar-friendly defaults and derives the display gate from confidence", () => {
    expect(DEFAULT_PITCH_ANALYSIS_CONFIG).toMatchObject({
      minimumFrequency: 60,
      minimumDisplayClarity: 0.6,
      minimumAssessmentClarity: 0.75,
      stabilitySpreadCents: 35,
      gateDb: -62,
      onsetAttackDb: 4,
    });
    expect(clarityThresholdsForConfidence(0.75)).toEqual({
      minimumAssessmentClarity: 0.75,
      minimumDisplayClarity: 0.6,
    });
    expect(clarityThresholdsForConfidence(0.5)).toEqual({
      minimumAssessmentClarity: 0.5,
      minimumDisplayClarity: 0.35,
    });
  });

  it("uses enough samples for low guitar notes", () => {
    expect(choosePitchFrameSize(44_100)).toBe(4096);
    expect(choosePitchFrameSize(48_000)).toBe(4096);
    expect(choosePitchFrameSize(96_000)).toBe(8192);
  });

  it.each([40, 45, 52, 57, 64, 69, 76, 83, 88])(
    "detects clean harmonic MIDI %i",
    (midi) => {
      const sampleRate = 48_000;
      const frameSize = 4096;
      const audio = renderSyntheticScript({
        sampleRate,
        segments: [{ type: "tone", midi, durationMs: 350 }],
      });
      const stableFrame = audio.slice(4800, 4800 + frameSize);
      const detector = new MpmPitchDetector({ frameSize, threshold: 0.93 });
      const result = detector.analyse(stableFrame, sampleRate);
      expect(result).not.toBeNull();
      expect(
        Math.abs(centsBetween(result!.frequency, midiToFrequency(midi))),
      ).toBeLessThan(0.5);
      expect(result!.clarity).toBeGreaterThan(0.98);
    },
  );

  it("rejects out-of-range and silent input", () => {
    const detector = new MpmPitchDetector({ frameSize: 4096 });
    expect(detector.analyse(new Float32Array(4096), 48_000)).toBeNull();
  });

  it("accepts drop-D below the former 75 Hz cutoff", () => {
    const sampleRate = 48_000;
    const frameSize = 4096;
    const audio = renderSyntheticScript({
      sampleRate,
      segments: [{ type: "tone", midi: 38, durationMs: 300 }],
    });
    const detector = new MpmPitchDetector({ frameSize });
    const result = detector.analyse(audio.slice(4096, 4096 + frameSize), sampleRate);

    expect(result).not.toBeNull();
    expect(result!.frequency).toBeCloseTo(midiToFrequency(38), 1);
  });

  it("stabilises a streamed guitar-range note without accepting quiet noise", () => {
    const sampleRate = 48_000;
    const analyser = new PitchStreamAnalyser({ sampleRate });
    const audio = renderSyntheticScript({
      sampleRate,
      segments: [
        { type: "silence", durationMs: 120 },
        { type: "noise", durationMs: 120, gain: 0.001 },
        { type: "tone", midi: 57, durationMs: 650 },
      ],
    });
    const observations = [] as ReturnType<PitchStreamAnalyser["push"]>;
    for (let offset = 0; offset < audio.length; offset += 1024) {
      observations.push(
        ...analyser.push({
          samples: audio.slice(offset, offset + 1024),
          startFrame: offset,
          sampleRate,
        }),
      );
    }
    expect(observations.some((observation) => observation.stable)).toBe(true);
    expect(observations.at(-1)).toMatchObject({ midi: 57, noteName: "A" });
  });
});
