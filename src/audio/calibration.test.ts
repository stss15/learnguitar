import { describe, expect, it } from "vitest";
import {
  applyLatencyCorrection,
  deriveInputCalibration,
  deriveLoopbackLatency,
} from "./calibration";
import type { LevelObservation } from "./types";

describe("audio calibration", () => {
  it("derives a conservative gate from quiet and playing levels", () => {
    const quiet = [-53, -52, -51, -50].map(level);
    const playing = [-24, -22, -20, -18].map(level);
    const calibration = deriveInputCalibration(quiet, playing);
    expect(calibration.gateDb).toBeCloseTo(-42.15, 1);
    expect(calibration.signalToNoiseDb).toBeGreaterThan(28);
    expect(calibration.quality).toBe("good");
  });

  it("keeps calibrated gates usable in very quiet and noisy rooms", () => {
    const veryQuiet = deriveInputCalibration(
      [-90, -89, -88, -87].map(level),
      [-35, -34, -33, -32].map(level),
    );
    const noisy = deriveInputCalibration(
      [-38, -37, -36, -35].map(level),
      [-20, -19, -18, -17].map(level),
    );

    expect(veryQuiet.gateDb).toBe(-70);
    expect(noisy.gateDb).toBe(-35);
  });

  it("uses a robust median loopback correction", () => {
    const scheduled = [1, 1.4, 1.8, 2.2, 2.6, 3, 3.4, 3.8];
    const detected = scheduled.map((time, index) =>
      time + (index === 5 ? 0.09 : 0.071 + (index % 2) * 0.001),
    );
    const calibration = deriveLoopbackLatency(scheduled, detected, {
      inputDeviceId: "mic",
      sampleRate: 48_000,
    });
    expect(calibration.correctionMs).toBeCloseTo(71.5, 0);
    expect(applyLatencyCorrection(4, calibration)).toBeCloseTo(3.9285, 3);
  });
});

function level(rmsDb: number): LevelObservation {
  return {
    atContextTime: 0,
    rms: 10 ** (rmsDb / 20),
    rmsDb,
    peak: 10 ** ((rmsDb + 3) / 20),
    peakDb: rmsDb + 3,
  };
}
