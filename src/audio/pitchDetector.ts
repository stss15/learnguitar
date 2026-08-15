import { PitchDetector as PitchyDetector } from "pitchy";
import type {
  PitchDetector,
  RawPitchResult,
} from "./types";

export interface MpmPitchDetectorOptions {
  frameSize: number;
  threshold?: number;
  minimumFrequency?: number;
  maximumFrequency?: number;
}

/**
 * Small adapter around Pitchy's FFT-accelerated McLeod Pitch Method.
 * Keeping the dependency behind this interface makes a future YIN adapter
 * possible without changing the capture or scoring pipeline.
 */
export class MpmPitchDetector implements PitchDetector {
  readonly frameSize: number;
  private readonly detector: PitchyDetector<Float32Array>;
  private readonly minimumFrequency: number;
  private readonly maximumFrequency: number;

  constructor(options: MpmPitchDetectorOptions) {
    if (!Number.isInteger(options.frameSize) || options.frameSize < 1) {
      throw new RangeError("Pitch frame size must be a positive integer");
    }
    this.frameSize = options.frameSize;
    this.minimumFrequency = options.minimumFrequency ?? 60;
    this.maximumFrequency = options.maximumFrequency ?? 1450;
    this.detector = PitchyDetector.forFloat32Array(this.frameSize);
    this.detector.clarityThreshold = options.threshold ?? 0.93;
  }

  analyse(frame: Float32Array, sampleRate: number): RawPitchResult | null {
    if (frame.length !== this.frameSize) {
      throw new RangeError(
        `Expected ${this.frameSize} samples, received ${frame.length}`,
      );
    }
    if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
      throw new RangeError("Sample rate must be positive and finite");
    }

    const [frequency, clarity] = this.detector.findPitch(frame, sampleRate);
    if (
      !Number.isFinite(frequency) ||
      !Number.isFinite(clarity) ||
      frequency < this.minimumFrequency ||
      frequency > this.maximumFrequency ||
      clarity <= 0
    ) {
      return null;
    }
    return { frequency, clarity: Math.min(1, Math.max(0, clarity)) };
  }
}

export function choosePitchFrameSize(
  sampleRate: number,
  minimumFrequency = 75,
): number {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
    throw new RangeError("Sample rate must be positive and finite");
  }
  if (!Number.isFinite(minimumFrequency) || minimumFrequency <= 0) {
    throw new RangeError("Minimum frequency must be positive and finite");
  }
  const periodsNeeded = 6;
  const requested = Math.ceil(
    (periodsNeeded * sampleRate) / minimumFrequency,
  );
  return Math.min(16_384, Math.max(4096, nextPowerOfTwo(requested)));
}

function nextPowerOfTwo(value: number): number {
  return 2 ** Math.ceil(Math.log2(Math.max(1, value)));
}
