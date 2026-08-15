import Dexie, { type EntityTable, type Table } from 'dexie';
import {
  withSongProgress,
  type AppSettings,
  type EarTrainingAttempt,
  type Exercise,
  type GuitarTuning,
  type InstrumentProfile,
  type JournalEntry,
  type LibraryItem,
  type PracticeRound,
  type PracticeRoundCheckpoint,
  type PracticeSession,
  type Routine,
  type StoredAudioCalibration,
  type PersistedSeedTombstone,
} from '../domain';
import { librarySeedItems } from '../data';
import { STANDARD_TUNING } from '../music';
import { defaultInstrumentProfile, defaultRoutine, defaultSettings } from './defaults';

export const DATABASE_NAME = 'fretline';
// Logical export schema. Dexie remains at v2 because `solo` is only a new
// value in existing string fields and needs no IndexedDB store migration.
export const SCHEMA_VERSION = 3;
export const AUDIO_SETTINGS_SCHEMA_VERSION = 3;
/** The symmetric tolerance shipped before note assessment measured a sustain. */
export const LEGACY_PITCH_TOLERANCE_CENTS = 40;
export const AUDIO_SETTINGS_SCHEMA_KEY = 'audioSettingsSchemaVersion';
export const LIBRARY_PROGRESS_SCHEMA_VERSION = 1;
export const LIBRARY_PROGRESS_SCHEMA_KEY = 'libraryProgressSchemaVersion';
export const PRACTICE_CHECKPOINT_ID = 'active-practice-round';
export const PRACTICE_CHECKPOINT_SCHEMA_VERSION = 1 as const;

export interface MetadataRecord {
  key: string;
  value: unknown;
}

export interface SettingsRecord {
  key: 'settings';
  value: AppSettings;
}

export type AudioCalibrationRecord = StoredAudioCalibration;
export type SeedTombstone = PersistedSeedTombstone;

export class FretlineDatabase extends Dexie {
  metadata!: Table<MetadataRecord, string>;
  instrumentProfiles!: EntityTable<InstrumentProfile, 'id'>;
  tunings!: EntityTable<GuitarTuning, 'id'>;
  settings!: Table<SettingsRecord, string>;
  calibrations!: EntityTable<AudioCalibrationRecord, 'id'>;
  routines!: EntityTable<Routine, 'id'>;
  exercises!: EntityTable<Exercise, 'id'>;
  libraryItems!: EntityTable<LibraryItem, 'id'>;
  sessions!: EntityTable<PracticeSession, 'id'>;
  rounds!: EntityTable<PracticeRound, 'id'>;
  practiceRoundCheckpoints!: EntityTable<PracticeRoundCheckpoint, 'id'>;
  earTrainingAttempts!: EntityTable<EarTrainingAttempt, 'id'>;
  journalEntries!: EntityTable<JournalEntry, 'id'>;
  activeSessions!: EntityTable<PracticeSession, 'id'>;
  seedTombstones!: EntityTable<SeedTombstone, 'id'>;

  constructor(name = DATABASE_NAME) {
    super(name);
    this.version(1).stores({
      metadata: '&key',
      instrumentProfiles: '&id, kind, isActive',
      tunings: '&id',
      settings: '&key',
      calibrations: '&id, inputDeviceId, measuredAt',
      routines: '&id, isDefault, updatedAt',
      exercises: '&id, kind, source',
      libraryItems: '&id, type, status, favourite, sortOrder, lastPractised',
      sessions: '&id, status, startedAt, endedAt',
      rounds: '&id, exerciseId, startedAt',
      earTrainingAttempts: '&id, exerciseKind, completedAt',
      journalEntries: '&id, date, startedAt, sessionId, source',
      activeSessions: '&id, status, startedAt',
      seedTombstones: '&id, entityType, deletedAt',
    });
    this.version(2).stores({
      metadata: '&key',
      instrumentProfiles: '&id, kind, isActive',
      tunings: '&id',
      settings: '&key',
      calibrations: '&id, inputDeviceId, measuredAt',
      routines: '&id, isDefault, updatedAt',
      exercises: '&id, kind, source',
      libraryItems: '&id, type, status, favourite, sortOrder, lastPractised',
      sessions: '&id, status, startedAt, endedAt',
      rounds: '&id, exerciseId, startedAt',
      practiceRoundCheckpoints: '&id, updatedAt, activeSessionId, expectedBlockId',
      earTrainingAttempts: '&id, exerciseKind, completedAt',
      journalEntries: '&id, date, startedAt, sessionId, source',
      activeSessions: '&id, status, startedAt',
      seedTombstones: '&id, entityType, deletedAt',
    });
  }
}

export const db = new FretlineDatabase();

export async function initializeDatabase(database: FretlineDatabase = db): Promise<void> {
  await database.open();
  await database.transaction(
    'rw',
    [database.metadata, database.instrumentProfiles, database.tunings, database.settings, database.routines, database.libraryItems, database.seedTombstones],
    async () => {
      const storedSchemaVersion = await database.metadata.get('schemaVersion');
      const storedAudioSettingsVersion = await database.metadata.get(AUDIO_SETTINGS_SCHEMA_KEY);
      const audioSettingsVersion = typeof storedAudioSettingsVersion?.value === 'number'
        ? storedAudioSettingsVersion.value
        : 0;
      const storedLibraryProgressVersion = await database.metadata.get(LIBRARY_PROGRESS_SCHEMA_KEY);
      if (!storedSchemaVersion) {
        await database.metadata.put({ key: 'seededAt', value: new Date().toISOString() });
      }
      if (storedSchemaVersion?.value !== SCHEMA_VERSION) {
        await database.metadata.put({ key: 'schemaVersion', value: SCHEMA_VERSION });
      }
      if (!(await database.instrumentProfiles.get(defaultInstrumentProfile.id))) {
        await database.instrumentProfiles.put(defaultInstrumentProfile);
      }
      if (!(await database.tunings.get(STANDARD_TUNING.id))) {
        await database.tunings.put(STANDARD_TUNING);
      }
      const storedSettings = await database.settings.get('settings');
      if (!storedSettings) {
        await database.settings.put({ key: 'settings', value: structuredClone(defaultSettings) });
      } else if (audioSettingsVersion < AUDIO_SETTINGS_SCHEMA_VERSION) {
        const migratedSettings = { ...storedSettings.value };
        let changed = false;
        if (
          audioSettingsVersion < 1
          && migratedSettings.pitchConfidenceThreshold === 0.9
        ) {
          // Version 1 replaced the original, overly strict 0.90 default.
          migratedSettings.pitchConfidenceThreshold = defaultSettings.pitchConfidenceThreshold;
          changed = true;
        }
        if (
          audioSettingsVersion < 2
          && !Number.isFinite(migratedSettings.pitchToleranceCents)
        ) {
          // Version 2 adds a forgiving, still semitone-safe pitch tolerance.
          migratedSettings.pitchToleranceCents = defaultSettings.pitchToleranceCents;
          changed = true;
        }
        if (
          audioSettingsVersion < 3
          && migratedSettings.pitchToleranceCents === LEGACY_PITCH_TOLERANCE_CENTS
        ) {
          // Version 3 judges a note on the median of a sustain window instead of
          // the first stable reading, so the band no longer has to absorb the
          // sharp attack transient. Only the untouched old default moves; a
          // tolerance the player or calibration chose is left alone.
          migratedSettings.pitchToleranceCents = defaultSettings.pitchToleranceCents;
          changed = true;
        }
        if (changed) {
          await database.settings.put({ key: 'settings', value: migratedSettings });
        }
      }
      if (audioSettingsVersion < AUDIO_SETTINGS_SCHEMA_VERSION) {
        await database.metadata.put({
          key: AUDIO_SETTINGS_SCHEMA_KEY,
          value: AUDIO_SETTINGS_SCHEMA_VERSION,
        });
      }
      if (await database.routines.count() === 0) {
        await database.routines.put(structuredClone(defaultRoutine));
      }
      const tombstones = new Set((await database.seedTombstones.toArray()).map((item) => item.id));
      const existingIds = new Set((await database.libraryItems.toCollection().primaryKeys()).map(String));
      const missing = librarySeedItems.filter((item) => !existingIds.has(item.id) && !tombstones.has(item.id));
      if (missing.length) await database.libraryItems.bulkPut(structuredClone(missing));
      if (storedLibraryProgressVersion?.value !== LIBRARY_PROGRESS_SCHEMA_VERSION) {
        const songs = await database.libraryItems.where('type').equals('song').toArray();
        if (songs.length) await database.libraryItems.bulkPut(songs.map(withSongProgress));
        await database.metadata.put({
          key: LIBRARY_PROGRESS_SCHEMA_KEY,
          value: LIBRARY_PROGRESS_SCHEMA_VERSION,
        });
      }
    },
  );

  try {
    await navigator.storage?.persist?.();
  } catch {
    // Persistence requests are advisory; the database remains fully usable.
  }
}

export async function savePracticeCheckpoint(
  checkpoint: PracticeRoundCheckpoint,
  database: FretlineDatabase = db,
): Promise<void> {
  await database.practiceRoundCheckpoints.put(structuredClone(checkpoint));
}

/** The round and checkpoint transition share one IndexedDB transaction. */
export async function savePracticeRoundAndClearCheckpoint(
  round: PracticeRound,
  checkpointId = PRACTICE_CHECKPOINT_ID,
  database: FretlineDatabase = db,
): Promise<void> {
  await database.transaction('rw', [database.rounds, database.practiceRoundCheckpoints], async () => {
    await database.rounds.put(structuredClone(round));
    await database.practiceRoundCheckpoints.delete(checkpointId);
  });
}

export async function discardPracticeCheckpoint(
  checkpointId = PRACTICE_CHECKPOINT_ID,
  database: FretlineDatabase = db,
): Promise<void> {
  await database.transaction('rw', database.practiceRoundCheckpoints, async () => {
    await database.practiceRoundCheckpoints.delete(checkpointId);
  });
}

export async function saveSettings(settings: AppSettings, database: FretlineDatabase = db): Promise<void> {
  await database.settings.put({ key: 'settings', value: structuredClone(settings) });
}

export async function getSettings(database: FretlineDatabase = db): Promise<AppSettings> {
  const stored = (await database.settings.get('settings'))?.value;
  return structuredClone({ ...defaultSettings, ...stored });
}

export async function deleteLibraryItem(id: string, database: FretlineDatabase = db): Promise<LibraryItem | undefined> {
  return database.transaction('rw', [database.libraryItems, database.seedTombstones], async () => {
    const item = await database.libraryItems.get(id);
    if (!item) return undefined;
    await database.libraryItems.delete(id);
    if (item.isSeeded) {
      await database.seedTombstones.put({ id, entityType: 'library-item', deletedAt: new Date().toISOString() });
    }
    return item;
  });
}

export async function restoreLibraryItem(item: LibraryItem, database: FretlineDatabase = db): Promise<void> {
  await database.transaction('rw', [database.libraryItems, database.seedTombstones], async () => {
    await database.libraryItems.put(structuredClone(withSongProgress(item)));
    await database.seedTombstones.delete(item.id);
  });
}

export async function resetSampleData(database: FretlineDatabase = db): Promise<void> {
  await database.transaction('rw', [database.libraryItems, database.seedTombstones], async () => {
    const customItems = (await database.libraryItems.toArray()).filter((item) => !item.isSeeded);
    await database.libraryItems.clear();
    await database.seedTombstones.clear();
    await database.libraryItems.bulkPut(structuredClone([...librarySeedItems, ...customItems.map(withSongProgress)]));
  });
}

export async function clearAllData(database: FretlineDatabase = db): Promise<void> {
  const tables = database.tables;
  await database.transaction('rw', tables, async () => Promise.all(tables.map((table) => table.clear())));
  await initializeDatabase(database);
}
