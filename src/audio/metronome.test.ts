import { describe, expect, it } from "vitest";
import {
  describeMetronomeTick,
  recoverLateSchedule,
  renderMetronomeClick,
} from "./metronome";

function peak(samples: Float32Array): number {
  return samples.reduce((highest, sample) => Math.max(highest, Math.abs(sample)), 0);
}

function rms(samples: Float32Array): number {
  return Math.sqrt(
    samples.reduce((total, sample) => total + sample * sample, 0) /
      Math.max(1, samples.length),
  );
}

describe("metronome timing", () => {
  it("starts a new accented bar after any count-in length", () => {
    expect(describeMetronomeTick(0, 1, 1, 4, 2)).toMatchObject({
      beat: 0,
      accent: true,
      countIn: true,
    });
    expect(describeMetronomeTick(1, 1.5, 1, 4, 2).accent).toBe(false);
    expect(describeMetronomeTick(2, 2, 1, 4, 2)).toMatchObject({
      beat: 2,
      accent: true,
      countIn: false,
    });
    expect(describeMetronomeTick(6, 4, 1, 4, 2).accent).toBe(true);
  });

  it("keeps subdivisions quiet and accents the first musical downbeat", () => {
    expect(describeMetronomeTick(3, 1, 2, 4, 2).accent).toBe(false);
    expect(describeMetronomeTick(4, 1.25, 2, 4, 2)).toMatchObject({
      subdivision: 0,
      accent: true,
      countIn: false,
    });
  });

  it("skips overdue ticks instead of scheduling a catch-up burst", () => {
    expect(
      recoverLateSchedule({ tick: 4, atContextTime: 5 }, 6.2, 0.5),
    ).toEqual({ tick: 7, atContextTime: 6.5 });
    expect(
      recoverLateSchedule({ tick: 4, atContextTime: 6.18 }, 6.2, 0.5),
    ).toEqual({ tick: 4, atContextTime: 6.18 });
  });
});

describe("metronome click", () => {
  it("renders a longer, deterministic click with a clear accent", () => {
    const sampleRate = 48_000;
    const normal = renderMetronomeClick(sampleRate, 2000, 0.62);
    const repeated = renderMetronomeClick(sampleRate, 2000, 0.62);
    const accent = renderMetronomeClick(sampleRate, 3150, 1);

    expect(normal).toHaveLength(2880);
    expect(normal).toEqual(repeated);
    expect(peak(normal)).toBeCloseTo(0.62, 4);
    expect(peak(accent)).toBeCloseTo(1, 4);
    expect(
      rms(normal.slice(Math.floor(0.025 * sampleRate), Math.floor(0.05 * sampleRate))),
    ).toBeGreaterThan(0.005);
    expect(Math.abs(normal.at(-1) ?? 1)).toBeLessThan(0.01);
  });
});
