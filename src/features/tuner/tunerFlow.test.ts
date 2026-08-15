import { describe, expect, it } from 'vitest';
import type { TuningString } from '../../domain';
import { midiToFrequency } from '../../music';
import {
  nextOpenString,
  orderedOpenStrings,
  targetRelativeCents,
} from './tunerFlow';

const standardStrings: TuningString[] = [
  { stringNumber: 1, openMidi: 64 },
  { stringNumber: 6, openMidi: 40 },
  { stringNumber: 3, openMidi: 55 },
  { stringNumber: 5, openMidi: 45 },
  { stringNumber: 2, openMidi: 59 },
  { stringNumber: 4, openMidi: 50 },
];

describe('open-string tuner flow', () => {
  it('orders stored tuning strings from low to high and advances once', () => {
    expect(orderedOpenStrings(standardStrings).map((string) => string.stringNumber)).toEqual([
      6, 5, 4, 3, 2, 1,
    ]);
    expect(nextOpenString(standardStrings, 6)?.stringNumber).toBe(5);
    expect(nextOpenString(standardStrings, 1)).toBeUndefined();
  });

  it('measures cents against the selected target rather than the nearest note', () => {
    const sevenCentsSharp = midiToFrequency(45) * 2 ** (7 / 1200);
    expect(targetRelativeCents(sevenCentsSharp, 45)).toBeCloseTo(7, 6);
    expect(targetRelativeCents(midiToFrequency(40), 45)).toBeCloseTo(-500, 6);
  });
});
