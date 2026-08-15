import type { RoutineBlock } from '../domain';

export type AllocatedRoutineBlock = RoutineBlock & { minutes: number; seconds: number };

export function validatePercentages(blocks: Pick<RoutineBlock, 'percentage'>[]): boolean {
  return blocks.length > 0
    && blocks.every((block) => Number.isFinite(block.percentage) && block.percentage >= 0)
    && Math.abs(blocks.reduce((total, block) => total + block.percentage, 0) - 100) < 0.001;
}

/**
 * Constrained largest-remainder allocation. Whole minutes always add up to the
 * selected session duration and every non-zero block gets a minute whenever
 * the duration is long enough to make that possible.
 */
export function allocateRoutineMinutes(blocks: RoutineBlock[], totalMinutes: number): AllocatedRoutineBlock[] {
  if (!Number.isInteger(totalMinutes) || totalMinutes <= 0) {
    throw new RangeError('Session duration must be a positive whole number of minutes.');
  }
  if (!validatePercentages(blocks)) {
    throw new RangeError('Routine percentages must total 100.');
  }

  const exact = blocks.map((block) => totalMinutes * block.percentage / 100);
  const result = exact.map((minutes) => Math.floor(minutes));

  const positiveBlockCount = blocks.filter((block) => block.percentage > 0).length;
  if (totalMinutes >= positiveBlockCount) {
    blocks.forEach((block, index) => {
      if (block.percentage > 0 && result[index] === 0) result[index] = 1;
    });
  }

  let delta = totalMinutes - result.reduce((sum, value) => sum + value, 0);
  const categoryTiePriority: Record<RoutineBlock['category'], number> = {
    'warm-up': 0,
    riff: 1,
    'ear-training': 2,
    song: 3,
    technique: 4,
  };
  const descendingRemainders = exact
    .map((value, index) => ({ index, remainder: value - Math.floor(value), originalRemainder: value - Math.floor(value) }))
    .sort((a, b) => b.remainder - a.remainder || categoryTiePriority[blocks[a.index].category] - categoryTiePriority[blocks[b.index].category] || a.index - b.index);

  while (delta > 0) {
    const candidate = descendingRemainders.find(({ index }) => blocks[index].percentage > 0);
    if (!candidate) break;
    result[candidate.index] += 1;
    candidate.remainder = -1;
    descendingRemainders.sort((a, b) => b.remainder - a.remainder || categoryTiePriority[blocks[a.index].category] - categoryTiePriority[blocks[b.index].category] || a.index - b.index);
    if (descendingRemainders.every(({ remainder }) => remainder < 0)) {
      descendingRemainders.forEach((entry) => { entry.remainder = entry.originalRemainder; });
    }
    delta -= 1;
  }

  while (delta < 0) {
    const candidate = result
      .map((value, index) => ({ index, value, cost: exact[index] - value }))
      .filter(({ index, value }) => value > (blocks[index].percentage > 0 && totalMinutes >= positiveBlockCount ? 1 : 0))
      .sort((a, b) => a.cost - b.cost || b.value - a.value)[0];
    if (!candidate) break;
    result[candidate.index] -= 1;
    delta += 1;
  }

  return blocks.map((block, index) => ({ ...block, minutes: result[index], seconds: result[index] * 60 }));
}

export function adjustAdjacentPercentages(
  blocks: RoutineBlock[],
  boundaryIndex: number,
  delta: number,
): RoutineBlock[] {
  if (!validatePercentages(blocks)) throw new RangeError('Routine percentages must total 100.');
  if (boundaryIndex < 0 || boundaryIndex >= blocks.length - 1) throw new RangeError('Unknown routine boundary.');
  const left = blocks[boundaryIndex];
  const right = blocks[boundaryIndex + 1];
  const clamped = Math.max(-left.percentage, Math.min(delta, right.percentage));
  return blocks.map((block, index) => {
    if (index === boundaryIndex) return { ...block, percentage: block.percentage + clamped };
    if (index === boundaryIndex + 1) return { ...block, percentage: block.percentage - clamped };
    return { ...block };
  });
}
