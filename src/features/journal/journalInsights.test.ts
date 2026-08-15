import { describe, expect, it } from 'vitest';
import type { JournalEntry, LibraryItem, PracticeRound } from '../../domain';
import { buildWeeklyJournalSummary, completedRoundMinutes, effectiveBlockCategory } from './journalInsights';

function libraryItem(id: string, type: LibraryItem['type']): LibraryItem {
  return {
    id,
    title: id === 'song-one' ? 'Song One' : 'Riff One',
    artist: 'Test Artist',
    type,
    difficulty: 'beginner',
    skills: [],
    summary: '',
    arrangementScope: 'Test arrangement',
    tutorial: { provider: 'YouTube', creator: 'Teacher', url: 'https://example.com', videoId: '', verifiedAt: '2026-08-01', verificationMethod: 'manual' },
    personalNotes: '',
    status: 'started',
    favourite: false,
    dateAdded: '2026-08-01',
    totalMinutesPractised: 0,
    sections: [],
    sortOrder: 0,
    isSeeded: false,
  };
}

function entry(overrides: Partial<JournalEntry> = {}): JournalEntry {
  return {
    id: 'entry-1',
    date: '2026-08-01',
    startedAt: '2026-08-01T10:00:00.000Z',
    endedAt: '2026-08-01T10:30:00.000Z',
    totalDurationMinutes: 30,
    completedBlocks: [],
    exerciseIds: [],
    rounds: [],
    riffIds: [],
    songIds: [],
    source: 'session',
    ...overrides,
  };
}

describe('journal insights', () => {
  it('uses the selected music kind and completed seconds, not the whole session duration', () => {
    const musicBlock = {
      blockId: 'music',
      category: 'riff' as const,
      plannedSeconds: 900,
      completedSeconds: 300,
      activityIds: ['song-one'],
      selectedActivity: {
        id: 'library-song-one',
        sourceId: 'song-one',
        kind: 'song' as const,
        title: 'Song One',
        description: '',
        setupInstruction: '',
        activeInstruction: '',
      },
    };
    expect(effectiveBlockCategory(musicBlock)).toBe('song');

    const summary = buildWeeklyJournalSummary([
      entry({ completedBlocks: [musicBlock], songIds: ['song-one'] }),
    ], [libraryItem('song-one', 'song')]);

    expect(summary.totalMinutes).toBe(30);
    expect(summary.categoryMinutes.song).toBe(5);
    expect(summary.categoryMinutes.riff).toBe(0);
    expect(summary.material).toMatchObject([{ id: 'song-one', minutes: 5 }]);
  });

  it('counts completed sessions separately and splits shared activity time fairly', () => {
    const block = {
      blockId: 'music',
      category: 'riff' as const,
      plannedSeconds: 600,
      completedSeconds: 600,
      activityIds: ['riff-one', 'riff-two'],
    };
    const items = [libraryItem('riff-one', 'riff'), { ...libraryItem('riff-two', 'lick'), title: 'Riff Two' }];
    const summary = buildWeeklyJournalSummary([
      entry({ completedBlocks: [block], riffIds: ['riff-one', 'riff-two'] }),
      entry({ id: 'manual', source: 'manual', date: '2026-08-02', totalDurationMinutes: 4 }),
    ], items);

    expect(summary.sessionCount).toBe(1);
    expect(summary.activeDays).toBe(2);
    expect(summary.material.map((item) => item.minutes)).toEqual([5, 5]);
  });

  it('keeps solo material distinct while using the backwards-compatible riff time bucket', () => {
    const soloBlock = {
      blockId: 'solo-focus',
      category: 'riff' as const,
      plannedSeconds: 240,
      completedSeconds: 180,
      activityIds: ['solo-one'],
      selectedActivity: {
        id: 'library-solo-one',
        sourceId: 'solo-one',
        kind: 'solo' as const,
        title: 'Solo One',
        description: '',
        setupInstruction: '',
        activeInstruction: '',
      },
    };

    expect(effectiveBlockCategory(soloBlock)).toBe('riff');
    const summary = buildWeeklyJournalSummary(
      [entry({ completedBlocks: [soloBlock], riffIds: ['solo-one'] })],
      [{ ...libraryItem('solo-one', 'solo'), title: 'Solo One' }],
    );

    expect(summary.categoryMinutes.riff).toBe(3);
    expect(summary.material).toMatchObject([{ id: 'solo-one', type: 'solo', minutes: 3 }]);
  });

  it('prefers actual completed round time and falls back for older rounds', () => {
    const rounds = [
      { plannedDurationSeconds: 60, completedDurationSeconds: 42 },
      { plannedDurationSeconds: 60 },
    ] as PracticeRound[];
    expect(completedRoundMinutes(entry({ rounds }))).toBe(1.7);
  });
});
