import { z } from 'zod';
import {
  SONG_PROGRESS_STEPS,
  withSongProgress,
  type DataExportEnvelope,
  type PersistedAppData,
} from '../domain';
import { db, type FretlineDatabase, SCHEMA_VERSION } from './database';
import { defaultSettings } from './defaults';
import {
  MAX_PITCH_TOLERANCE_CENTS,
  MIN_PITCH_TOLERANCE_CENTS,
} from '../scoring/pitchTolerance';

const id = z.string().min(1);
const iso = z.string().datetime({ offset: true });
const noteAttempt = z.object({
  id,
  expectedMidi: z.number(),
  detectedMidi: z.number().optional(),
  pitchResult: z.enum(['correct', 'wrong', 'out-of-tune', 'missed', 'uncertain']),
  timingResult: z.enum(['on-time', 'early', 'late', 'missed', 'unscored']),
  timingDeltaMs: z.number().optional(),
  confidence: z.number(),
  inputLevel: z.number(),
  occurredAtAudioTime: z.number(),
}).passthrough();
const round = z.object({
  id, exerciseId: id, bpm: z.number().min(20).max(400), notesPerBeat: z.number().int().min(1), countInBeats: z.number().int().min(0), plannedDurationSeconds: z.number().positive(), completedDurationSeconds: z.number().nonnegative().optional(), startedAt: iso, endedAt: iso.optional(), attempts: z.array(noteAttempt), pitchAccuracyPercent: z.number(), timingAccuracyPercent: z.number(), combinedPercent: z.number(), bestStreak: z.number().int().min(0),
}).passthrough().superRefine((value, context) => {
  if (value.completedDurationSeconds !== undefined && value.completedDurationSeconds > value.plannedDurationSeconds) {
    context.addIssue({ code: 'custom', message: 'Completed round time cannot exceed planned time.', path: ['completedDurationSeconds'] });
  }
});
const sessionActivity = z.object({
  id,
  kind: z.enum(['tuner', 'rhythm', 'spider', 'learn-scale', 'practice-scale', 'ear-find', 'ear-call-repeat', 'riff', 'solo', 'song']),
  title: z.string().min(1),
  description: z.string(),
  setupInstruction: z.string(),
  activeInstruction: z.string(),
  route: z.string().optional(),
  sourceId: z.string().optional(),
  tutorialUrl: z.string().url().optional(),
  songProgress: z.enum(SONG_PROGRESS_STEPS).optional(),
  exercisePreset: z.object({
    type: z.enum(['minor-pentatonic', 'major-pentatonic', 'major-scale', 'natural-minor', 'major-triad', 'minor-triad', 'caged']),
    keyPitchClass: z.number().int().min(0).max(11),
    direction: z.enum(['ascending', 'descending', 'ascending-descending']),
    patternIndex: z.number().int().nonnegative(),
    inversion: z.enum(['root', 'first', 'second']),
    voicingIndex: z.number().int().nonnegative(),
    cagedIndex: z.number().int().nonnegative(),
    bpm: z.number().min(20).max(400).optional(),
    notesPerBeat: z.number().int().min(1).max(8).optional(),
  }).optional(),
}).passthrough();
const completedBlock = z.object({
  blockId: id,
  category: z.enum(['warm-up', 'technique', 'ear-training', 'riff', 'song']),
  plannedSeconds: z.number().nonnegative(),
  completedSeconds: z.number().nonnegative(),
  activityIds: z.array(z.string()),
  title: z.string().optional(),
  role: z.enum(['warm-up', 'technique', 'music', 'closing']).optional(),
  phase: z.enum(['choosing', 'ready', 'active', 'complete', 'skipped']).optional(),
  selectedActivity: sessionActivity.optional(),
  activeStartedAt: iso.optional(),
  activeEndedAt: iso.optional(),
}).passthrough();
const session = z.object({
  id, instrumentProfileId: id, status: z.enum(['planning', 'active', 'paused', 'reflecting', 'completed', 'ended-early']), preparedAt: iso.optional(), startedAt: iso, firstActiveAt: iso.optional(), endedAt: iso.optional(), plannedDurationMinutes: z.number().positive(), elapsedSeconds: z.number().nonnegative(), activeBlockIndex: z.number().int().nonnegative(), completedBlocks: z.array(completedBlock), rounds: z.array(round), riffIds: z.array(z.string()), songIds: z.array(z.string()),
}).passthrough();
const exercise = z.object({ id, title: z.string().min(1), kind: z.enum(['scale', 'triad', 'caged', 'custom-scale']), definitionId: id, keyPitchClass: z.number().int().min(0).max(11), direction: z.enum(['ascending', 'descending', 'ascending-descending']), steps: z.array(z.object({ id, index: z.number().int(), stringNumber: z.number().int().min(1).max(6), fret: z.number().int().nonnegative(), midi: z.number(), noteName: z.string(), intervalSemitones: z.number() }).passthrough()), source: z.enum(['built-in', 'custom']) }).passthrough();
const practiceCheckpoint = z.object({
  id,
  schemaVersion: z.literal(1),
  createdAt: iso,
  updatedAt: iso,
  status: z.literal('paused'),
  exercise,
  bpm: z.number().min(20).max(400),
  notesPerBeat: z.number().int().min(1),
  countInBeats: z.number().int().min(0),
  plannedDurationSeconds: z.number().positive(),
  remainingSeconds: z.number().nonnegative(),
  roundTarget: z.number().int().positive(),
  completedRoundIds: z.array(id),
  startedAt: iso,
  attempts: z.array(noteAttempt),
  currentStepIndex: z.number().int().nonnegative(),
  inputMode: z.enum(['microphone', 'metronome-only', 'synthetic']),
  activityStarted: z.boolean(),
  activeSessionId: z.string().optional(),
  expectedBlockId: z.string().optional(),
}).superRefine((value, context) => {
  if (value.remainingSeconds > value.plannedDurationSeconds) {
    context.addIssue({ code: 'custom', message: 'Practice checkpoint remaining time cannot exceed its planned time.', path: ['remainingSeconds'] });
  }
  if (value.currentStepIndex >= value.exercise.steps.length) {
    context.addIssue({ code: 'custom', message: 'Practice checkpoint step is outside its exercise.', path: ['currentStepIndex'] });
  }
});
const routine = z.object({ id, name: z.string().min(1), blocks: z.array(z.object({ id, title: z.string(), category: z.enum(['warm-up', 'technique', 'ear-training', 'riff', 'song']), percentage: z.number().nonnegative() }).passthrough()).min(1), isDefault: z.boolean(), createdAt: iso, updatedAt: iso }).passthrough().superRefine((value, context) => {
  const total = value.blocks.reduce((sum, block) => sum + block.percentage, 0);
  if (Math.abs(total - 100) >= 0.001) {
    context.addIssue({
      code: 'custom',
      message: 'Routine percentages must total 100.',
      path: ['blocks'],
    });
  }
});
const libraryItem = z.object({ id, title: z.string().min(1), artist: z.string().min(1), type: z.enum(['riff', 'lick', 'solo', 'song']), difficulty: z.enum(['beginner', 'late-beginner', 'late-beginner-stretch']), skills: z.array(z.string()), summary: z.string(), tutorial: z.object({ provider: z.string(), creator: z.string(), url: z.string().url(), videoId: z.string(), verifiedAt: z.string(), verificationMethod: z.enum(['youtube-oembed', 'manual']) }), status: z.enum(['want-to-learn', 'started', 'learning', 'can-play-slowly', 'can-play', 'comfortable']), songProgress: z.enum(SONG_PROGRESS_STEPS).optional(), favourite: z.boolean(), totalMinutesPractised: z.number().nonnegative(), sections: z.array(z.object({ id, title: z.string(), status: z.string(), notes: z.string(), minutesPractised: z.number().nonnegative() }).passthrough()), sortOrder: z.number(), isSeeded: z.boolean() }).passthrough();
const journal = z.object({ id, date: z.string(), startedAt: iso, endedAt: iso, totalDurationMinutes: z.number().nonnegative(), completedBlocks: z.array(completedBlock), exerciseIds: z.array(z.string()), rounds: z.array(round), riffIds: z.array(z.string()), songIds: z.array(z.string()), focusRating: z.number().int().min(1).max(5).optional(), enjoymentRating: z.number().int().min(1).max(5).optional(), progressRating: z.number().int().min(1).max(5).optional(), source: z.enum(['session', 'manual']) }).passthrough();

const backupSchema = z.object({
  format: z.literal('fretline-backup'),
  schemaVersion: z.number().int().positive().max(SCHEMA_VERSION),
  exportedAt: iso,
  data: z.object({
    schemaVersion: z.number().int().positive().max(SCHEMA_VERSION),
    instrumentProfiles: z.array(z.object({ id, name: z.string(), kind: z.enum(['electric-guitar', 'acoustic-guitar']), tuningId: id, fretCount: z.number().int().positive(), handedness: z.enum(['right', 'left']), isActive: z.boolean() })),
    tunings: z.array(z.object({ id, name: z.string(), strings: z.array(z.object({ stringNumber: z.number().int().min(1).max(6), openMidi: z.number().int() })).length(6) })),
    exercises: z.array(exercise),
    routines: z.array(routine),
    sessions: z.array(session),
    rounds: z.array(round),
    practiceRoundCheckpoints: z.array(practiceCheckpoint).default([]),
    earTrainingAttempts: z.array(z.object({ id, exerciseKind: z.enum(['find-note', 'match-note', 'interval-preparation']), targetMidi: z.number(), result: z.enum(['correct', 'higher', 'lower', 'very-close', 'wrong-octave', 'revealed', 'uncertain']), attemptsTaken: z.number().int().nonnegative(), completedAt: iso }).passthrough()),
    libraryItems: z.array(libraryItem),
    journalEntries: z.array(journal),
    calibrations: z.array(z.object({ id, inputDeviceId: z.string(), sampleRate: z.number().positive(), noiseFloorDb: z.number(), gateDb: z.number(), latencyCorrectionMs: z.number(), source: z.enum(['loopback', 'browser-estimate', 'manual']), measuredAt: iso }).passthrough()),
    metadata: z.array(z.object({ key: z.string(), value: z.unknown() })),
    seedTombstones: z.array(z.object({ id, entityType: z.literal('library-item'), deletedAt: iso })),
    settings: z.object({
      appearance: z.enum(['system', 'light', 'dark']),
      reducedMotion: z.enum(['system', 'reduce', 'no-preference']),
      instrumentProfileId: id,
      a4FrequencyHz: z.number().min(415).max(466),
      outputVolume: z.number().min(0).max(1).optional().default(defaultSettings.outputVolume),
      microphoneDeviceId: z.string().optional(),
      noiseFloorRms: z.number().optional(),
      inputLevelThreshold: z.number().optional(),
      pitchConfidenceThreshold: z.number().min(0).max(1),
      pitchToleranceCents: z.number().min(MIN_PITCH_TOLERANCE_CENTS).max(MAX_PITCH_TOLERANCE_CENTS).optional().default(defaultSettings.pitchToleranceCents),
      latencyCompensationMs: z.number().min(-500).max(1000),
      countInBeats: z.number().int().min(0).max(16),
      accidentalPreference: z.enum(['sharps', 'flats', 'contextual']),
      showNoteNames: z.boolean(),
      showIntervals: z.boolean(),
      lastExerciseId: z.string().optional(),
      recentBpmByExercise: z.record(z.string(), z.number().min(20).max(400)),
      syntheticInputEnabled: z.boolean(),
    }).strict(),
    activeSession: session.optional(),
  }),
});

export class BackupValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BackupValidationError';
  }
}

export async function collectPersistedData(database: FretlineDatabase = db): Promise<PersistedAppData> {
  const [instrumentProfiles, tunings, exercises, routines, sessions, rounds, practiceRoundCheckpoints, earTrainingAttempts, libraryItems, journalEntries, calibrations, metadata, seedTombstones, settingsRecord, activeSession] = await Promise.all([
    database.instrumentProfiles.toArray(),
    database.tunings.toArray(),
    database.exercises.toArray(),
    database.routines.toArray(),
    database.sessions.toArray(),
    database.rounds.toArray(),
    database.practiceRoundCheckpoints.toArray(),
    database.earTrainingAttempts.toArray(),
    database.libraryItems.orderBy('sortOrder').toArray(),
    database.journalEntries.orderBy('startedAt').toArray(),
    database.calibrations.toArray(),
    database.metadata.toArray(),
    database.seedTombstones.toArray(),
    database.settings.get('settings'),
    database.activeSessions.toCollection().first(),
  ]);
  if (!settingsRecord) throw new Error('Settings are unavailable. Reload Fretline and try again.');
  return {
    schemaVersion: SCHEMA_VERSION,
    instrumentProfiles,
    tunings,
    exercises,
    routines,
    sessions,
    rounds,
    practiceRoundCheckpoints,
    earTrainingAttempts,
    libraryItems,
    journalEntries,
    calibrations,
    metadata,
    seedTombstones,
    settings: settingsRecord.value,
    activeSession,
  };
}

export async function exportBackup(database: FretlineDatabase = db): Promise<DataExportEnvelope> {
  return {
    format: 'fretline-backup',
    schemaVersion: SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    data: await collectPersistedData(database),
  };
}

export function serializeBackup(envelope: DataExportEnvelope): string {
  return JSON.stringify(envelope, null, 2);
}

export function parseBackup(input: string): DataExportEnvelope {
  let json: unknown;
  try {
    json = JSON.parse(input);
  } catch {
    throw new BackupValidationError('This file is not valid JSON. No data was changed.');
  }
  const result = backupSchema.safeParse(json);
  if (!result.success) {
    throw new BackupValidationError(`This is not a valid Fretline backup. No data was changed. ${result.error.issues[0]?.message ?? ''}`.trim());
  }
  return result.data as unknown as DataExportEnvelope;
}

export async function importBackup(input: string | DataExportEnvelope, database: FretlineDatabase = db): Promise<void> {
  const envelope = typeof input === 'string' ? parseBackup(input) : parseBackup(JSON.stringify(input));
  const data = envelope.data;
  const tables = [
    database.instrumentProfiles,
    database.tunings,
    database.exercises,
    database.routines,
    database.sessions,
    database.rounds,
    database.practiceRoundCheckpoints,
    database.earTrainingAttempts,
    database.libraryItems,
    database.journalEntries,
    database.calibrations,
    database.settings,
    database.activeSessions,
    database.seedTombstones,
    database.metadata,
  ];
  await database.transaction('rw', tables, async () => {
    await Promise.all(tables.map((table) => table.clear()));
    await database.instrumentProfiles.bulkPut(structuredClone(data.instrumentProfiles));
    await database.tunings.bulkPut(structuredClone(data.tunings));
    await database.exercises.bulkPut(structuredClone(data.exercises));
    await database.routines.bulkPut(structuredClone(data.routines));
    await database.sessions.bulkPut(structuredClone(data.sessions));
    await database.rounds.bulkPut(structuredClone(data.rounds));
    await database.practiceRoundCheckpoints.bulkPut(structuredClone(data.practiceRoundCheckpoints));
    await database.earTrainingAttempts.bulkPut(structuredClone(data.earTrainingAttempts));
    await database.libraryItems.bulkPut(structuredClone(data.libraryItems.map(withSongProgress)));
    await database.journalEntries.bulkPut(structuredClone(data.journalEntries));
    await database.calibrations.bulkPut(structuredClone(data.calibrations));
    await database.seedTombstones.bulkPut(structuredClone(data.seedTombstones));
    await database.metadata.bulkPut(structuredClone(data.metadata));
    await database.metadata.put({ key: 'importedAt', value: new Date().toISOString() });
    await database.settings.put({ key: 'settings', value: structuredClone(data.settings) });
    if (data.activeSession) await database.activeSessions.put(structuredClone(data.activeSession));
  });
}

export function downloadBackup(envelope: DataExportEnvelope): void {
  const blob = new Blob([serializeBackup(envelope)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `fretline-backup-${envelope.exportedAt.slice(0, 10)}.json`;
  anchor.click();
  URL.revokeObjectURL(url);
}
