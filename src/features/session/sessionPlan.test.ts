import { describe, expect, it } from 'vitest';
import { librarySeedItems } from '../../data';
import { defaultRoutine } from '../../persistence/defaults';
import { allocateRoutineMinutes } from '../../session/allocation';
import { activityOptionsForBlock, buildDirectedSessionBlocks } from './sessionPlan';

describe('directed session plan', () => {
  it('turns the default five buckets into a four-step teaching sequence without changing the total', () => {
    const allocated = allocateRoutineMinutes(defaultRoutine.blocks, 30);
    const blocks = buildDirectedSessionBlocks(allocated);

    expect(blocks.map((block) => block.role)).toEqual(['warm-up', 'technique', 'music', 'closing']);
    expect(blocks.map((block) => block.title)).toEqual(['Warm-up', 'Scale work', 'Musical focus', 'Recall & finish']);
    expect(blocks.reduce((total, block) => total + block.plannedSeconds, 0)).toBe(30 * 60);
    expect(blocks.every((block) => block.phase === 'choosing' && block.completedSeconds === 0)).toBe(true);
    expect(blocks.find((block) => block.role === 'music')?.plannedSeconds).toBe(
      allocated.filter((block) => block.category === 'riff' || block.category === 'song').reduce((total, block) => total + block.seconds, 0),
    );
  });

  it('keeps the teaching choices compact outside musical focus', () => {
    const blocks = buildDirectedSessionBlocks(allocateRoutineMinutes(defaultRoutine.blocks, 20));
    for (const block of blocks.filter((item) => item.role !== 'music')) {
      const options = activityOptionsForBlock(block, librarySeedItems, 75);
      expect(options.length).toBeGreaterThan(0);
      expect(options.length).toBeLessThanOrEqual(3);
      expect(options.every((option) => option.title && option.setupInstruction && option.activeInstruction)).toBe(true);
    }
  });

  it('offers every riff, solo and full song with the right activity kind', () => {
    const musicBlock = buildDirectedSessionBlocks(allocateRoutineMinutes(defaultRoutine.blocks, 15))
      .find((block) => block.role === 'music');
    expect(musicBlock).toBeDefined();
    const options = activityOptionsForBlock(musicBlock!, librarySeedItems);
    expect(options).toHaveLength(librarySeedItems.length);
    expect(options.map((option) => option.sourceId)).toEqual(librarySeedItems.map((item) => item.id));
    expect(options.filter((option) => option.kind === 'riff')).toHaveLength(20);
    expect(options.filter((option) => option.kind === 'solo')).toHaveLength(20);
    expect(options.filter((option) => option.kind === 'song')).toHaveLength(26);
    expect(options.filter((option) => option.kind === 'song').every((option) => option.songProgress === 'on-my-list')).toBe(true);
    expect(options.filter((option) => option.kind !== 'song').every((option) => option.songProgress === undefined)).toBe(true);
    expect(options.every((option) => option.tutorialUrl?.startsWith('https://www.youtube.com/watch?v='))).toBe(true);
  });

  it('includes user-added songs and honours the stored user order', () => {
    const musicBlock = buildDirectedSessionBlocks(allocateRoutineMinutes(defaultRoutine.blocks, 15))
      .find((block) => block.role === 'music')!;
    const customSong = {
      ...structuredClone(librarySeedItems.find((item) => item.type === 'song')!),
      id: 'song-my-own-choice',
      title: 'My own choice',
      sortOrder: 999,
      favourite: true,
      isSeeded: false,
      songProgress: 'full-song-75' as const,
    };

    const options = activityOptionsForBlock(musicBlock, [...librarySeedItems, customSong]);

    expect(options[0]).toMatchObject({ sourceId: customSong.id, songProgress: 'full-song-75' });
    expect(options).toHaveLength(librarySeedItems.length + 1);
  });

  it('opens the library when the complete music list is empty', () => {
    const musicBlock = buildDirectedSessionBlocks(allocateRoutineMinutes(defaultRoutine.blocks, 15))
      .find((block) => block.role === 'music')!;

    expect(activityOptionsForBlock(musicBlock, [])).toEqual([
      expect.objectContaining({ kind: 'song', title: 'Add something to learn', route: '/library' }),
    ]);
  });

  it('hands guided exercise pages a complete preset instead of asking for the same choices again', () => {
    const technique = buildDirectedSessionBlocks(allocateRoutineMinutes(defaultRoutine.blocks, 15))
      .find((block) => block.role === 'technique');
    const options = activityOptionsForBlock(technique!, librarySeedItems, 75);
    expect(options.every((option) => option.exercisePreset)).toBe(true);
    expect(options.find((option) => option.kind === 'practice-scale')?.exercisePreset).toMatchObject({
      type: 'minor-pentatonic',
      keyPitchClass: 9,
      patternIndex: 0,
      bpm: 75,
      notesPerBeat: 1,
    });
    expect(options.find((option) => option.title.includes('CAGED'))?.exercisePreset).toMatchObject({ type: 'caged', cagedIndex: 3 });
  });
});
