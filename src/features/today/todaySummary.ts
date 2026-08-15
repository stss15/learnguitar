import type { JournalEntry, LibraryItem } from '../../domain';
import { currentPracticeDayStreak, localDateKey } from '../journal/journalDashboard';

/** One column of the seven-day activity strip on Today. */
export interface PracticeDay {
  dateKey: string;
  minutes: number;
  isToday: boolean;
}

export interface LastSession {
  dateKey: string;
  minutes: number;
  endedAt: string;
}

export interface TodaySummary {
  streak: number;
  /** Minutes across the seven-day window ending today. */
  weeklyMinutes: number;
  /** Oldest day first, always seven entries, so the strip never reflows. */
  week: PracticeDay[];
  practisedToday: boolean;
  lastSession?: LastSession;
  /** The piece worth returning to before anything new is started. */
  resumeItem?: LibraryItem;
  /** No completed session has ever been recorded in this browser. */
  isFirstRun: boolean;
}

function shiftDateKey(dateKey: string, days: number): string {
  const value = new Date(`${dateKey}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

/**
 * A piece counts as finished once it is comfortable, or — for songs, which
 * track a separate arrangement scale — once the full arrangement is held.
 */
function isFinished(item: LibraryItem): boolean {
  if (item.type === 'song') {
    return item.songProgress === 'full-song-100' || item.songProgress === 'mastered';
  }
  return item.status === 'comfortable';
}

/**
 * The most recently touched piece that still has work left in it. Falling back
 * to any unfinished piece keeps the prompt useful before the first session,
 * when nothing carries a `lastPractised` stamp yet.
 */
export function pickResumeItem(items: readonly LibraryItem[]): LibraryItem | undefined {
  const unfinished = items.filter((item) => !isFinished(item));
  const practised = unfinished
    .filter((item) => item.lastPractised)
    .sort((left, right) => (right.lastPractised! < left.lastPractised! ? -1 : 1));
  if (practised.length) return practised[0];
  return unfinished.find((item) => item.status !== 'want-to-learn')
    ?? unfinished[0];
}

export function buildTodaySummary(
  entries: readonly JournalEntry[],
  libraryItems: readonly LibraryItem[],
  today = localDateKey(),
): TodaySummary {
  const completed = entries.filter((entry) => entry.totalDurationMinutes > 0);

  const minutesByDate = new Map<string, number>();
  for (const entry of completed) {
    minutesByDate.set(entry.date, (minutesByDate.get(entry.date) ?? 0) + entry.totalDurationMinutes);
  }

  const week: PracticeDay[] = Array.from({ length: 7 }, (_, index) => {
    const dateKey = shiftDateKey(today, index - 6);
    return {
      dateKey,
      minutes: minutesByDate.get(dateKey) ?? 0,
      isToday: dateKey === today,
    };
  });

  const latest = completed.reduce<JournalEntry | undefined>(
    (newest, entry) => (!newest || entry.endedAt > newest.endedAt ? entry : newest),
    undefined,
  );

  return {
    streak: currentPracticeDayStreak([...minutesByDate.keys()], today),
    weeklyMinutes: week.reduce((total, day) => total + day.minutes, 0),
    week,
    practisedToday: (minutesByDate.get(today) ?? 0) > 0,
    lastSession: latest && {
      dateKey: latest.date,
      minutes: latest.totalDurationMinutes,
      endedAt: latest.endedAt,
    },
    resumeItem: pickResumeItem(libraryItems),
    isFirstRun: completed.length === 0,
  };
}

/** Greeting copy that reflects where the player actually is in their week. */
export function todayGreeting(summary: TodaySummary): string {
  if (summary.isFirstRun) return 'Let’s pick up the guitar.';
  if (summary.practisedToday) return 'Back for more.';
  if (summary.streak > 0) return 'Welcome back.';
  return 'Good to see you again.';
}

/** The one supporting line under the greeting. Never scolds a missed day. */
export function todayStreakLine(summary: TodaySummary): string {
  if (summary.isFirstRun) return 'Your first session sets the rhythm — 15 minutes is plenty.';
  if (summary.practisedToday && summary.streak > 1) return `Day ${summary.streak} of your run, already played.`;
  if (summary.practisedToday) return 'Played today. Anything more is a bonus.';
  if (summary.streak > 1) return `${summary.streak} days in a row. Today keeps it going.`;
  if (summary.streak === 1) return 'One day down. Today makes it a run.';
  return 'A fresh run starts with today’s session.';
}
