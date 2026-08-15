import { amplitudeToDb } from "./analysis";
import {
  DEFAULT_PITCH_ANALYSIS_CONFIG,
  type DetectedNoteEvent,
  type EnvelopeObservation,
  type NoteTrackerOutput,
  type PcmChunk,
  type PitchAnalysisConfig,
  type PitchObservation,
} from "./types";

const ENVELOPE_FRAME_SIZE = 128;
const ENVELOPE_WINDOW_SIZE = 1024;
const RELEASE_HYSTERESIS_DB = 3;
const REATTACK_SLOPE_DB = 2;

export class EnvelopeOnsetDetector {
  private readonly frame = new Float32Array(ENVELOPE_FRAME_SIZE);
  private readonly energyWindow = new Float32Array(ENVELOPE_WINDOW_SIZE);
  private energyWriteIndex = 0;
  private energyCount = 0;
  private energySum = 0;
  private frameFill = 0;
  private frameStart = 0;
  private recentLevels: number[] = [];
  private previousLevelDb = -120;
  private active = false;
  private activeTroughDb = -120;
  private lastOnsetTime = -Infinity;
  private belowReleaseMs = 0;

  constructor(
    private readonly sampleRate: number,
    private config: Pick<
      PitchAnalysisConfig,
      | "gateDb"
      | "onsetAttackDb"
      | "minimumInterOnsetMs"
      | "releaseHoldMs"
    > = DEFAULT_PITCH_ANALYSIS_CONFIG,
  ) {
    if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
      throw new RangeError("Sample rate must be positive and finite");
    }
  }

  configure(
    config: Partial<
      Pick<
        PitchAnalysisConfig,
        | "gateDb"
        | "onsetAttackDb"
        | "minimumInterOnsetMs"
        | "releaseHoldMs"
      >
    >,
  ): void {
    this.config = { ...this.config, ...config };
  }

  reset(): void {
    this.frame.fill(0);
    this.energyWindow.fill(0);
    this.energyWriteIndex = 0;
    this.energyCount = 0;
    this.energySum = 0;
    this.frameFill = 0;
    this.recentLevels = [];
    this.previousLevelDb = -120;
    this.active = false;
    this.activeTroughDb = -120;
    this.lastOnsetTime = -Infinity;
    this.belowReleaseMs = 0;
  }

  push(chunk: PcmChunk): EnvelopeObservation[] {
    if (chunk.sampleRate !== this.sampleRate) {
      throw new Error(
        `Onset detector expected ${this.sampleRate} Hz, received ${chunk.sampleRate} Hz`,
      );
    }
    const events: EnvelopeObservation[] = [];
    for (let offset = 0; offset < chunk.samples.length; offset += 1) {
      if (this.frameFill === 0) {
        this.frameStart = chunk.startFrame + offset;
      }
      const sample = chunk.samples[offset];
      this.frame[this.frameFill] = sample;
      const square = sample * sample;
      this.energySum -= this.energyWindow[this.energyWriteIndex];
      this.energyWindow[this.energyWriteIndex] = square;
      this.energySum += square;
      this.energyWriteIndex =
        (this.energyWriteIndex + 1) % this.energyWindow.length;
      this.energyCount = Math.min(
        this.energyWindow.length,
        this.energyCount + 1,
      );
      this.frameFill += 1;
      if (this.frameFill !== this.frame.length) continue;

      const atContextTime = this.frameStart / this.sampleRate;
      const rmsDb = amplitudeToDb(
        Math.sqrt(this.energySum / Math.max(1, this.energyCount)),
      );
      const event = this.processEnvelopeFrame(rmsDb, atContextTime);
      if (event) events.push(event);
      this.frameFill = 0;
    }
    return events;
  }

  private processEnvelopeFrame(
    levelDb: number,
    atContextTime: number,
  ): EnvelopeObservation | null {
    const frameMs = (ENVELOPE_FRAME_SIZE / this.sampleRate) * 1000;
    const recentFloor =
      this.recentLevels.length > 0
        ? Math.min(...this.recentLevels)
        : this.previousLevelDb;
    const initialAttackDb = levelDb - recentFloor;
    const elapsedSinceOnsetMs =
      (atContextTime - this.lastOnsetTime) * 1000;
    let event: EnvelopeObservation | null = null;

    if (!this.active) {
      if (
        levelDb >= this.config.gateDb &&
        initialAttackDb >= this.config.onsetAttackDb &&
        elapsedSinceOnsetMs >= this.config.minimumInterOnsetMs
      ) {
        this.active = true;
        this.lastOnsetTime = atContextTime;
        this.activeTroughDb = levelDb;
        this.belowReleaseMs = 0;
        event = {
          type: "onset",
          kind: "attack",
          atContextTime,
          levelDb,
          strengthDb: initialAttackDb,
        };
      }
    } else {
      this.activeTroughDb = Math.min(this.activeTroughDb, levelDb);
      const reattackDb = levelDb - this.activeTroughDb;
      const hasPositiveSlope =
        levelDb - this.previousLevelDb >= REATTACK_SLOPE_DB;
      if (
        levelDb >= this.config.gateDb &&
        reattackDb >= this.config.onsetAttackDb &&
        hasPositiveSlope &&
        elapsedSinceOnsetMs >= this.config.minimumInterOnsetMs
      ) {
        this.lastOnsetTime = atContextTime;
        this.activeTroughDb = levelDb;
        this.belowReleaseMs = 0;
        event = {
          type: "onset",
          kind: "reattack",
          atContextTime,
          levelDb,
          strengthDb: reattackDb,
        };
      } else if (levelDb < this.config.gateDb - RELEASE_HYSTERESIS_DB) {
        this.belowReleaseMs += frameMs;
        if (this.belowReleaseMs >= this.config.releaseHoldMs) {
          this.active = false;
          this.activeTroughDb = -120;
          this.belowReleaseMs = 0;
          event = {
            type: "release",
            kind: "release",
            atContextTime,
            levelDb,
            strengthDb: 0,
          };
        }
      } else {
        this.belowReleaseMs = 0;
      }
    }

    this.previousLevelDb = levelDb;
    this.recentLevels.push(levelDb);
    if (this.recentLevels.length > 20) this.recentLevels.shift();
    return event;
  }
}

type TrackerConfig = Pick<
  PitchAnalysisConfig,
  | "minimumAssessmentClarity"
  | "gateDb"
  | "confirmationDeadlineMs"
  | "assessmentGuardMs"
  | "assessmentReadings"
>;

type TrackerState =
  | { kind: "idle" }
  | {
      kind: "candidate";
      id: string;
      onset: EnvelopeObservation;
      deadline: number;
      /** Post-guard readings gathered so far, in arrival order. */
      readings: PitchObservation[];
    }
  | { kind: "active"; note: DetectedNoteEvent };

/**
 * Picks the reading at the median pitch. Returning a real observation rather
 * than an averaged one keeps every field of the reported note self-consistent —
 * its frequency, clarity and cents all describe the same analysed frame.
 */
function medianReading(readings: PitchObservation[]): PitchObservation {
  const sorted = [...readings].sort(
    (left, right) => left.midiFloat - right.midiFloat,
  );
  return sorted[Math.floor((sorted.length - 1) / 2)];
}

export class NoteEventTracker {
  private state: TrackerState = { kind: "idle" };
  private nextId = 1;

  constructor(
    private config: TrackerConfig = DEFAULT_PITCH_ANALYSIS_CONFIG,
  ) {}

  configure(config: Partial<TrackerConfig>): void {
    this.config = { ...this.config, ...config };
  }

  reset(): void {
    this.state = { kind: "idle" };
  }

  pushEnvelope(observation: EnvelopeObservation): NoteTrackerOutput[] {
    const output = this.expireCandidate(observation.atContextTime);
    if (observation.type === "release") {
      if (this.state.kind === "candidate") {
        output.push({ type: "note", note: this.makeUncertain(this.state) });
        this.state = { kind: "idle" };
      } else if (this.state.kind === "active") {
        output.push({
          type: "release",
          noteId: this.state.note.id,
          atContextTime: observation.atContextTime,
        });
        this.state = { kind: "idle" };
      }
      return output;
    }

    if (this.state.kind === "candidate") {
      output.push({ type: "note", note: this.makeUncertain(this.state) });
    } else if (this.state.kind === "active") {
      output.push({
        type: "release",
        noteId: this.state.note.id,
        atContextTime: observation.atContextTime,
      });
    }

    const id = `note-${this.nextId}`;
    this.nextId += 1;
    this.state = {
      kind: "candidate",
      id,
      onset: observation,
      deadline:
        observation.atContextTime + this.config.confirmationDeadlineMs / 1000,
      readings: [],
    };
    return output;
  }

  pushPitch(observation: PitchObservation): NoteTrackerOutput[] {
    const output = this.expireCandidate(observation.atContextTime);
    if (this.state.kind !== "candidate") return output;
    if (
      !observation.stable ||
      observation.clarity < this.config.minimumAssessmentClarity ||
      observation.rmsDb < this.config.gateDb
    ) {
      return output;
    }

    // Discard the attack transient: the string is still sharp and settling.
    const sinceOnsetMs =
      (observation.atContextTime - this.state.onset.atContextTime) * 1000;
    if (sinceOnsetMs < this.config.assessmentGuardMs) return output;

    this.state.readings.push(observation);
    if (this.state.readings.length < this.config.assessmentReadings) {
      return output;
    }

    output.push({ type: "note", note: this.confirm(this.state) });
    return output;
  }

  tick(atContextTime: number): NoteTrackerOutput[] {
    return this.expireCandidate(atContextTime);
  }

  /** Judges the note on the median of everything gathered, then holds it. */
  private confirm(
    candidate: Extract<TrackerState, { kind: "candidate" }>,
  ): DetectedNoteEvent {
    const chosen = medianReading(candidate.readings);
    const note: DetectedNoteEvent = {
      id: candidate.id,
      onsetContextTime: candidate.onset.atContextTime,
      confirmedContextTime: chosen.atContextTime,
      pitch: chosen,
      kind: candidate.onset.kind === "reattack" ? "reattack" : "attack",
      status: "confirmed",
    };
    this.state = { kind: "active", note };
    return note;
  }

  private expireCandidate(atContextTime: number): NoteTrackerOutput[] {
    if (
      this.state.kind !== "candidate" ||
      atContextTime < this.state.deadline
    ) {
      return [];
    }
    // Fewer readings than hoped for still beat discarding an audible note, so
    // the deadline judges on whatever was gathered and only gives up at zero.
    const note = this.state.readings.length
      ? this.confirm(this.state)
      : this.makeUncertain(this.state);
    if (note.status === "uncertain") this.state = { kind: "idle" };
    return [{ type: "note", note }];
  }

  private makeUncertain(
    candidate: Extract<TrackerState, { kind: "candidate" }>,
  ): DetectedNoteEvent {
    return {
      id: candidate.id,
      onsetContextTime: candidate.onset.atContextTime,
      kind: candidate.onset.kind === "reattack" ? "reattack" : "attack",
      status: "uncertain",
    };
  }
}
