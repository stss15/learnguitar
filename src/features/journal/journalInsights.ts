import type {
  CompletedRoutineBlock,
  JournalEntry,
  LibraryItem,
  RoutineCategory,
} from '../../domain';

export const journalCategoryLabels: Record<RoutineCategory, string> = {
  'warm-up': 'Warm-up',
  technique: 'Technique',
  'ear-training': 'Ear training',
  riff: 'Riffs & licks',
  song: 'Songs',
};

export function effectiveBlockCategory(block: CompletedRoutineBlock): RoutineCategory {
  if (block.selectedActivity?.kind === 'song') return 'song';
  if (block.selectedActivity?.kind === 'riff' || block.selectedActivity?.kind === 'solo') return 'riff';
  return block.category;
}

export function completedRoundMinutes(entry: JournalEntry): number {
  return entry.rounds.reduce(
    (total, round) => total + (round.completedDurationSeconds ?? round.plannedDurationSeconds),
    0,
  ) / 60;
}

export interface MaterialMinutes {
  id: string;
  title: string;
  artist: string;
  type: LibraryItem['type'];
  minutes: number;
}

export interface WeeklyJournalSummary {
  totalMinutes: number;
  sessionCount: number;
  activeDays: number;
  categoryMinutes: Record<RoutineCategory, number>;
  material: MaterialMinutes[];
  roundCount: number;
  recentPitchPercent?: number;
  recentTimingPercent?: number;
}

function addMaterialTime(
  totals: Map<string, number>,
  ids: string[],
  seconds: number,
) {
  if (!ids.length || seconds <= 0) return;
  const secondsPerItem = seconds / ids.length;
  ids.forEach((id) => totals.set(id, (totals.get(id) ?? 0) + secondsPerItem));
}

/** Derives the weekly panel from completed activity time, never setup time. */
export function buildWeeklyJournalSummary(
  entries: JournalEntry[],
  libraryItems: LibraryItem[],
): WeeklyJournalSummary {
  const categoryMinutes = Object.fromEntries(
    (Object.keys(journalCategoryLabels) as RoutineCategory[]).map((category) => [category, 0]),
  ) as Record<RoutineCategory, number>;
  const materialSeconds = new Map<string, number>();
  const libraryById = new Map(libraryItems.map((item) => [item.id, item]));

  for (const entry of entries) {
    const accountedMaterialIds = new Set<string>();
    let unassignedMusicSeconds = 0;
    for (const block of entry.completedBlocks) {
      const category = effectiveBlockCategory(block);
      categoryMinutes[category] += block.completedSeconds / 60;
      if (category !== 'riff' && category !== 'song') continue;

      const ids = block.activityIds.filter((id) => {
        const item = libraryById.get(id);
        return item && (category === 'song' ? item.type === 'song' : item.type !== 'song');
      });
      const selectedId = block.selectedActivity?.sourceId;
      if (selectedId && libraryById.has(selectedId) && !ids.includes(selectedId)) ids.push(selectedId);
      if (ids.length) {
        addMaterialTime(materialSeconds, ids, block.completedSeconds);
        ids.forEach((id) => accountedMaterialIds.add(id));
      } else {
        unassignedMusicSeconds += block.completedSeconds;
      }
    }

    // Schema-v1 entries can identify the music but lack activity IDs on blocks.
    const legacyIds = [...entry.riffIds, ...entry.songIds]
      .filter((id) => !accountedMaterialIds.has(id) && libraryById.has(id));
    addMaterialTime(materialSeconds, legacyIds, unassignedMusicSeconds);
  }

  const rounds = entries.flatMap((entry) => entry.rounds);
  const scoredRounds = rounds.filter((round) => round.attempts.length > 0);
  const average = (field: 'pitchAccuracyPercent' | 'timingAccuracyPercent') => scoredRounds.length
    ? scoredRounds.reduce((total, round) => total + round[field], 0) / scoredRounds.length
    : undefined;

  return {
    totalMinutes: entries.reduce((total, entry) => total + entry.totalDurationMinutes, 0),
    sessionCount: entries.filter((entry) => entry.source === 'session').length,
    activeDays: new Set(entries.map((entry) => entry.date)).size,
    categoryMinutes,
    material: [...materialSeconds.entries()]
      .map(([id, seconds]) => {
        const item = libraryById.get(id)!;
        return { id, title: item.title, artist: item.artist, type: item.type, minutes: seconds / 60 };
      })
      .sort((a, b) => b.minutes - a.minutes || a.title.localeCompare(b.title)),
    roundCount: rounds.length,
    recentPitchPercent: average('pitchAccuracyPercent'),
    recentTimingPercent: average('timingAccuracyPercent'),
  };
}
