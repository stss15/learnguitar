import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type {
  EarTrainingAttempt,
  Exercise,
  JournalEntry,
  LibraryItem,
  PracticeRound,
  PracticeRoundCheckpoint,
  PracticeSession,
} from '../domain';
import { librarySeedItems } from '../data';
import { defaultRoutine, defaultSettings } from './defaults';
import { DEFAULT_PITCH_TOLERANCE_CENTS } from '../scoring/pitchTolerance';
import {
  deleteLibraryItem,
  FretlineDatabase,
  initializeDatabase,
  PRACTICE_CHECKPOINT_ID,
  PRACTICE_CHECKPOINT_SCHEMA_VERSION,
  type AudioCalibrationRecord,
} from './database';
import {
  BackupValidationError,
  collectPersistedData,
  exportBackup,
  importBackup,
  parseBackup,
  serializeBackup,
} from './backup';

let database: FretlineDatabase;
const additionalDatabases: FretlineDatabase[] = [];

const round: PracticeRound = {
  id: 'round-one',
  exerciseId: 'exercise-a-minor',
  bpm: 80,
  notesPerBeat: 2,
  countInBeats: 4,
  plannedDurationSeconds: 60,
  startedAt: '2026-08-01T10:00:00.000Z',
  endedAt: '2026-08-01T10:01:00.000Z',
  attempts: [{
    id: 'attempt-one',
    expectedMidi: 57,
    detectedMidi: 57.02,
    detectedFrequencyHz: 220.25,
    pitchResult: 'correct',
    timingResult: 'on-time',
    timingDeltaMs: 12,
    confidence: 0.96,
    inputLevel: 0.35,
    occurredAtAudioTime: 4.012,
  }],
  pitchAccuracyPercent: 100,
  timingAccuracyPercent: 100,
  combinedPercent: 100,
  averageTimingOffsetMs: 12,
  bestStreak: 1,
};

const exercise: Exercise = {
  id: 'exercise-a-minor',
  title: 'A minor pentatonic position 1',
  kind: 'scale',
  definitionId: 'minor-pentatonic',
  keyPitchClass: 9,
  keyName: 'A',
  patternId: 'minor-pentatonic-position-1',
  direction: 'ascending',
  source: 'custom',
  steps: [{
    id: 'exercise-a-minor-step-1',
    index: 0,
    stringNumber: 6,
    fret: 5,
    midi: 45,
    pitchClass: 9,
    octave: 2,
    noteName: 'A',
    frequencyHz: 110,
    intervalSemitones: 0,
    degreeLabel: '1',
    isRoot: true,
  }],
};

function session(id: string, status: PracticeSession['status'] = 'completed'): PracticeSession {
  return {
    id,
    routineId: defaultRoutine.id,
    instrumentProfileId: defaultSettings.instrumentProfileId,
    status,
    startedAt: '2026-08-01T10:00:00.000Z',
    endedAt: status === 'completed' ? '2026-08-01T10:01:00.000Z' : undefined,
    plannedDurationMinutes: 1,
    elapsedSeconds: status === 'completed' ? 60 : 17,
    activeBlockIndex: 0,
    completedBlocks: [{
      blockId: 'block-technique',
      category: 'technique',
      plannedSeconds: 60,
      completedSeconds: status === 'completed' ? 60 : 17,
      activityIds: [exercise.id],
    }],
    rounds: status === 'completed' ? [structuredClone(round)] : [],
    riffIds: [],
    songIds: [],
    note: status === 'completed' ? 'Relaxed hands.' : undefined,
  };
}

function journal(): JournalEntry {
  const completed = session('session-complete');
  return {
    id: 'journal-one',
    date: '2026-08-01',
    startedAt: completed.startedAt,
    endedAt: completed.endedAt!,
    totalDurationMinutes: 1,
    plannedDurationMinutes: 1,
    sessionId: completed.id,
    completedBlocks: structuredClone(completed.completedBlocks),
    exerciseIds: [exercise.id],
    rounds: [structuredClone(round)],
    pitchAccuracyPercent: 100,
    timingAccuracyPercent: 100,
    bestStreak: 1,
    riffIds: [],
    songIds: [],
    note: completed.note,
    source: 'session',
  };
}

const earAttempt: EarTrainingAttempt = {
  id: 'ear-one',
  exerciseKind: 'find-note',
  targetMidi: 57,
  detectedMidi: 57,
  result: 'correct',
  semitonesAway: 0,
  attemptsTaken: 2,
  completedAt: '2026-08-01T10:05:00.000Z',
};

function customLibraryItem(): LibraryItem {
  const source = structuredClone(librarySeedItems[0]);
  return {
    ...source,
    id: 'custom-riff',
    title: 'My own riff',
    personalNotes: 'Keep the pick strokes small.',
    sortOrder: 20,
    isSeeded: false,
    sections: source.sections.map((section) => ({ ...section, id: `custom-${section.id}` })),
  };
}

beforeEach(async () => {
  database = new FretlineDatabase(`fretline-test-${crypto.randomUUID()}`);
  await initializeDatabase(database);
});

afterEach(async () => {
  await database.delete();
  await Promise.all(additionalDatabases.splice(0).map((item) => item.delete()));
});

describe('backup and restore', () => {
  it('round-trips all user data', async () => {
    await database.routines.put({ ...defaultRoutine, id: 'custom', name: 'Ten quiet minutes', isDefault: false });
    const backup = await exportBackup(database);
    await database.routines.delete('custom');
    await importBackup(serializeBackup(backup), database);
    expect((await database.routines.get('custom'))?.name).toBe('Ten quiet minutes');
    expect(await database.libraryItems.count()).toBe(librarySeedItems.length);
  });

  it('round-trips every field in the declared backup dataset and rebuilds the round index', async () => {
    const completed = session('session-complete');
    const active = session('session-active', 'paused');
    const editedSeed = (await database.libraryItems.get(librarySeedItems[0].id))!;

    await database.exercises.put(structuredClone(exercise));
    await database.sessions.put(completed);
    await database.rounds.put(structuredClone(round));
    await database.earTrainingAttempts.put(structuredClone(earAttempt));
    await database.libraryItems.put({ ...editedSeed, favourite: true, personalNotes: 'Focus on the rests.' });
    await database.libraryItems.put(customLibraryItem());
    await database.journalEntries.put(journal());
    await database.settings.put({
      key: 'settings',
      value: {
        ...structuredClone(defaultSettings),
        appearance: 'dark',
        a4FrequencyHz: 442,
        lastExerciseId: exercise.id,
        recentBpmByExercise: { [exercise.id]: 80 },
      },
    });
    await database.activeSessions.put(active);

    const backup = await exportBackup(database);
    const expected = structuredClone(backup.data);
    await database.libraryItems.put({ ...customLibraryItem(), id: 'data-added-after-export' });

    await importBackup(serializeBackup(backup), database);
    const restored = await collectPersistedData(database);

    const { metadata: restoredMetadata, ...restoredData } = restored;
    const { metadata: expectedMetadata, ...expectedData } = expected;
    expect(restoredData).toEqual(expectedData);
    expect(restoredMetadata).toEqual(expect.arrayContaining(expectedMetadata));
    expect(restoredMetadata.find((record) => record.key === 'importedAt')?.value).toEqual(expect.any(String));
    expect(await database.rounds.get(round.id)).toEqual(round);
    expect(await database.libraryItems.get('data-added-after-export')).toBeUndefined();
  });

  it('round-trips a directed session while it is choosing, ready, active, or reflecting', async () => {
    const statuses = ['planning', 'active', 'paused', 'reflecting'] as const;
    for (const status of statuses) {
      const active = session(`directed-${status}`, status);
      active.preparedAt = '2026-08-01T09:59:30.000Z';
      active.firstActiveAt = status === 'planning' ? undefined : '2026-08-01T10:00:00.000Z';
      active.completedBlocks[0] = {
        ...active.completedBlocks[0],
        title: 'Scale work',
        role: 'technique',
        phase: status === 'planning' ? 'ready' : status === 'reflecting' ? 'complete' : 'active',
        selectedActivity: {
          id: 'technique-practice-a-minor-pentatonic',
          kind: 'practice-scale',
          title: 'A minor pentatonic · 70 BPM',
          description: 'A known shape against a steady beat.',
          setupInstruction: 'Choose the shape and BPM.',
          activeInstruction: 'Stay with the pulse.',
          route: '/practice',
          sourceId: exercise.id,
          exercisePreset: {
            type: 'minor-pentatonic',
            keyPitchClass: 9,
            direction: 'ascending-descending',
            patternIndex: 0,
            inversion: 'root',
            voicingIndex: 0,
            cagedIndex: 0,
            bpm: 70,
            notesPerBeat: 1,
          },
        },
        activeStartedAt: status === 'planning' ? undefined : '2026-08-01T10:00:00.000Z',
        activeEndedAt: status === 'reflecting' ? '2026-08-01T10:00:17.000Z' : undefined,
      };
      await database.activeSessions.clear();
      await database.activeSessions.put(active);

      const backup = await exportBackup(database);
      await importBackup(serializeBackup(backup), database);

      expect(await database.activeSessions.get(active.id)).toEqual(active);
      expect((await database.activeSessions.get(active.id))?.completedBlocks[0].selectedActivity?.kind).toBe('practice-scale');
    }
  });

  it('round-trips a first-class solo and its guided-session selection', async () => {
    const solo = structuredClone(librarySeedItems.find((item) => item.type === 'solo')!);
    const active = session('solo-ready', 'planning');
    active.completedBlocks[0] = {
      blockId: 'music-focus',
      category: 'riff',
      role: 'music',
      title: 'Musical focus',
      phase: 'ready',
      plannedSeconds: 300,
      completedSeconds: 0,
      activityIds: [],
      selectedActivity: {
        id: `library-${solo.id}`,
        kind: 'solo',
        sourceId: solo.id,
        title: solo.title,
        description: `${solo.artist} · ${solo.arrangementScope}`,
        setupInstruction: 'Choose one manageable phrase.',
        activeInstruction: 'Repeat the phrase slowly.',
        route: '/library',
        tutorialUrl: solo.tutorial.url,
      },
    };
    await database.activeSessions.put(active);

    const backup = await exportBackup(database);
    await importBackup(serializeBackup(backup), database);

    expect((await database.libraryItems.get(solo.id))?.type).toBe('solo');
    expect((await database.activeSessions.get(active.id))?.completedBlocks[0].selectedActivity).toMatchObject({
      kind: 'solo',
      sourceId: solo.id,
    });
  });

  it('serializes a stable, parseable JSON envelope', async () => {
    const envelope = await exportBackup(database);
    const serialized = serializeBackup(envelope);

    expect(serialized).toContain('\n  "format": "fretline-backup"');
    expect(parseBackup(serialized)).toEqual(envelope);
  });

  it('accepts a calibrated negative dBFS noise floor', async () => {
    const envelope = await exportBackup(database);
    envelope.data.settings.noiseFloorRms = -58;

    const parsed = parseBackup(serializeBackup(envelope));

    expect(parsed.data.settings.noiseFloorRms).toBe(-58);
  });

  it('backfills pitch tolerance when restoring an older settings payload', async () => {
    const envelope = structuredClone(await exportBackup(database));
    Reflect.deleteProperty(
      envelope.data.settings as unknown as Record<string, unknown>,
      'pitchToleranceCents',
    );

    const parsed = parseBackup(serializeBackup(envelope));

    expect(parsed.data.settings.pitchToleranceCents).toBe(DEFAULT_PITCH_TOLERANCE_CENTS);
  });

  it('migrates a schema-v1 backup that predates round checkpoints', async () => {
    const legacy = structuredClone(await exportBackup(database)) as unknown as Record<string, unknown>;
    legacy.schemaVersion = 1;
    const data = legacy.data as Record<string, unknown>;
    data.schemaVersion = 1;
    Reflect.deleteProperty(data, 'practiceRoundCheckpoints');

    const parsed = parseBackup(JSON.stringify(legacy));

    expect(parsed.data.schemaVersion).toBe(1);
    expect(parsed.data.practiceRoundCheckpoints).toEqual([]);
  });

  it('uses the safe default volume for a backup created before output volume existed', async () => {
    const legacy = structuredClone(await exportBackup(database));
    Reflect.deleteProperty(legacy.data.settings, 'outputVolume');

    const parsed = parseBackup(JSON.stringify(legacy));

    expect(parsed.data.settings.outputVolume).toBe(defaultSettings.outputVolume);
  });

  it('restores an older song backup with a matching self-reported milestone', async () => {
    const legacy = structuredClone(await exportBackup(database));
    const song = legacy.data.libraryItems.find((item) => item.type === 'song')!;
    song.status = 'learning';
    delete song.songProgress;

    await importBackup(JSON.stringify(legacy), database);

    expect(await database.libraryItems.get(song.id)).toMatchObject({
      status: 'learning',
      songProgress: 'learning-sections',
    });
  });

  it('rejects corrupt data before changing the database', async () => {
    const count = await database.libraryItems.count();
    expect(() => parseBackup('{broken')).toThrow(BackupValidationError);
    expect(() => parseBackup('{"format":"something-else"}')).toThrow(BackupValidationError);
    expect(await database.libraryItems.count()).toBe(count);
  });

  it('rejects invalid imports atomically without clearing existing records', async () => {
    const count = await database.libraryItems.count();
    await expect(importBackup('{"format":"fretline-backup"}', database)).rejects.toBeInstanceOf(BackupValidationError);
    expect(await database.libraryItems.count()).toBe(count);
    expect(await database.settings.get('settings')).toBeDefined();
  });

  it('rejects a future backup version', async () => {
    const envelope = await exportBackup(database);
    expect(() => parseBackup(JSON.stringify({ ...envelope, schemaVersion: envelope.schemaVersion + 1 }))).toThrow(
      BackupValidationError,
    );
  });

  it('rejects structurally corrupt nested entities before changing the database', async () => {
    const envelope = await exportBackup(database);
    const corrupt = structuredClone(envelope);
    corrupt.data.routines = [{ id: 'missing-required-routine-fields' } as never];
    const before = await database.routines.toArray();

    await expect(importBackup(JSON.stringify(corrupt), database)).rejects.toBeInstanceOf(BackupValidationError);
    expect(await database.routines.toArray()).toEqual(before);
  });

  it('rejects routines whose imported percentages do not total 100', async () => {
    const envelope = await exportBackup(database);
    const corrupt = structuredClone(envelope);
    corrupt.data.routines[0].blocks[0].percentage = 5;
    const before = await database.routines.toArray();

    await expect(importBackup(JSON.stringify(corrupt), database)).rejects.toBeInstanceOf(BackupValidationError);
    expect(await database.routines.toArray()).toEqual(before);
  });

  it('rejects imported settings that omit required application values', async () => {
    const envelope = await exportBackup(database);
    const corrupt = structuredClone(envelope);
    Reflect.deleteProperty(corrupt.data.settings, 'countInBeats');
    const before = await database.settings.get('settings');

    await expect(importBackup(JSON.stringify(corrupt), database)).rejects.toBeInstanceOf(BackupValidationError);
    expect(await database.settings.get('settings')).toEqual(before);
  });

  it('preserves a deleted seed item across export, restore, and reinitialization', async () => {
    const seedId = librarySeedItems[0].id;
    await deleteLibraryItem(seedId, database);
    expect(await database.libraryItems.get(seedId)).toBeUndefined();

    const backup = await exportBackup(database);
    await importBackup(serializeBackup(backup), database);
    await initializeDatabase(database);

    expect(await database.libraryItems.get(seedId)).toBeUndefined();
    expect(await database.seedTombstones.get(seedId)).toBeDefined();
  });

  it('does not discard a standalone practice round during backup and restore', async () => {
    const standalone = { ...structuredClone(round), id: 'standalone-round' };
    await database.rounds.put(standalone);
    const backup = await exportBackup(database);

    await importBackup(serializeBackup(backup), database);

    expect(await database.rounds.get(standalone.id)).toEqual(standalone);
  });

  it('backs up and restores an in-progress scored round checkpoint', async () => {
    const checkpoint: PracticeRoundCheckpoint = {
      id: PRACTICE_CHECKPOINT_ID,
      schemaVersion: PRACTICE_CHECKPOINT_SCHEMA_VERSION,
      createdAt: '2026-08-01T10:00:10.000Z',
      updatedAt: '2026-08-01T10:00:23.000Z',
      status: 'paused',
      exercise: structuredClone(exercise),
      bpm: 80,
      notesPerBeat: 2,
      countInBeats: 4,
      plannedDurationSeconds: 60,
      remainingSeconds: 37,
      roundTarget: 5,
      completedRoundIds: [],
      startedAt: '2026-08-01T10:00:00.000Z',
      attempts: structuredClone(round.attempts),
      currentStepIndex: 0,
      inputMode: 'microphone',
      activityStarted: true,
      activeSessionId: 'session-active',
      expectedBlockId: 'block-technique',
    };
    await database.practiceRoundCheckpoints.put(checkpoint);
    const backup = await exportBackup(database);
    await database.practiceRoundCheckpoints.clear();

    await importBackup(serializeBackup(backup), database);

    expect(await database.practiceRoundCheckpoints.get(checkpoint.id)).toEqual(checkpoint);
  });

  it('can restore a saved input calibration into a fresh database', async () => {
    const calibration: AudioCalibrationRecord = {
      id: 'calibration-built-in-48000',
      inputDeviceId: 'built-in',
      sampleRate: 48_000,
      noiseFloorDb: -58,
      gateDb: -48,
      playingLevelDb: -22,
      latencyCorrectionMs: 37,
      jitterMs: 3,
      source: 'loopback',
      measuredAt: '2026-08-01T09:00:00.000Z',
    };
    await database.calibrations.put(calibration);
    const backup = await exportBackup(database);
    const restoredDatabase = new FretlineDatabase(`fretline-restore-${crypto.randomUUID()}`);
    additionalDatabases.push(restoredDatabase);
    await initializeDatabase(restoredDatabase);

    await importBackup(serializeBackup(backup), restoredDatabase);

    expect(await restoredDatabase.calibrations.get(calibration.id)).toEqual(calibration);
  });
});
