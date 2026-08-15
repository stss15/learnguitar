import { describe, expect, it } from 'vitest';
import type { JournalEntry, LibraryItem } from '../../domain';
import { buildJournalDashboard, currentPracticeDayStreak } from './journalDashboard';

const entry = (date: string, minutes: number): JournalEntry => ({
  id: `entry-${date}-${minutes}`,
  date,
  startedAt: `${date}T18:00:00.000Z`,
  endedAt: `${date}T18:10:00.000Z`,
  totalDurationMinutes: minutes,
  completedBlocks: [],
  exerciseIds: [],
  rounds: [],
  riffIds: [],
  songIds: [],
  source: 'session',
});

describe('journal dashboard', () => {
  it('counts consecutive completed practice dates ending today or yesterday', () => {
    expect(currentPracticeDayStreak(
      ['2026-07-29', '2026-07-30', '2026-07-31'],
      '2026-08-01',
    )).toBe(3);
    expect(currentPracticeDayStreak(['2026-07-29'], '2026-08-01')).toBe(0);
  });

  it('builds the six factual headline metrics', () => {
    const riff = { type: 'riff', status: 'can-play' } as LibraryItem;
    const solo = { type: 'solo', status: 'comfortable' } as LibraryItem;
    const song = { type: 'song', songProgress: 'full-song-100' } as LibraryItem;
    const dashboard = buildJournalDashboard(
      [entry('2026-07-31', 15), entry('2026-08-01', 20), entry('2026-08-01', 5)],
      [riff, solo, song],
      '2026-08-01',
    );

    expect(dashboard).toEqual({
      totalMinutes: 40,
      distinctDays: 2,
      currentStreak: 2,
      riffsLearned: 1,
      solosLearned: 1,
      songsLearned: 1,
    });
  });
});
