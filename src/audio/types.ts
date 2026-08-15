import { DEFAULT_PITCH_TOLERANCE_CENTS } from "../scoring/pitchTolerance";

export const DEFAULT_A4_HZ = 440;
export const GUITAR_MIN_MIDI = 40;
export const GUITAR_MAX_MIDI = 88;

export type NoteSpelling = "sharps" | "flats";

export interface NoteIdentity {
  midi: number;
  midiFloat: number;
  noteName: string;
  octave: number;
  frequency: number;
  cents: number;
}

export interface PcmChunk {
  samples: Float32Array;
  startFrame: number;
  sampleRate: number;
}

export interface AudioInputOptions {
  deviceId?: string;
  batchSize?: number;
}

export interface AudioInputInfo {
  deviceId: string;
  label: string;
  sampleRate: number;
  channelCount: number;
  settings: MediaTrackSettings;
}

export type AudioInputFaultCode =
  | "permission-denied"
  | "no-device"
  | "device-unavailable"
  | "constraints-failed"
  | "device-ended"
  | "device-muted"
  | "worklet-failed"
  | "unsupported"
  | "unknown";

export interface AudioInputFault {
  code: AudioInputFaultCode;
  message: string;
  recoverable: boolean;
  cause?: unknown;
}

export interface PcmSource {
  start(
    emit: (chunk: PcmChunk) => void,
    options?: AudioInputOptions,
  ): Promise<AudioInputInfo>;
  stop(): Promise<void>;
}

export interface RawPitchResult {
  frequency: number;
  clarity: number;
}

export interface PitchDetector {
  readonly frameSize: number;
  analyse(frame: Float32Array, sampleRate: number): RawPitchResult | null;
}

export interface LevelObservation {
  atContextTime: number;
  rms: number;
  rmsDb: number;
  peak: number;
  peakDb: number;
}

export interface PitchObservation extends NoteIdentity {
  atContextTime: number;
  rawFrequency: number;
  smoothedFrequency: number;
  clarity: number;
  rmsDb: number;
  stable: boolean;
  spreadCents: number;
}

export interface EnvelopeObservation {
  type: "onset" | "release";
  kind: "attack" | "reattack" | "release";
  atContextTime: number;
  levelDb: number;
  strengthDb: number;
}

export interface DetectedNoteEvent {
  id: string;
  onsetContextTime: number;
  confirmedContextTime?: number;
  releaseContextTime?: number;
  pitch?: PitchObservation;
  kind: "attack" | "reattack";
  status: "confirmed" | "uncertain";
}

export type NoteTrackerOutput =
  | { type: "note"; note: DetectedNoteEvent }
  | { type: "release"; noteId: string; atContextTime: number };

export interface PitchAnalysisConfig {
  a4Hz: number;
  spelling: NoteSpelling;
  minimumFrequency: number;
  maximumFrequency: number;
  minimumDisplayClarity: number;
  minimumAssessmentClarity: number;
  pitchToleranceCents: number;
  mpmThreshold: number;
  hopSize: number;
  medianWindow: number;
  smoothingAlpha: number;
  stabilityWindow: number;
  stabilityRequired: number;
  stabilitySpreadCents: number;
  gateDb: number;
  onsetAttackDb: number;
  minimumInterOnsetMs: number;
  releaseHoldMs: number;
  confirmationDeadlineMs: number;
  /**
   * Pitch readings this soon after an onset are discarded. A plucked string is
   * measurably sharp and unsettled while the attack transient decays, so the
   * earliest readings are the least representative of what was actually fretted.
   */
  assessmentGuardMs: number;
  /**
   * How many post-guard readings to gather before judging a note. The median of
   * these is used, so detector wobble cannot decide a note on its own.
   */
  assessmentReadings: number;
}

export const DEFAULT_PITCH_ANALYSIS_CONFIG: PitchAnalysisConfig = {
  a4Hz: DEFAULT_A4_HZ,
  spelling: "sharps",
  minimumFrequency: 60,
  maximumFrequency: 1450,
  minimumDisplayClarity: 0.6,
  minimumAssessmentClarity: 0.75,
  pitchToleranceCents: DEFAULT_PITCH_TOLERANCE_CENTS,
  mpmThreshold: 0.93,
  hopSize: 1024,
  medianWindow: 5,
  smoothingAlpha: 0.35,
  stabilityWindow: 4,
  stabilityRequired: 3,
  stabilitySpreadCents: 35,
  gateDb: -62,
  onsetAttackDb: 4,
  minimumInterOnsetMs: 80,
  releaseHoldMs: 80,
  // Long enough to hold the guard plus a full reading window, so a note is
  // normally judged on gathered evidence rather than on the deadline fallback.
  confirmationDeadlineMs: 320,
  assessmentGuardMs: 45,
  assessmentReadings: 3,
};

export function clarityThresholdsForConfidence(
  pitchConfidenceThreshold: number,
): Pick<
  PitchAnalysisConfig,
  "minimumDisplayClarity" | "minimumAssessmentClarity"
> {
  const minimumAssessmentClarity = Number.isFinite(pitchConfidenceThreshold)
    ? Math.min(1, Math.max(0, pitchConfidenceThreshold))
    : DEFAULT_PITCH_ANALYSIS_CONFIG.minimumAssessmentClarity;
  return {
    minimumAssessmentClarity,
    minimumDisplayClarity: Math.max(
      0,
      Math.min(0.6, minimumAssessmentClarity - 0.15),
    ),
  };
}

export type AudioAnalysisEvent =
  | { type: "level"; observation: LevelObservation }
  | { type: "pitch"; observation: PitchObservation }
  | { type: "envelope"; observation: EnvelopeObservation }
  | { type: "note"; note: DetectedNoteEvent }
  | { type: "note-release"; noteId: string; atContextTime: number }
  | { type: "fault"; fault: AudioInputFault };

export type AudioEngineState =
  | "idle"
  | "requesting-permission"
  | "running"
  | "paused"
  | "faulted";

export interface InputCalibration {
  noiseFloorDb: number;
  gateDb: number;
  playingMedianDb: number;
  signalToNoiseDb: number;
  clipping: boolean;
  quality: "good" | "quiet" | "noisy" | "clipping";
}

export interface LatencyCalibration {
  correctionMs: number;
  jitterMs: number;
  source: "loopback" | "browser-estimate" | "manual";
  inputDeviceId: string;
  sampleRate: number;
  measuredAt: string;
}

export type AnalysisWorkerInboundMessage =
  | {
      type: "initialise";
      sampleRate: number;
      config: Partial<PitchAnalysisConfig>;
    }
  | { type: "chunk"; chunk: PcmChunk }
  | { type: "configure"; config: Partial<PitchAnalysisConfig> }
  | { type: "reset" };

export type AnalysisWorkerOutboundMessage =
  | { type: "ready" }
  | { type: "analysis"; event: AudioAnalysisEvent }
  | { type: "error"; message: string };
