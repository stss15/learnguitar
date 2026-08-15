import { frequencyToNote, midiToFrequency } from "./music";
import { MpmPitchDetector, choosePitchFrameSize } from "./pitchDetector";
import {
  DEFAULT_PITCH_ANALYSIS_CONFIG,
  type LevelObservation,
  type PcmChunk,
  type PitchAnalysisConfig,
  type PitchDetector,
  type PitchObservation,
} from "./types";

const SILENCE_DB = -120;

export function calculateRms(samples: ArrayLike<number>): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let index = 0; index < samples.length; index += 1) {
    const sample = samples[index];
    sum += sample * sample;
  }
  return Math.sqrt(sum / samples.length);
}

export function calculatePeak(samples: ArrayLike<number>): number {
  let peak = 0;
  for (let index = 0; index < samples.length; index += 1) {
    peak = Math.max(peak, Math.abs(samples[index]));
  }
  return peak;
}

export function amplitudeToDb(amplitude: number): number {
  if (!Number.isFinite(amplitude) || amplitude <= 0) return SILENCE_DB;
  return Math.max(SILENCE_DB, 20 * Math.log10(amplitude));
}

export function analyseLevel(
  samples: ArrayLike<number>,
  atContextTime: number,
): LevelObservation {
  const rms = calculateRms(samples);
  const peak = calculatePeak(samples);
  return {
    atContextTime,
    rms,
    rmsDb: amplitudeToDb(rms),
    peak,
    peakDb: amplitudeToDb(peak),
  };
}

export class FloatRingBuffer {
  private readonly data: Float32Array;
  private writeIndex = 0;
  private size = 0;

  constructor(readonly capacity: number) {
    if (!Number.isInteger(capacity) || capacity < 1) {
      throw new RangeError("Ring-buffer capacity must be a positive integer");
    }
    this.data = new Float32Array(capacity);
  }

  get full(): boolean {
    return this.size === this.capacity;
  }

  clear(): void {
    this.data.fill(0);
    this.writeIndex = 0;
    this.size = 0;
  }

  push(samples: ArrayLike<number>, start = 0, end = samples.length): void {
    for (let index = start; index < end; index += 1) {
      this.data[this.writeIndex] = samples[index];
      this.writeIndex = (this.writeIndex + 1) % this.capacity;
      this.size = Math.min(this.capacity, this.size + 1);
    }
  }

  snapshot(target = new Float32Array(this.capacity)): Float32Array {
    if (!this.full) {
      throw new Error("Cannot snapshot a ring buffer before it is full");
    }
    const tail = this.capacity - this.writeIndex;
    target.set(this.data.subarray(this.writeIndex), 0);
    target.set(this.data.subarray(0, this.writeIndex), tail);
    return target;
  }
}

interface SmoothedPitch {
  midiFloat: number;
  stable: boolean;
  spreadCents: number;
}

export class PitchSmoother {
  private history: Array<{ midiFloat: number; clarity: number }> = [];
  private smoothedMidi: number | null = null;

  constructor(private readonly config: PitchAnalysisConfig) {}

  reset(): void {
    this.history = [];
    this.smoothedMidi = null;
  }

  push(midiFloat: number, clarity: number): SmoothedPitch {
    this.history.push({ midiFloat, clarity });
    if (this.history.length > this.config.medianWindow) {
      this.history.shift();
    }

    const valid = this.history.filter(
      (item) => item.clarity >= this.config.minimumDisplayClarity,
    );
    const medianMidi = median(valid.map((item) => item.midiFloat));
    if (medianMidi === null) {
      return { midiFloat, stable: false, spreadCents: Infinity };
    }

    if (this.smoothedMidi === null) {
      this.smoothedMidi = medianMidi;
    } else {
      this.smoothedMidi +=
        this.config.smoothingAlpha * (medianMidi - this.smoothedMidi);
    }

    const stabilitySlice = this.history.slice(-this.config.stabilityWindow);
    const stableValues = stabilitySlice
      .filter(
        (item) => item.clarity >= this.config.minimumAssessmentClarity,
      )
      .map((item) => item.midiFloat);
    const spreadCents = valueSpread(stableValues) * 100;
    const stable =
      stableValues.length >= this.config.stabilityRequired &&
      spreadCents <= this.config.stabilitySpreadCents;

    return { midiFloat: this.smoothedMidi, stable, spreadCents };
  }
}

export interface PitchStreamAnalyserOptions {
  sampleRate: number;
  config?: Partial<PitchAnalysisConfig>;
  detector?: PitchDetector;
}

export class PitchStreamAnalyser {
  readonly frameSize: number;
  readonly config: PitchAnalysisConfig;
  private readonly ring: FloatRingBuffer;
  private readonly frame: Float32Array<ArrayBuffer>;
  private readonly detector: PitchDetector;
  private readonly smoother: PitchSmoother;
  private samplesSinceAnalysis = 0;
  private lastFrame = 0;

  constructor(private readonly options: PitchStreamAnalyserOptions) {
    this.config = {
      ...DEFAULT_PITCH_ANALYSIS_CONFIG,
      ...options.config,
    };
    this.frameSize =
      options.detector?.frameSize ??
      choosePitchFrameSize(options.sampleRate, this.config.minimumFrequency);
    if (options.config?.hopSize === undefined) {
      this.config.hopSize = this.frameSize / 4;
    }
    this.ring = new FloatRingBuffer(this.frameSize);
    this.frame = new Float32Array(this.frameSize);
    this.detector =
      options.detector ??
      new MpmPitchDetector({
        frameSize: this.frameSize,
        threshold: this.config.mpmThreshold,
        minimumFrequency: this.config.minimumFrequency,
        maximumFrequency: this.config.maximumFrequency,
      });
    this.smoother = new PitchSmoother(this.config);
  }

  reset(): void {
    this.ring.clear();
    this.smoother.reset();
    this.samplesSinceAnalysis = 0;
    this.lastFrame = 0;
  }

  resetSmoothing(): void {
    this.smoother.reset();
  }

  push(chunk: PcmChunk): PitchObservation[] {
    if (chunk.sampleRate !== this.options.sampleRate) {
      throw new Error(
        `Pitch analyser expected ${this.options.sampleRate} Hz, received ${chunk.sampleRate} Hz`,
      );
    }
    const observations: PitchObservation[] = [];
    for (let offset = 0; offset < chunk.samples.length; offset += 1) {
      this.ring.push(chunk.samples, offset, offset + 1);
      this.samplesSinceAnalysis += 1;
      this.lastFrame = chunk.startFrame + offset + 1;
      if (
        !this.ring.full ||
        this.samplesSinceAnalysis < this.config.hopSize
      ) {
        continue;
      }
      this.samplesSinceAnalysis = 0;
      const observation = this.analyseCurrentFrame();
      if (observation) observations.push(observation);
    }
    return observations;
  }

  private analyseCurrentFrame(): PitchObservation | null {
    this.ring.snapshot(this.frame);
    const rmsDb = amplitudeToDb(calculateRms(this.frame));
    if (rmsDb < this.config.gateDb) {
      this.smoother.reset();
      return null;
    }
    const result = this.detector.analyse(this.frame, this.options.sampleRate);
    if (!result || result.clarity < this.config.minimumDisplayClarity) {
      return null;
    }

    const rawNote = frequencyToNote(result.frequency, {
      a4Hz: this.config.a4Hz,
      spelling: this.config.spelling,
    });
    const smoothed = this.smoother.push(rawNote.midiFloat, result.clarity);
    const smoothedFrequency = midiToFrequency(
      smoothed.midiFloat,
      this.config.a4Hz,
    );
    const note = frequencyToNote(smoothedFrequency, {
      a4Hz: this.config.a4Hz,
      spelling: this.config.spelling,
    });
    return {
      ...note,
      atContextTime: this.lastFrame / this.options.sampleRate,
      rawFrequency: result.frequency,
      smoothedFrequency,
      frequency: smoothedFrequency,
      clarity: result.clarity,
      rmsDb,
      stable: smoothed.stable,
      spreadCents: smoothed.spreadCents,
    };
  }
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[middle - 1] + sorted[middle]) / 2
    : sorted[middle];
}

function valueSpread(values: number[]): number {
  if (values.length < 2) return Infinity;
  return Math.max(...values) - Math.min(...values);
}
