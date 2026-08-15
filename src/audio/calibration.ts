import type {
  EnvelopeObservation,
  InputCalibration,
  LatencyCalibration,
  LevelObservation,
} from "./types";

export function deriveInputCalibration(
  quiet: LevelObservation[],
  playing: LevelObservation[],
): InputCalibration {
  if (quiet.length === 0 || playing.length === 0) {
    throw new Error("Calibration requires quiet-room and guitar samples");
  }
  const noiseFloorDb = percentile(
    quiet.map((sample) => sample.rmsDb),
    0.95,
  );
  const playingMedianDb = percentile(
    playing.map((sample) => sample.rmsDb),
    0.5,
  );
  const gateDb = clamp(noiseFloorDb + 8, -70, -35);
  const signalToNoiseDb = playingMedianDb - noiseFloorDb;
  const clipping = playing.some((sample) => sample.peakDb > -1);
  const tooQuiet = playingMedianDb < gateDb + 8;
  const tooNoisy = noiseFloorDb > -34 || signalToNoiseDb < 15;
  const quality = clipping
    ? "clipping"
    : tooNoisy
      ? "noisy"
      : tooQuiet
        ? "quiet"
        : "good";

  return {
    noiseFloorDb,
    gateDb,
    playingMedianDb,
    signalToNoiseDb,
    clipping,
    quality,
  };
}

export interface LatencyProbeSchedule {
  scheduledTimes: number[];
  cancel(): void;
}

export function scheduleLatencyProbe(
  context: AudioContext,
  options: {
    count?: number;
    intervalMs?: number;
    startDelayMs?: number;
    output?: AudioNode;
  } = {},
): LatencyProbeSchedule {
  const count = options.count ?? 8;
  const intervalSeconds = (options.intervalMs ?? 400) / 1000;
  const startTime = context.currentTime + (options.startDelayMs ?? 150) / 1000;
  const output = options.output ?? context.destination;
  const scheduledTimes: number[] = [];
  const oscillators: OscillatorNode[] = [];

  for (let index = 0; index < count; index += 1) {
    const at = startTime + index * intervalSeconds;
    const oscillator = new OscillatorNode(context, {
      type: "sine",
      frequency: 2500,
    });
    const gain = new GainNode(context, { gain: 0.0001 });
    oscillator.connect(gain).connect(output);
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(0.32, at + 0.001);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.009);
    oscillator.start(at);
    oscillator.stop(at + 0.012);
    oscillator.addEventListener("ended", () => {
      oscillator.disconnect();
      gain.disconnect();
    });
    oscillators.push(oscillator);
    scheduledTimes.push(at);
  }

  return {
    scheduledTimes,
    cancel: () => {
      for (const oscillator of oscillators) {
        try {
          oscillator.stop();
        } catch {
          // The probe may already have ended.
        }
      }
    },
  };
}

export function deriveLoopbackLatency(
  scheduledTimes: number[],
  detectedOnsets: number[],
  metadata: { inputDeviceId: string; sampleRate: number },
): LatencyCalibration {
  const offsets = pairLatencyOffsets(scheduledTimes, detectedOnsets);
  if (offsets.length < Math.min(6, scheduledTimes.length)) {
    throw new Error("Not enough latency-probe clicks were detected");
  }
  const correctionMs = percentile(offsets, 0.5);
  const deviations = offsets.map((offset) => Math.abs(offset - correctionMs));
  const jitterMs = percentile(deviations, 0.5);
  if (jitterMs > 15) {
    throw new Error("Latency measurements varied too much; retry calibration");
  }
  return {
    correctionMs,
    jitterMs,
    source: "loopback",
    inputDeviceId: metadata.inputDeviceId,
    sampleRate: metadata.sampleRate,
    measuredAt: new Date().toISOString(),
  };
}

export function estimateBrowserLatency(
  context: Pick<AudioContext, "baseLatency" | "sampleRate"> & {
    outputLatency?: number;
  },
  trackSettings: Pick<MediaTrackSettings, "deviceId"> & { latency?: number },
): LatencyCalibration {
  const outputSeconds =
    context.outputLatency && context.outputLatency > 0
      ? context.outputLatency
      : context.baseLatency;
  const inputSeconds = trackSettings.latency ?? 0;
  return {
    correctionMs: (outputSeconds + inputSeconds) * 1000,
    jitterMs: 0,
    source: "browser-estimate",
    inputDeviceId: trackSettings.deviceId ?? "default",
    sampleRate: context.sampleRate,
    measuredAt: new Date().toISOString(),
  };
}

export function applyLatencyCorrection(
  observedContextTime: number,
  calibration: Pick<LatencyCalibration, "correctionMs">,
): number {
  return observedContextTime - calibration.correctionMs / 1000;
}

export function microphoneHeardMetronome(
  clickTimes: number[],
  envelopeEvents: EnvelopeObservation[],
  calibration: Pick<LatencyCalibration, "correctionMs">,
  toleranceMs = 25,
): boolean {
  const expectedArrival = clickTimes.map(
    (time) => time + calibration.correctionMs / 1000,
  );
  const matched = expectedArrival.filter((expected) =>
    envelopeEvents.some(
      (event) =>
        event.type === "onset" &&
        Math.abs(event.atContextTime - expected) * 1000 <= toleranceMs,
    ),
  ).length;
  return matched >= Math.max(2, Math.ceil(clickTimes.length / 2));
}

function pairLatencyOffsets(
  scheduledTimes: number[],
  detectedOnsets: number[],
): number[] {
  const remaining = [...detectedOnsets].sort((left, right) => left - right);
  const offsets: number[] = [];
  for (const scheduled of [...scheduledTimes].sort((left, right) => left - right)) {
    const index = remaining.findIndex((detected) => {
      const delay = detected - scheduled;
      return delay >= 0.005 && delay <= 0.3;
    });
    if (index === -1) continue;
    offsets.push((remaining[index] - scheduled) * 1000);
    remaining.splice(index, 1);
  }
  return offsets;
}

function percentile(values: number[], fraction: number): number {
  if (values.length === 0) throw new Error("Cannot measure an empty sample");
  const sorted = [...values].sort((left, right) => left - right);
  const position = clamp(fraction, 0, 1) * (sorted.length - 1);
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  const mix = position - lower;
  return sorted[lower] * (1 - mix) + sorted[upper] * mix;
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}
