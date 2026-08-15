import type { JournalEntry, LibraryItem } from '../../domain';

export interface JournalDashboardMetrics {
  totalMinutes: number;
  distinctDays: number;
  currentStreak: number;
  riffsLearned: number;
  solosLearned: number;
  songsLearned: number;
}

function previousDate(date: string): string {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() - 1);
  return value.toISOString().slice(0, 10);
}

export function localDateKey(value = new Date()): string {
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, '0');
  const day = String(value.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function currentPracticeDayStreak(
  dates: readonly string[],
  today = localDateKey(),
): number {
  const completedDates = new Set(dates.filter((date) => date <= today));
  if (!completedDates.size) return 0;
  const latest = [...completedDates].sort().at(-1)!;
  const yesterday = previousDate(today);
  if (latest !== today && latest !== yesterday) return 0;

  let streak = 0;
  let cursor = latest;
  while (completedDates.has(cursor)) {
    streak += 1;
    cursor = previousDate(cursor);
  }
  return streak;
}

export function buildJournalDashboard(
  entries: readonly JournalEntry[],
  libraryItems: readonly LibraryItem[],
  today = localDateKey(),
): JournalDashboardMetrics {
  const completedEntries = entries.filter((entry) => entry.totalDurationMinutes > 0);
  const dates = [...new Set(completedEntries.map((entry) => entry.date))];
  return {
    totalMinutes: completedEntries.reduce(
      (total, entry) => total + entry.totalDurationMinutes,
      0,
    ),
    distinctDays: dates.length,
    currentStreak: currentPracticeDayStreak(dates, today),
    riffsLearned: libraryItems.filter((item) => (
      (item.type === 'riff' || item.type === 'lick')
      && (item.status === 'can-play' || item.status === 'comfortable')
    )).length,
    solosLearned: libraryItems.filter((item) => (
      item.type === 'solo'
      && (item.status === 'can-play' || item.status === 'comfortable')
    )).length,
    songsLearned: libraryItems.filter((item) => (
      item.type === 'song'
      && (item.songProgress === 'full-song-100' || item.songProgress === 'mastered')
    )).length,
  };
}
