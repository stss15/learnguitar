import type { AppSettings, InstrumentProfile, Routine } from '../domain';
import { DEFAULT_OUTPUT_VOLUME } from '../audio/outputBus';
import { DEFAULT_PITCH_TOLERANCE_CENTS } from '../scoring/pitchTolerance';

const createdAt = '2026-08-01T00:00:00.000Z';

export const defaultInstrumentProfile: InstrumentProfile = {
  id: 'instrument-electric-standard',
  name: 'Electric guitar',
  kind: 'electric-guitar',
  tuningId: 'standard-guitar',
  fretCount: 24,
  handedness: 'right',
  isActive: true,
};

export const defaultRoutine: Routine = {
  id: 'routine-balanced',
  name: 'Balanced practice',
  isDefault: true,
  createdAt,
  updatedAt: createdAt,
  blocks: [
    { id: 'block-warm-up', title: 'Warm-up', category: 'warm-up', percentage: 15 },
    { id: 'block-technique', title: 'Technique practice', category: 'technique', percentage: 30 },
    { id: 'block-ear', title: 'Ear training', category: 'ear-training', percentage: 15 },
    { id: 'block-riff', title: 'Riff or lick', category: 'riff', percentage: 15 },
    { id: 'block-song', title: 'Song practice', category: 'song', percentage: 25 },
  ],
};

export const defaultSettings: AppSettings = {
  appearance: 'system',
  reducedMotion: 'system',
  instrumentProfileId: defaultInstrumentProfile.id,
  a4FrequencyHz: 440,
  outputVolume: DEFAULT_OUTPUT_VOLUME,
  pitchConfidenceThreshold: 0.75,
  pitchToleranceCents: DEFAULT_PITCH_TOLERANCE_CENTS,
  latencyCompensationMs: 0,
  countInBeats: 4,
  accidentalPreference: 'contextual',
  showNoteNames: true,
  showIntervals: true,
  recentBpmByExercise: {},
  syntheticInputEnabled: false,
};
