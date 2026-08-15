import { describe, expect, it } from 'vitest';
import type { RoutineBlock } from '../domain';
import { adjustAdjacentPercentages, allocateRoutineMinutes, validatePercentages } from './allocation';

const blocks: RoutineBlock[] = [
  { id: 'warm', title: 'Warm-up', category: 'warm-up', percentage: 15 },
  { id: 'tech', title: 'Technique', category: 'technique', percentage: 30 },
  { id: 'ear', title: 'Ear training', category: 'ear-training', percentage: 15 },
  { id: 'riff', title: 'Riff or lick', category: 'riff', percentage: 15 },
  { id: 'song', title: 'Song practice', category: 'song', percentage: 25 },
];

describe('routine allocation', () => {
  it.each([15, 20, 30, 45, 60])('allocates exactly %i minutes', (duration) => {
    const allocated = allocateRoutineMinutes(blocks, duration);
    expect(allocated.reduce((sum, block) => sum + block.minutes, 0)).toBe(duration);
    expect(allocated.every((block) => block.minutes >= 1)).toBe(true);
  });

  it('uses the expected default 30-minute split', () => {
    expect(allocateRoutineMinutes(blocks, 30).map((block) => block.minutes)).toEqual([5, 9, 4, 5, 7]);
  });

  it('moves only the adjacent boundary and preserves 100%', () => {
    const changed = adjustAdjacentPercentages(blocks, 1, 5);
    expect(changed.map((block) => block.percentage)).toEqual([15, 35, 10, 15, 25]);
    expect(validatePercentages(changed)).toBe(true);
  });

  it('keeps minute and second totals exact for short and long sessions', () => {
    for (let duration = 1; duration <= 180; duration += 1) {
      const allocated = allocateRoutineMinutes(blocks, duration);
      expect(allocated.reduce((sum, block) => sum + block.minutes, 0)).toBe(duration);
      expect(allocated.reduce((sum, block) => sum + block.seconds, 0)).toBe(duration * 60);
      expect(allocated.every((block) => block.seconds === block.minutes * 60)).toBe(true);
      expect(allocated.every((block) => Number.isInteger(block.minutes) && block.minutes >= 0)).toBe(true);
    }
  });

  it('leaves zero-percent blocks at zero minutes', () => {
    const sparse: RoutineBlock[] = [
      { id: 'warm', title: 'Warm-up', category: 'warm-up', percentage: 50 },
      { id: 'tech', title: 'Technique', category: 'technique', percentage: 0 },
      { id: 'song', title: 'Song', category: 'song', percentage: 50 },
    ];
    expect(allocateRoutineMinutes(sparse, 15).map((block) => block.minutes)).toEqual([8, 0, 7]);
  });

  it('gives every non-zero block one minute when the session is long enough', () => {
    const sparse: RoutineBlock[] = [
      { id: 'tech', title: 'Technique', category: 'technique', percentage: 98 },
      { id: 'warm', title: 'Warm-up', category: 'warm-up', percentage: 1 },
      { id: 'riff', title: 'Riff', category: 'riff', percentage: 1 },
      { id: 'song', title: 'Unused', category: 'song', percentage: 0 },
    ];
    const allocated = allocateRoutineMinutes(sparse, 3);
    expect(allocated.map((block) => block.minutes)).toEqual([1, 1, 1, 0]);
  });

  it('allows some blocks to receive zero when there are fewer minutes than activities', () => {
    const allocated = allocateRoutineMinutes(blocks, 3);
    expect(allocated.reduce((sum, block) => sum + block.minutes, 0)).toBe(3);
    expect(allocated.filter((block) => block.minutes === 1)).toHaveLength(3);
    expect(allocated.filter((block) => block.minutes === 0)).toHaveLength(2);
  });

  it('validates percentages without accepting empty, negative, or non-finite values', () => {
    expect(validatePercentages([])).toBe(false);
    expect(validatePercentages([{ percentage: 100 }])).toBe(true);
    expect(validatePercentages([{ percentage: 33.333 }, { percentage: 66.667 }])).toBe(true);
    expect(validatePercentages([{ percentage: 99.9995 }])).toBe(true);
    expect(validatePercentages([{ percentage: 99.998 }])).toBe(false);
    expect(validatePercentages([{ percentage: -1 }, { percentage: 101 }])).toBe(false);
    expect(validatePercentages([{ percentage: Number.NaN }, { percentage: 100 }])).toBe(false);
    expect(validatePercentages([{ percentage: Number.POSITIVE_INFINITY }])).toBe(false);
  });

  it.each([0, -1, 1.5])('rejects invalid session duration %s', (duration) => {
    expect(() => allocateRoutineMinutes(blocks, duration)).toThrow(RangeError);
  });

  it('rejects an invalid percentage total before allocating', () => {
    expect(() => allocateRoutineMinutes([{ ...blocks[0], percentage: 99 }], 15)).toThrow(
      'Routine percentages must total 100.',
    );
  });

  it('clamps an adjacent adjustment at zero and does not mutate the source routine', () => {
    const original = structuredClone(blocks);
    const allToLeft = adjustAdjacentPercentages(blocks, 1, 100);
    const allToRight = adjustAdjacentPercentages(blocks, 1, -100);

    expect(allToLeft.map((block) => block.percentage)).toEqual([15, 45, 0, 15, 25]);
    expect(allToRight.map((block) => block.percentage)).toEqual([15, 0, 45, 15, 25]);
    expect(blocks).toEqual(original);
    expect(allToLeft.every((block, index) => block !== blocks[index])).toBe(true);
  });

  it.each([-1, blocks.length - 1])('rejects unknown boundary index %s', (boundaryIndex) => {
    expect(() => adjustAdjacentPercentages(blocks, boundaryIndex, 5)).toThrow('Unknown routine boundary.');
  });

  it('rejects boundary adjustment when the incoming routine is already invalid', () => {
    expect(() => adjustAdjacentPercentages([{ ...blocks[0], percentage: 90 }], 0, 5)).toThrow(
      'Routine percentages must total 100.',
    );
  });
});
