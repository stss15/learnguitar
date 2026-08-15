import { describe, expect, it } from 'vitest';
import type { JournalEntry, LibraryItem } from '../../domain';
import { buildTodaySummary, pickResumeItem, todayGreeting, todayStreakLine } from './todaySummary';

const entry = (date: string, minutes: number, endedHour = 18): JournalEntry => ({
  id: `entry-${date}-${minutes}`,
  date,
  startedAt: `${date}T${String(endedHour).padStart(2, '0')}:00:00.000Z`,
  endedAt: `${date}T${String(endedHour).padStart(2, '0')}:30:00.000Z`,
  totalDurationMinutes: minutes,
  completedBlocks: [],
  exerciseIds: [],
  rounds: [],
  riffIds: [],
  songIds: [],
  source: 'session',
});

const item = (overrides: Partial<LibraryItem>): LibraryItem => ({
  id: 'item',
  title: 'Piece',
  artist: 'Artist',
  type: 'riff',
  difficulty: 'beginner',
  skills: [],
  summary: '',
  arrangementScope: '',
  tutorial: { url: '', label: '' },
  personalNotes: '',
  status: 'learning',
  favourite: false,
  dateAdded: '2026-07-01',
  totalMinutesPractised: 0,
  sections: [],
  sortOrder: 0,
  isSeeded: true,
  ...overrides,
} as LibraryItem);

describe('today summary', () => {
  it('always reports seven days ending today, oldest first', () => {
    const summary = buildTodaySummary([entry('2026-08-01', 20)], [], '2026-08-03');

    expect(summary.week).toHaveLength(7);
    expect(summary.week[0].dateKey).toBe('2026-07-28');
    expect(summary.week[6].dateKey).toBe('2026-08-03');
    expect(summary.week[6].isToday).toBe(true);
    expect(summary.week[4].minutes).toBe(20);
  });

  it('sums minutes per day and across the window', () => {
    const summary = buildTodaySummary(
      [entry('2026-08-03', 12), entry('2026-08-03', 8), entry('2026-08-02', 30)],
      [],
      '2026-08-03',
    );

    expect(summary.week[6].minutes).toBe(20);
    expect(summary.weeklyMinutes).toBe(50);
    expect(summary.practisedToday).toBe(true);
    expect(summary.streak).toBe(2);
  });

  it('excludes days outside the seven-day window from the weekly total', () => {
    const summary = buildTodaySummary(
      [entry('2026-07-20', 90), entry('2026-08-03', 10)],
      [],
      '2026-08-03',
    );

    expect(summary.weeklyMinutes).toBe(10);
  });

  it('ignores zero-length entries when deciding first run and streaks', () => {
    const summary = buildTodaySummary([entry('2026-08-03', 0)], [], '2026-08-03');

    expect(summary.isFirstRun).toBe(true);
    expect(summary.practisedToday).toBe(false);
    expect(summary.streak).toBe(0);
    expect(summary.lastSession).toBeUndefined();
  });

  it('reports the most recently ended session', () => {
    const summary = buildTodaySummary(
      [entry('2026-08-01', 25, 9), entry('2026-08-02', 15, 21), entry('2026-08-02', 5, 7)],
      [],
      '2026-08-03',
    );

    expect(summary.lastSession).toEqual({
      dateKey: '2026-08-02',
      minutes: 15,
      endedAt: '2026-08-02T21:30:00.000Z',
    });
  });
});

describe('resume item', () => {
  it('prefers the most recently practised unfinished piece', () => {
    const resume = pickResumeItem([
      item({ id: 'old', lastPractised: '2026-07-30T10:00:00.000Z' }),
      item({ id: 'recent', lastPractised: '2026-08-02T10:00:00.000Z' }),
    ]);

    expect(resume?.id).toBe('recent');
  });

  it('skips pieces that are already finished', () => {
    const resume = pickResumeItem([
      item({ id: 'done', status: 'comfortable', lastPractised: '2026-08-02T10:00:00.000Z' }),
      item({ id: 'song-done', type: 'song', songProgress: 'mastered', lastPractised: '2026-08-02T11:00:00.000Z' }),
      item({ id: 'open', lastPractised: '2026-07-30T10:00:00.000Z' }),
    ]);

    expect(resume?.id).toBe('open');
  });

  it('falls back to a started piece before anything has been practised', () => {
    const resume = pickResumeItem([
      item({ id: 'wanted', status: 'want-to-learn' }),
      item({ id: 'started', status: 'started' }),
    ]);

    expect(resume?.id).toBe('started');
  });

  it('returns nothing when every piece is finished', () => {
    expect(pickResumeItem([item({ status: 'comfortable' })])).toBeUndefined();
  });
});

describe('today copy', () => {
  it('greets a first run differently from a return visit', () => {
    const first = buildTodaySummary([], [], '2026-08-03');
    const returning = buildTodaySummary([entry('2026-08-02', 20)], [], '2026-08-03');

    expect(todayGreeting(first)).toBe('Let’s pick up the guitar.');
    expect(todayGreeting(returning)).toBe('Welcome back.');
    expect(todayGreeting(buildTodaySummary([entry('2026-08-03', 20)], [], '2026-08-03'))).toBe('Back for more.');
  });

  it('never scolds a broken run', () => {
    const lapsed = buildTodaySummary([entry('2026-07-20', 20)], [], '2026-08-03');

    expect(lapsed.streak).toBe(0);
    expect(todayStreakLine(lapsed)).toBe('A fresh run starts with today’s session.');
  });

  it('counts the run forward once a streak exists', () => {
    const summary = buildTodaySummary(
      [entry('2026-08-01', 10), entry('2026-08-02', 10)],
      [],
      '2026-08-03',
    );

    expect(todayStreakLine(summary)).toBe('2 days in a row. Today keeps it going.');
  });
});
