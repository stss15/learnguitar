import { describe, expect, it } from 'vitest';
import {
  libraryStatusForSongProgress,
  SONG_PROGRESS_STEPS,
  songProgressFromLegacyStatus,
} from './songProgress';

describe('self-reported song progress', () => {
  it('keeps full-song speed milestones ordered between a slow play-through and mastery', () => {
    expect(SONG_PROGRESS_STEPS).toEqual([
      'on-my-list',
      'just-started',
      'learning-sections',
      'play-through-slow',
      'full-song-50',
      'full-song-75',
      'full-song-100',
      'mastered',
    ]);
  });

  it('maps legacy progress conservatively and keeps a compatible shared status', () => {
    expect(songProgressFromLegacyStatus('learning')).toBe('learning-sections');
    expect(songProgressFromLegacyStatus('can-play-slowly')).toBe('play-through-slow');
    expect(libraryStatusForSongProgress('full-song-75')).toBe('can-play-slowly');
    expect(libraryStatusForSongProgress('mastered')).toBe('comfortable');
  });
});
