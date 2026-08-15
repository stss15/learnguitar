import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { LibraryItem, PracticeRound, PracticeRoundCheckpoint } from '../domain';
import { librarySeedItems } from '../data';
import { STANDARD_TUNING } from '../music';
import { buildExercise, defaultExerciseSelection } from '../features/exercises/catalog';
import {
  AUDIO_SETTINGS_SCHEMA_KEY,
  AUDIO_SETTINGS_SCHEMA_VERSION,
  clearAllData,
  deleteLibraryItem,
  FretlineDatabase,
  getSettings,
  initializeDatabase,
  LEGACY_PITCH_TOLERANCE_CENTS,
  LIBRARY_PROGRESS_SCHEMA_KEY,
  LIBRARY_PROGRESS_SCHEMA_VERSION,
  PRACTICE_CHECKPOINT_ID,
  PRACTICE_CHECKPOINT_SCHEMA_VERSION,
  resetSampleData,
  restoreLibraryItem,
  savePracticeCheckpoint,
  savePracticeRoundAndClearCheckpoint,
  saveSettings,
  SCHEMA_VERSION,
} from './database';
import { defaultInstrumentProfile, defaultRoutine, defaultSettings } from './defaults';
import { DEFAULT_PITCH_TOLERANCE_CENTS } from '../scoring/pitchTolerance';

let database: FretlineDatabase;

function customItem(): LibraryItem {
  const seed = structuredClone(librarySeedItems[0]);
  return {
    ...seed,
    id: 'custom-item',
    title: 'A personal practice idea',
    isSeeded: false,
    sortOrder: librarySeedItems.length,
    sections: seed.sections.map((section) => ({ ...section, id: `custom-${section.id}` })),
  };
}

beforeEach(async () => {
  database = new FretlineDatabase(`fretline-database-test-${crypto.randomUUID()}`);
  await initializeDatabase(database);
});

afterEach(async () => {
  await database.delete();
});

describe('database initialization and settings', () => {
  it('creates the complete default dataset once', async () => {
    expect(await database.metadata.get('schemaVersion')).toEqual({ key: 'schemaVersion', value: SCHEMA_VERSION });
    expect(await database.metadata.get(AUDIO_SETTINGS_SCHEMA_KEY)).toEqual({
      key: AUDIO_SETTINGS_SCHEMA_KEY,
      value: AUDIO_SETTINGS_SCHEMA_VERSION,
    });
    expect(await database.metadata.get(LIBRARY_PROGRESS_SCHEMA_KEY)).toEqual({
      key: LIBRARY_PROGRESS_SCHEMA_KEY,
      value: LIBRARY_PROGRESS_SCHEMA_VERSION,
    });
    expect(await database.instrumentProfiles.toArray()).toEqual([defaultInstrumentProfile]);
    expect(await database.tunings.toArray()).toEqual([STANDARD_TUNING]);
    expect(await database.routines.toArray()).toEqual([defaultRoutine]);
    expect(await database.libraryItems.orderBy('sortOrder').toArray()).toEqual(librarySeedItems);
    expect(await getSettings(database)).toEqual(defaultSettings);
  });

  it('is idempotent and does not overwrite user edits or custom items', async () => {
    const edited = { ...librarySeedItems[0], favourite: true, personalNotes: 'Practise slowly.' };
    await database.libraryItems.put(edited);
    await database.libraryItems.put(customItem());
    await initializeDatabase(database);

    expect(await database.libraryItems.get(edited.id)).toEqual(edited);
    expect(await database.libraryItems.get('custom-item')).toEqual(customItem());
    expect(await database.libraryItems.count()).toBe(librarySeedItems.length + 1);
  });

  it('restores every missing solo seed without overwriting edits', async () => {
    const soloIds = librarySeedItems.filter((item) => item.type === 'solo').map((item) => item.id);
    await database.libraryItems.bulkDelete(soloIds);
    const edited = { ...librarySeedItems[0], personalNotes: 'Keep this user note.' };
    await database.libraryItems.put(edited);

    await initializeDatabase(database);

    expect(await database.libraryItems.bulkGet(soloIds)).toHaveLength(20);
    expect((await database.libraryItems.bulkGet(soloIds)).every(Boolean)).toBe(true);
    expect(await database.libraryItems.get(edited.id)).toEqual(edited);
    expect(await database.libraryItems.count()).toBe(66);
  });

  it('returns a detached settings object and persists settings updates', async () => {
    const firstRead = await getSettings(database);
    firstRead.recentBpmByExercise.exercise = 999;
    expect((await getSettings(database)).recentBpmByExercise.exercise).toBeUndefined();

    const changed = { ...structuredClone(defaultSettings), appearance: 'dark' as const, a4FrequencyHz: 442 };
    await saveSettings(changed, database);
    changed.recentBpmByExercise.exercise = 80;
    expect(await getSettings(database)).toEqual({
      ...defaultSettings,
      appearance: 'dark',
      a4FrequencyHz: 442,
      recentBpmByExercise: {},
    });
  });

  it('backfills output volume for settings saved by an older release', async () => {
    const legacySettings = structuredClone(defaultSettings) as unknown as Record<string, unknown>;
    Reflect.deleteProperty(legacySettings, 'outputVolume');
    await database.settings.put({
      key: 'settings',
      value: legacySettings as unknown as typeof defaultSettings,
    });

    expect((await getSettings(database)).outputVolume).toBe(defaultSettings.outputVolume);
  });

  it('migrates the exact legacy confidence default once', async () => {
    await database.metadata.delete(AUDIO_SETTINGS_SCHEMA_KEY);
    await database.settings.put({
      key: 'settings',
      value: { ...structuredClone(defaultSettings), pitchConfidenceThreshold: 0.9 },
    });

    await initializeDatabase(database);
    expect((await getSettings(database)).pitchConfidenceThreshold).toBe(0.75);

    await saveSettings({
      ...(await getSettings(database)),
      pitchConfidenceThreshold: 0.9,
    }, database);
    await initializeDatabase(database);
    expect((await getSettings(database)).pitchConfidenceThreshold).toBe(0.9);
  });

  it('preserves a non-default confidence choice during migration', async () => {
    await database.metadata.delete(AUDIO_SETTINGS_SCHEMA_KEY);
    await database.settings.put({
      key: 'settings',
      value: { ...structuredClone(defaultSettings), pitchConfidenceThreshold: 0.82 },
    });

    await initializeDatabase(database);

    expect((await getSettings(database)).pitchConfidenceThreshold).toBe(0.82);
  });

  it('backfills pitch tolerance for version-one audio settings', async () => {
    const legacySettings = structuredClone(defaultSettings) as unknown as Record<string, unknown>;
    Reflect.deleteProperty(legacySettings, 'pitchToleranceCents');
    legacySettings.pitchConfidenceThreshold = 0.9;
    await database.settings.put({
      key: 'settings',
      value: legacySettings as unknown as typeof defaultSettings,
    });
    await database.metadata.put({ key: AUDIO_SETTINGS_SCHEMA_KEY, value: 1 });

    await initializeDatabase(database);

    expect((await database.settings.get('settings'))?.value.pitchToleranceCents)
      .toBe(DEFAULT_PITCH_TOLERANCE_CENTS);
    expect((await database.settings.get('settings'))?.value.pitchConfidenceThreshold).toBe(0.9);
    expect((await database.metadata.get(AUDIO_SETTINGS_SCHEMA_KEY))?.value)
      .toBe(AUDIO_SETTINGS_SCHEMA_VERSION);
  });

  it('retunes the untouched legacy pitch tolerance now notes are measured over a sustain', async () => {
    await database.settings.put({
      key: 'settings',
      value: { ...structuredClone(defaultSettings), pitchToleranceCents: LEGACY_PITCH_TOLERANCE_CENTS },
    });
    await database.metadata.put({ key: AUDIO_SETTINGS_SCHEMA_KEY, value: 2 });

    await initializeDatabase(database);

    expect((await database.settings.get('settings'))?.value.pitchToleranceCents)
      .toBe(DEFAULT_PITCH_TOLERANCE_CENTS);
  });

  it('leaves a deliberately chosen pitch tolerance alone', async () => {
    await database.settings.put({
      key: 'settings',
      value: { ...structuredClone(defaultSettings), pitchToleranceCents: 44 },
    });
    await database.metadata.put({ key: AUDIO_SETTINGS_SCHEMA_KEY, value: 2 });

    await initializeDatabase(database);

    expect((await database.settings.get('settings'))?.value.pitchToleranceCents).toBe(44);
  });

  it('backfills a song milestone from the previous shared status without changing user progress', async () => {
    const song = structuredClone(librarySeedItems.find((item) => item.type === 'song')!);
    song.status = 'can-play-slowly';
    delete song.songProgress;
    await database.libraryItems.put(song);
    await database.metadata.delete(LIBRARY_PROGRESS_SCHEMA_KEY);

    await initializeDatabase(database);

    expect(await database.libraryItems.get(song.id)).toMatchObject({
      status: 'can-play-slowly',
      songProgress: 'play-through-slow',
    });
  });
});

describe('in-progress practice checkpoints', () => {
  const now = '2026-08-01T12:00:00.000Z';

  function checkpoint(): PracticeRoundCheckpoint {
    return {
      id: PRACTICE_CHECKPOINT_ID,
      schemaVersion: PRACTICE_CHECKPOINT_SCHEMA_VERSION,
      createdAt: now,
      updatedAt: now,
      status: 'paused',
      exercise: buildExercise(defaultExerciseSelection),
      bpm: 60,
      notesPerBeat: 1,
      countInBeats: 4,
      plannedDurationSeconds: 60,
      remainingSeconds: 37.5,
      roundTarget: 5,
      completedRoundIds: ['round-before'],
      startedAt: now,
      attempts: [{ id: 'attempt-one', expectedMidi: 57, detectedMidi: 57, pitchResult: 'correct', timingResult: 'on-time', timingDeltaMs: 12, confidence: 0.98, inputLevel: 0.4, occurredAtAudioTime: 3 }],
      currentStepIndex: 3,
      inputMode: 'microphone',
      activityStarted: true,
      activeSessionId: 'session-one',
      expectedBlockId: 'technique-block',
    };
  }

  it('stores the exact recoverable round configuration and attempts', async () => {
    const saved = checkpoint();
    await savePracticeCheckpoint(saved, database);
    saved.attempts[0].pitchResult = 'wrong';

    expect(await database.practiceRoundCheckpoints.get(PRACTICE_CHECKPOINT_ID)).toMatchObject({
      schemaVersion: 1,
      bpm: 60,
      remainingSeconds: 37.5,
      roundTarget: 5,
      currentStepIndex: 3,
      activeSessionId: 'session-one',
      expectedBlockId: 'technique-block',
      attempts: [{ pitchResult: 'correct' }],
    });
  });

  it('commits the completed round and clears its checkpoint atomically', async () => {
    const saved = checkpoint();
    await savePracticeCheckpoint(saved, database);
    const round: PracticeRound = {
      id: 'completed-partial-round',
      exerciseId: saved.exercise.id,
      bpm: saved.bpm,
      notesPerBeat: saved.notesPerBeat,
      countInBeats: saved.countInBeats,
      plannedDurationSeconds: saved.plannedDurationSeconds,
      completedDurationSeconds: saved.plannedDurationSeconds - saved.remainingSeconds,
      startedAt: saved.startedAt,
      endedAt: '2026-08-01T12:00:23.000Z',
      attempts: saved.attempts,
      pitchAccuracyPercent: 100,
      timingAccuracyPercent: 100,
      combinedPercent: 100,
      averageTimingOffsetMs: 12,
      bestStreak: 1,
    };

    await savePracticeRoundAndClearCheckpoint(round, saved.id, database);

    expect(await database.rounds.get(round.id)).toEqual(round);
    expect(await database.practiceRoundCheckpoints.get(saved.id)).toBeUndefined();
    expect(round.attempts).toHaveLength(1);
  });
});

describe('seed lifecycle', () => {
  it('tombstones a deleted seed so initialization does not resurrect it', async () => {
    const seed = librarySeedItems[0];
    expect(await deleteLibraryItem(seed.id, database)).toEqual(seed);
    expect(await database.libraryItems.get(seed.id)).toBeUndefined();
    expect(await database.seedTombstones.get(seed.id)).toMatchObject({
      id: seed.id,
      entityType: 'library-item',
    });

    await initializeDatabase(database);
    expect(await database.libraryItems.get(seed.id)).toBeUndefined();
    expect(await database.libraryItems.count()).toBe(librarySeedItems.length - 1);
  });

  it('restores a deleted seed and removes its tombstone', async () => {
    const seed = librarySeedItems[0];
    const deleted = await deleteLibraryItem(seed.id, database);
    expect(deleted).toBeDefined();

    await restoreLibraryItem(deleted!, database);

    expect(await database.libraryItems.get(seed.id)).toEqual(seed);
    expect(await database.seedTombstones.get(seed.id)).toBeUndefined();
  });

  it('does not create a seed tombstone for a user-created item', async () => {
    const custom = customItem();
    await database.libraryItems.put(custom);
    expect(await deleteLibraryItem(custom.id, database)).toEqual(custom);
    expect(await database.seedTombstones.get(custom.id)).toBeUndefined();
  });

  it('returns undefined without side effects when deleting an unknown item', async () => {
    const before = await database.seedTombstones.count();
    expect(await deleteLibraryItem('does-not-exist', database)).toBeUndefined();
    expect(await database.seedTombstones.count()).toBe(before);
  });

  it('resets built-in samples without deleting user-created library items', async () => {
    const custom = customItem();
    await database.libraryItems.put(custom);
    await database.libraryItems.put({ ...librarySeedItems[0], title: 'Edited title' });
    await deleteLibraryItem(librarySeedItems[1].id, database);

    await resetSampleData(database);

    expect(await database.libraryItems.get(custom.id)).toEqual(custom);
    expect(await database.libraryItems.get(librarySeedItems[0].id)).toEqual(librarySeedItems[0]);
    expect(await database.libraryItems.get(librarySeedItems[1].id)).toEqual(librarySeedItems[1]);
    expect(await database.seedTombstones.count()).toBe(0);
  });

  it('clears personal state and restores defaults when explicitly clearing all data', async () => {
    await database.libraryItems.put(customItem());
    await deleteLibraryItem(librarySeedItems[0].id, database);
    await saveSettings({ ...defaultSettings, appearance: 'dark' }, database);
    await database.journalEntries.put({
      id: 'manual-entry',
      date: '2026-08-01',
      startedAt: '2026-08-01T10:00:00.000Z',
      endedAt: '2026-08-01T10:10:00.000Z',
      totalDurationMinutes: 10,
      completedBlocks: [],
      exerciseIds: [],
      rounds: [],
      riffIds: [],
      songIds: [],
      source: 'manual',
    });

    await clearAllData(database);

    expect(await database.libraryItems.orderBy('sortOrder').toArray()).toEqual(librarySeedItems);
    expect(await database.libraryItems.get('custom-item')).toBeUndefined();
    expect(await database.seedTombstones.count()).toBe(0);
    expect(await database.journalEntries.count()).toBe(0);
    expect(await getSettings(database)).toEqual(defaultSettings);
  });
});
