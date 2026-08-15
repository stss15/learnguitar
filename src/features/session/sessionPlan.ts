import {
  libraryStatusForSongProgress,
  songProgressFor,
  type CompletedRoutineBlock,
  type LibraryItem,
  type RoutineCategory,
  type SessionActivitySelection,
  type SessionBlockRole,
} from '../../domain';
import type { AllocatedRoutineBlock } from '../../session/allocation';

export const DIRECTED_ROLE_COPY: Record<SessionBlockRole, { title: string }> = {
  'warm-up': {
    title: 'Warm-up',
  },
  technique: {
    title: 'Scale work',
  },
  music: {
    title: 'Musical focus',
  },
  closing: {
    title: 'Recall & finish',
  },
};

const sumSeconds = (blocks: AllocatedRoutineBlock[]) => blocks.reduce((total, block) => total + block.seconds, 0);

function makeBlock(
  blockId: string,
  category: RoutineCategory,
  role: SessionBlockRole,
  plannedSeconds: number,
): CompletedRoutineBlock {
  return {
    blockId,
    category,
    role,
    title: DIRECTED_ROLE_COPY[role].title,
    plannedSeconds,
    completedSeconds: 0,
    activityIds: [],
    phase: 'choosing',
  };
}

/**
 * Turns the five percentage buckets into a four-part teaching sequence. Riff
 * and song time becomes one musical-focus choice, while the original ear-time
 * closes the session. The allocated total is preserved exactly.
 */
export function buildDirectedSessionBlocks(allocation: AllocatedRoutineBlock[]): CompletedRoutineBlock[] {
  const warm = allocation.filter((block) => block.category === 'warm-up');
  const technique = allocation.filter((block) => block.category === 'technique');
  const music = allocation.filter((block) => block.category === 'riff' || block.category === 'song');
  const ear = allocation.filter((block) => block.category === 'ear-training');

  if (warm.length && technique.length && music.length && ear.length) {
    return [
      makeBlock(`directed-${warm.map((block) => block.id).join('-')}`, 'warm-up', 'warm-up', sumSeconds(warm)),
      makeBlock(`directed-${technique.map((block) => block.id).join('-')}`, 'technique', 'technique', sumSeconds(technique)),
      makeBlock(`directed-${music.map((block) => block.id).join('-')}`, 'riff', 'music', sumSeconds(music)),
      makeBlock(`directed-${ear.map((block) => block.id).join('-')}`, 'ear-training', 'closing', sumSeconds(ear)),
    ];
  }

  return allocation.map((block, index) => {
    const role: SessionBlockRole = block.category === 'warm-up'
      ? 'warm-up'
      : block.category === 'technique'
        ? 'technique'
        : block.category === 'ear-training' && index === allocation.length - 1
          ? 'closing'
          : block.category === 'riff' || block.category === 'song'
            ? 'music'
            : 'warm-up';
    return {
      ...makeBlock(block.id, block.category, role, block.seconds),
      title: role === 'music' || role === 'closing' ? DIRECTED_ROLE_COPY[role].title : block.title,
    };
  });
}

function libraryActivity(item: LibraryItem): SessionActivitySelection {
  const kind = item.type === 'song' ? 'song' : item.type === 'solo' ? 'solo' : 'riff';
  const tutorialName = item.tutorial.creator ? `${item.tutorial.creator}’s tutorial` : 'the linked tutorial';
  const sectionName = item.type === 'song' ? 'song section' : item.type === 'solo' ? 'phrase' : 'riff section';
  return {
    id: `library-${item.id}`,
    kind,
    sourceId: item.id,
    title: item.title,
    description: `${item.artist} · ${item.arrangementScope}`,
    setupInstruction: `Choose one manageable ${sectionName} from ${tutorialName}.`,
    activeInstruction: `Keep returning to the same small section of ${item.title}. Slow, clean repetitions count more than a rushed play-through.`,
    route: '/library',
    tutorialUrl: item.tutorial.url,
    songProgress: item.type === 'song' ? songProgressFor(item) : undefined,
  };
}

function musicalFocusOptions(items: LibraryItem[]): SessionActivitySelection[] {
  const statusRank: Record<LibraryItem['status'], number> = {
    started: 0,
    learning: 0,
    'can-play-slowly': 0,
    'want-to-learn': 1,
    'can-play': 2,
    comfortable: 3,
  };
  return [...items]
    .sort((a, b) => Number(b.favourite) - Number(a.favourite)
      || statusRank[a.type === 'song' ? libraryStatusForSongProgress(songProgressFor(a)) : a.status]
        - statusRank[b.type === 'song' ? libraryStatusForSongProgress(songProgressFor(b)) : b.status]
      || a.sortOrder - b.sortOrder)
    .map(libraryActivity);
}

export function activityOptionsForBlock(
  block: CompletedRoutineBlock,
  libraryItems: LibraryItem[] = [],
  recentBpm = 70,
): SessionActivitySelection[] {
  switch (block.role) {
    case 'warm-up':
      return [
        {
          id: 'warm-spider-1234',
          kind: 'spider',
          title: '1–2–3–4 spider reset',
          description: 'A simple chromatic walk across all six strings.',
          setupInstruction: 'Use one finger per fret. Start on fret 5 and keep both hands relaxed.',
          activeInstruction: 'Play 1–2–3–4 on each string, then come back down. Favour quiet, even notes over speed.',
        },
        {
          id: 'warm-ear-find',
          kind: 'ear-find',
          title: 'One-note ear wake-up',
          description: 'Hear a note, then find it on the neck.',
          setupInstruction: 'Use headphones and leave the fret range on frets 0–5.',
          activeInstruction: 'Complete a few find-the-note prompts. Stop when this block ends; there is no streak to protect.',
          route: '/ear-training',
        },
        {
          id: 'warm-rhythm-eighths',
          kind: 'rhythm',
          title: 'Steady eighth-note strums',
          description: 'Settle into the beat without judging chord identity.',
          setupInstruction: 'Choose one comfortable chord and 70 BPM. Only the strum onset is assessed.',
          activeInstruction: 'Keep the chord easy and listen for even strum spacing. The app is judging timing, not the chord.',
          route: '/practice/rhythm',
        },
      ];
    case 'technique':
      return [
        {
          id: 'technique-learn-a-minor-pentatonic',
          kind: 'learn-scale',
          title: 'Learn A minor pentatonic · position 1',
          description: 'Follow the shape one clear note at a time.',
          setupInstruction: 'Choose A minor pentatonic, position 1, ascending and descending.',
          activeInstruction: 'Follow each highlighted fret without rushing.',
          route: '/learn',
          exercisePreset: { type: 'minor-pentatonic', keyPitchClass: 9, direction: 'ascending-descending', patternIndex: 0, inversion: 'root', voicingIndex: 0, cagedIndex: 0 },
        },
        {
          id: 'technique-practice-a-minor-pentatonic',
          kind: 'practice-scale',
          title: `A minor pentatonic · ${recentBpm} BPM`,
          description: 'Put the familiar position against a counted-in beat.',
          setupInstruction: `Keep position 1, one note per beat and ${recentBpm} BPM.`,
          activeInstruction: 'Stay with the pulse and keep moving.',
          route: '/practice',
          exercisePreset: { type: 'minor-pentatonic', keyPitchClass: 9, direction: 'ascending-descending', patternIndex: 0, inversion: 'root', voicingIndex: 0, cagedIndex: 0, bpm: recentBpm, notesPerBeat: 1 },
        },
        {
          id: 'technique-learn-caged-e',
          kind: 'learn-scale',
          title: 'Trace E-shape CAGED chord tones',
          description: 'See the root, thirds and fifths as a connected neck shape.',
          setupInstruction: 'Choose CAGED, E form and leave interval labels visible.',
          activeInstruction: 'Play each highlighted chord tone as a single note. This is not chord-voicing assessment.',
          route: '/learn',
          exercisePreset: { type: 'caged', keyPitchClass: 9, direction: 'ascending-descending', patternIndex: 0, inversion: 'root', voicingIndex: 0, cagedIndex: 3 },
        },
      ];
    case 'music': {
      const options = musicalFocusOptions(libraryItems);
      return options.length ? options : [{
        id: 'music-open-library',
        kind: 'song',
        title: 'Add something to learn',
        description: 'Your music library is empty. Add a riff, solo or complete song first.',
        setupInstruction: 'Open Music, choose a type, then add the piece you want to learn.',
        activeInstruction: 'Work on one manageable section. The microphone and scoring stay off.',
        route: '/library',
      }];
    }
    case 'closing':
      return [
        {
          id: 'close-call-repeat-three',
          kind: 'ear-call-repeat',
          title: 'Call and repeat · three notes',
          description: 'Hear a tiny A minor pentatonic phrase, then play it back.',
          setupInstruction: 'Use headphones. The call uses A, C and D from A minor pentatonic; no score is attached.',
          activeInstruction: 'Play the call, let it finish, then find the same three notes. Replay only when you need it.',
        },
        {
          id: 'close-find-a',
          kind: 'ear-find',
          title: 'Find three A notes',
          description: 'Reconnect the root with three different places on the neck.',
          setupInstruction: 'Start anywhere below fret 12. Find a different A each time.',
          activeInstruction: 'Play an A, let it decay, then find another A on a different string. Aim for three locations.',
        },
        {
          id: 'close-recall-shape',
          kind: 'ear-call-repeat',
          title: 'Replay today’s shape from memory',
          description: 'One quiet pass without the diagram.',
          setupInstruction: 'Hide the note labels and put the metronome away.',
          activeInstruction: 'Play the shape once slowly from memory. If you get lost, notice the spot and finish there.',
        },
      ];
    default:
      return [];
  }
}

export function recommendedActivityTitle(block: CompletedRoutineBlock, libraryItems: LibraryItem[] = []): string {
  return activityOptionsForBlock(block, libraryItems)[0]?.title ?? 'Choose when you arrive';
}
