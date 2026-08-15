import type { LibraryItem, LibraryStatus, SongProgress } from './models';

export const SONG_PROGRESS_STEPS = [
  'on-my-list',
  'just-started',
  'learning-sections',
  'play-through-slow',
  'full-song-50',
  'full-song-75',
  'full-song-100',
  'mastered',
] as const satisfies readonly SongProgress[];

export const SONG_PROGRESS_LABELS: Record<SongProgress, string> = {
  'on-my-list': 'On my list',
  'just-started': 'Just started',
  'learning-sections': 'Learning sections',
  'play-through-slow': 'Can play through · slow',
  'full-song-50': 'Full song · 50% speed',
  'full-song-75': 'Full song · 75% speed',
  'full-song-100': 'Full song · 100% speed',
  mastered: 'Mastered',
};

const LEGACY_PROGRESS: Record<LibraryStatus, SongProgress> = {
  'want-to-learn': 'on-my-list',
  started: 'just-started',
  learning: 'learning-sections',
  'can-play-slowly': 'play-through-slow',
  'can-play': 'full-song-100',
  comfortable: 'mastered',
};

/** Maps the older shared riff/song status without overstating progress. */
export function songProgressFromLegacyStatus(status: LibraryStatus): SongProgress {
  return LEGACY_PROGRESS[status];
}

export function libraryStatusForSongProgress(progress: SongProgress): LibraryStatus {
  switch (progress) {
    case 'on-my-list': return 'want-to-learn';
    case 'just-started': return 'started';
    case 'learning-sections': return 'learning';
    case 'play-through-slow':
    case 'full-song-50':
    case 'full-song-75': return 'can-play-slowly';
    case 'full-song-100': return 'can-play';
    case 'mastered': return 'comfortable';
  }
}

export function songProgressFor(item: Pick<LibraryItem, 'status' | 'songProgress'>): SongProgress {
  return item.songProgress ?? songProgressFromLegacyStatus(item.status);
}

export function songProgressIndex(progress: SongProgress): number {
  return SONG_PROGRESS_STEPS.indexOf(progress);
}

export function withSongProgress(item: LibraryItem): LibraryItem {
  if (item.type !== 'song' || item.songProgress) return item;
  return { ...item, songProgress: songProgressFromLegacyStatus(item.status) };
}
