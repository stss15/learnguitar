/**
 * Domain types are deliberately free of React, Web Audio, and persistence
 * implementation details. Dates are ISO strings so the complete state remains
 * losslessly JSON serialisable.
 */

export type EntityId = string;
export type ISODateString = string;
export type ISODateTimeString = string;

export type InstrumentKind = "electric-guitar" | "acoustic-guitar";
export type GuitarStringNumber = 1 | 2 | 3 | 4 | 5 | 6;
export type Handedness = "right" | "left";
export type AccidentalPreference = "sharps" | "flats" | "contextual";

export interface InstrumentProfile {
  id: EntityId;
  name: string;
  kind: InstrumentKind;
  tuningId: EntityId;
  fretCount: number;
  handedness: Handedness;
  isActive: boolean;
}

export interface TuningString {
  /** Physical string number: 6 is lowest-pitched, 1 is highest-pitched. */
  stringNumber: GuitarStringNumber;
  openMidi: number;
}

export interface GuitarTuning {
  id: EntityId;
  name: string;
  strings: TuningString[];
}

export interface Note {
  midi: number;
  pitchClass: number;
  octave: number;
  name: string;
  frequencyHz: number;
}

export interface FretPosition {
  stringNumber: GuitarStringNumber;
  fret: number;
  note: Note;
}

export type ExerciseKind = "scale" | "triad" | "caged" | "custom-scale";
export type ExerciseDirection = "ascending" | "descending" | "ascending-descending";

export interface ExerciseStep {
  id: EntityId;
  index: number;
  stringNumber: GuitarStringNumber;
  fret: number;
  midi: number;
  pitchClass: number;
  octave: number;
  noteName: string;
  frequencyHz: number;
  intervalSemitones: number;
  degreeLabel: string;
  isRoot: boolean;
}

export interface Exercise {
  id: EntityId;
  title: string;
  kind: ExerciseKind;
  definitionId: EntityId;
  keyPitchClass: number;
  keyName: string;
  patternId?: EntityId;
  direction: ExerciseDirection;
  steps: ExerciseStep[];
  source: "built-in" | "custom";
}

export interface ScaleDefinition {
  id: EntityId;
  name: string;
  intervalSemitones: number[];
  degreeLabels: string[];
  family: "pentatonic" | "heptatonic" | "custom";
}

export interface ScalePatternDefinition {
  id: EntityId;
  name: string;
  scaleId: EntityId;
  /** Key used by the checked-in fret coordinates. */
  referenceKeyPitchClass: number;
  /** Root fret on string 6 in the checked-in reference position. */
  referenceRootFret: number;
  /** Canonical storage order is strings 6 through 1. */
  fretsByString: Record<GuitarStringNumber, number[]>;
  positionConvention: string;
}

export type TriadQuality = "major" | "minor";
export type TriadInversion = "root" | "first" | "second";

export interface TriadDefinition {
  id: EntityId;
  name: string;
  quality: TriadQuality;
  intervalSemitones: [number, number, number];
  degreeLabels: [string, string, string];
}

export interface TriadVoicing {
  id: EntityId;
  triadId: EntityId;
  keyPitchClass: number;
  inversion: TriadInversion;
  stringSet: [GuitarStringNumber, GuitarStringNumber, GuitarStringNumber];
  positions: [FretPosition, FretPosition, FretPosition];
}

export type CagedForm = "C" | "A" | "G" | "E" | "D";

export interface CagedDefinition {
  id: EntityId;
  name: string;
  form: CagedForm;
  baseRootPitchClass: number;
  /** `null` means the string is muted; order is strings 6 through 1. */
  openFrets: [number | null, number | null, number | null, number | null, number | null, number | null];
}

export type RoutineCategory = "warm-up" | "technique" | "ear-training" | "riff" | "song";

export interface RoutineBlock {
  id: EntityId;
  title: string;
  category: RoutineCategory;
  percentage: number;
  /** Optional user-selected content; absence means choose at session start. */
  activityId?: EntityId;
}

export interface Routine {
  id: EntityId;
  name: string;
  blocks: RoutineBlock[];
  isDefault: boolean;
  createdAt: ISODateTimeString;
  updatedAt: ISODateTimeString;
}

export type PitchAttemptResult = "correct" | "wrong" | "out-of-tune" | "missed" | "uncertain";
export type TimingAttemptResult = "on-time" | "early" | "late" | "missed" | "unscored";

export interface NoteAttempt {
  id: EntityId;
  expectedMidi: number;
  detectedMidi?: number;
  detectedFrequencyHz?: number;
  pitchResult: PitchAttemptResult;
  timingResult: TimingAttemptResult;
  timingDeltaMs?: number;
  confidence: number;
  inputLevel: number;
  occurredAtAudioTime: number;
  uncertainReason?: "silence" | "low-confidence" | "below-noise-floor" | "device-lost";
}

export interface PracticeRound {
  id: EntityId;
  exerciseId: EntityId;
  bpm: number;
  notesPerBeat: number;
  countInBeats: number;
  plannedDurationSeconds: number;
  /** Actual playing time; absent on schema-v1 rounds where planned time was assumed. */
  completedDurationSeconds?: number;
  startedAt: ISODateTimeString;
  endedAt?: ISODateTimeString;
  attempts: NoteAttempt[];
  pitchAccuracyPercent: number;
  timingAccuracyPercent: number;
  combinedPercent: number;
  averageTimingOffsetMs?: number;
  bestStreak: number;
}

/**
 * Durable hand-off for a scored round that was interrupted by navigation,
 * refresh, or a closed tab. Audio-clock values are deliberately not stored:
 * recovery starts a fresh count-in for only the remaining active time.
 */
export interface PracticeRoundCheckpoint {
  id: EntityId;
  schemaVersion: 1;
  createdAt: ISODateTimeString;
  updatedAt: ISODateTimeString;
  status: "paused";
  exercise: Exercise;
  bpm: number;
  notesPerBeat: number;
  countInBeats: number;
  plannedDurationSeconds: number;
  remainingSeconds: number;
  roundTarget: number;
  completedRoundIds: EntityId[];
  startedAt: ISODateTimeString;
  attempts: NoteAttempt[];
  currentStepIndex: number;
  inputMode: "microphone" | "metronome-only" | "synthetic";
  activityStarted: boolean;
  activeSessionId?: EntityId;
  expectedBlockId?: EntityId;
}

/**
 * A directed session deliberately separates choosing/setup from playing time.
 * `planning` and `reflecting` never advance either the block or session clock.
 */
export type SessionStatus = "planning" | "active" | "paused" | "reflecting" | "completed" | "ended-early";

export type SessionBlockPhase = "choosing" | "ready" | "active" | "complete" | "skipped";
export type SessionBlockRole = "warm-up" | "technique" | "music" | "closing";
export type SessionActivityKind =
  | "tuner"
  | "rhythm"
  | "spider"
  | "learn-scale"
  | "practice-scale"
  | "ear-find"
  | "ear-call-repeat"
  | "riff"
  | "solo"
  | "song";

export interface SessionExercisePreset {
  type: "minor-pentatonic" | "major-pentatonic" | "major-scale" | "natural-minor" | "major-triad" | "minor-triad" | "caged";
  keyPitchClass: number;
  direction: ExerciseDirection;
  patternIndex: number;
  inversion: TriadInversion;
  voicingIndex: number;
  cagedIndex: number;
  bpm?: number;
  notesPerBeat?: number;
}

/** A compact, persisted hand-off between the session guide and an activity page. */
export interface SessionActivitySelection {
  id: EntityId;
  kind: SessionActivityKind;
  title: string;
  description: string;
  setupInstruction: string;
  activeInstruction: string;
  route?: string;
  sourceId?: EntityId;
  tutorialUrl?: string;
  /** Snapshot used to show a song's user-chosen milestone while choosing it. */
  songProgress?: SongProgress;
  /** Lets Learn/Practice open preconfigured instead of asking again. */
  exercisePreset?: SessionExercisePreset;
}

export interface CompletedRoutineBlock {
  blockId: EntityId;
  category: RoutineCategory;
  plannedSeconds: number;
  completedSeconds: number;
  activityIds: EntityId[];
  /** Optional for backwards-compatible recovery of schema-v1 sessions. */
  title?: string;
  role?: SessionBlockRole;
  phase?: SessionBlockPhase;
  selectedActivity?: SessionActivitySelection;
  activeStartedAt?: ISODateTimeString;
  activeEndedAt?: ISODateTimeString;
}

export interface PracticeSession {
  id: EntityId;
  routineId?: EntityId;
  instrumentProfileId: EntityId;
  status: SessionStatus;
  /** The moment the plan was prepared; setup time is not practice time. */
  preparedAt?: ISODateTimeString;
  startedAt: ISODateTimeString;
  /** The first moment an activity genuinely began. */
  firstActiveAt?: ISODateTimeString;
  endedAt?: ISODateTimeString;
  plannedDurationMinutes: number;
  elapsedSeconds: number;
  activeBlockIndex: number;
  completedBlocks: CompletedRoutineBlock[];
  rounds: PracticeRound[];
  riffIds: EntityId[];
  songIds: EntityId[];
  note?: string;
}

export type PracticeRating = 1 | 2 | 3 | 4 | 5;

export interface SessionReflection {
  focusRating: PracticeRating;
  enjoymentRating: PracticeRating;
  progressRating: PracticeRating;
  comment?: string;
}

export type EarExerciseKind = "find-note" | "match-note" | "interval-preparation";
export type EarAttemptResult = "correct" | "higher" | "lower" | "very-close" | "wrong-octave" | "revealed" | "uncertain";

export interface EarTrainingAttempt {
  id: EntityId;
  exerciseKind: EarExerciseKind;
  targetMidi: number;
  detectedMidi?: number;
  result: EarAttemptResult;
  semitonesAway?: number;
  attemptsTaken: number;
  targetPosition?: Pick<FretPosition, "stringNumber" | "fret">;
  completedAt: ISODateTimeString;
}

export type LibraryItemType = "riff" | "lick" | "solo" | "song";
export type LibraryDifficulty = "beginner" | "late-beginner" | "late-beginner-stretch";
export type LibraryStatus = "want-to-learn" | "started" | "learning" | "can-play-slowly" | "can-play" | "comfortable";
/**
 * A deliberately coarse, self-reported song milestone. Speed only appears
 * after the player can get through the complete arrangement, so this is not a
 * disguised score and no microphone result can change it automatically.
 */
export type SongProgress =
  | "on-my-list"
  | "just-started"
  | "learning-sections"
  | "play-through-slow"
  | "full-song-50"
  | "full-song-75"
  | "full-song-100"
  | "mastered";

export interface TutorialLink {
  provider: string;
  creator: string;
  url: string;
  videoId: string;
  verifiedAt: ISODateString;
  verificationMethod: "youtube-oembed" | "manual";
}

export interface SongSection {
  id: EntityId;
  title: string;
  status: LibraryStatus;
  notes: string;
  minutesPractised: number;
}

export interface LibraryItem {
  id: EntityId;
  title: string;
  artist: string;
  type: LibraryItemType;
  difficulty: LibraryDifficulty;
  skills: string[];
  summary: string;
  arrangementScope: string;
  tutorial: TutorialLink;
  backingTrackUrl?: string;
  personalNotes: string;
  status: LibraryStatus;
  /** Present for songs. Optional only so existing local data and old backups remain readable. */
  songProgress?: SongProgress;
  favourite: boolean;
  dateAdded: ISODateString;
  lastPractised?: ISODateTimeString;
  totalMinutesPractised: number;
  sections: SongSection[];
  sortOrder: number;
  isSeeded: boolean;
}

export interface JournalEntry {
  id: EntityId;
  date: ISODateString;
  startedAt: ISODateTimeString;
  endedAt: ISODateTimeString;
  totalDurationMinutes: number;
  plannedDurationMinutes?: number;
  sessionId?: EntityId;
  completedBlocks: CompletedRoutineBlock[];
  exerciseIds: EntityId[];
  rounds: PracticeRound[];
  pitchAccuracyPercent?: number;
  timingAccuracyPercent?: number;
  bestStreak?: number;
  riffIds: EntityId[];
  songIds: EntityId[];
  /** Optional so journal entries and backups from earlier releases remain readable. */
  focusRating?: PracticeRating;
  enjoymentRating?: PracticeRating;
  progressRating?: PracticeRating;
  note?: string;
  source: "session" | "manual";
}

export type AppearanceMode = "system" | "light" | "dark";

export interface AppSettings {
  appearance: AppearanceMode;
  reducedMotion: "system" | "reduce" | "no-preference";
  instrumentProfileId: EntityId;
  a4FrequencyHz: number;
  outputVolume: number;
  microphoneDeviceId?: string;
  noiseFloorRms?: number;
  inputLevelThreshold?: number;
  pitchConfidenceThreshold: number;
  pitchToleranceCents: number;
  latencyCompensationMs: number;
  countInBeats: number;
  accidentalPreference: AccidentalPreference;
  showNoteNames: boolean;
  showIntervals: boolean;
  lastExerciseId?: EntityId;
  recentBpmByExercise: Record<EntityId, number>;
  syntheticInputEnabled: boolean;
}

export interface StoredAudioCalibration {
  id: EntityId;
  inputDeviceId: string;
  sampleRate: number;
  noiseFloorDb: number;
  gateDb: number;
  playingLevelDb?: number;
  latencyCorrectionMs: number;
  jitterMs?: number;
  source: "loopback" | "browser-estimate" | "manual";
  measuredAt: ISODateTimeString;
}

export interface PersistedMetadataRecord {
  key: string;
  value: unknown;
}

export interface PersistedSeedTombstone {
  id: EntityId;
  entityType: "library-item";
  deletedAt: ISODateTimeString;
}

export interface PersistedAppData {
  schemaVersion: number;
  instrumentProfiles: InstrumentProfile[];
  tunings: GuitarTuning[];
  exercises: Exercise[];
  routines: Routine[];
  sessions: PracticeSession[];
  rounds: PracticeRound[];
  practiceRoundCheckpoints: PracticeRoundCheckpoint[];
  earTrainingAttempts: EarTrainingAttempt[];
  libraryItems: LibraryItem[];
  journalEntries: JournalEntry[];
  calibrations: StoredAudioCalibration[];
  metadata: PersistedMetadataRecord[];
  seedTombstones: PersistedSeedTombstone[];
  settings: AppSettings;
  activeSession?: PracticeSession;
}

export interface DataExportEnvelope {
  format: "fretline-backup";
  schemaVersion: number;
  exportedAt: ISODateTimeString;
  data: PersistedAppData;
}
