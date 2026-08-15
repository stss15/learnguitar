import { describe, expect, it } from "vitest";
import {
  DEFAULT_REFERENCE_TONE_DURATION_SECONDS,
  buildReferencePartials,
} from "./referenceTone";

describe("reference-tone spectrum", () => {
  it("gives low E enough upper harmonics for small speakers", () => {
    const partials = buildReferencePartials(82.4069, 48_000);

    expect(DEFAULT_REFERENCE_TONE_DURATION_SECONDS).toBeGreaterThanOrEqual(1.5);
    expect(partials).toHaveLength(10);
    expect(partials.filter((partial) => partial.frequency >= 400)).toHaveLength(6);
    expect(partials.reduce((total, partial) => total + partial.amplitude, 0)).toBeCloseTo(3, 6);
  });

  it("decays upper partials faster and rejects aliased harmonics", () => {
    const low = buildReferencePartials(110, 48_000);
    expect(low.at(-1)!.t60Seconds).toBeLessThan(low[0].t60Seconds);

    const high = buildReferencePartials(10_000, 48_000);
    expect(high).toHaveLength(2);
    expect(high.every((partial) => partial.frequency <= 21_600)).toBe(true);
  });
});
