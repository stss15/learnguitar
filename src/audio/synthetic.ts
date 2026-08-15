import { midiToFrequency } from "./music";
import type {
  AudioInputInfo,
  PcmChunk,
  PcmSource,
} from "./types";

export type SyntheticSegment =
  | { type: "silence"; durationMs: number }
  | {
      type: "noise";
      durationMs: number;
      gain?: number;
      seed?: number;
    }
  | {
      type: "tone";
      durationMs: number;
      midi?: number;
      frequency?: number;
      cents?: number;
      gain?: number;
      harmonics?: number[];
      attackMs?: number;
      releaseMs?: number;
      noiseSnrDb?: number;
      seed?: number;
    };

export interface SyntheticScript {
  sampleRate?: number;
  a4Hz?: number;
  segments: SyntheticSegment[];
}

export type SyntheticScenarioName =
  | "single-note"
  | "sequence"
  | "early"
  | "late"
  | "wrong-note"
  | "silence"
  | "noise"
  | "sustained"
  | "repeated-note";

export interface SyntheticScenarioOptions {
  targetMidi?: number;
  expectedAtMs?: number;
  timingOffsetMs?: number;
  noteDurationMs?: number;
  sampleRate?: number;
}

export function createSyntheticScenario(
  name: SyntheticScenarioName,
  options: SyntheticScenarioOptions = {},
): SyntheticScript {
  const targetMidi = options.targetMidi ?? 57;
  const expectedAtMs = options.expectedAtMs ?? 500;
  const durationMs = options.noteDurationMs ?? 500;
  const offset =
    options.timingOffsetMs ??
    (name === "early" ? -100 : name === "late" ? 100 : 0);
  const onsetMs = Math.max(0, expectedAtMs + offset);
  const lead: SyntheticSegment = { type: "silence", durationMs: onsetMs };
  const tail: SyntheticSegment = { type: "silence", durationMs: 300 };
  const tone = (midi: number, length = durationMs): SyntheticSegment => ({
    type: "tone",
    midi,
    durationMs: length,
  });

  switch (name) {
    case "silence":
      return {
        sampleRate: options.sampleRate,
        segments: [{ type: "silence", durationMs: 1500 }],
      };
    case "noise":
      return {
        sampleRate: options.sampleRate,
        segments: [{ type: "noise", durationMs: 1500, gain: 0.002 }],
      };
    case "wrong-note":
      return {
        sampleRate: options.sampleRate,
        segments: [lead, tone(targetMidi + 2), tail],
      };
    case "sustained":
      return {
        sampleRate: options.sampleRate,
        segments: [lead, tone(targetMidi, 1800), tail],
      };
    case "repeated-note":
      return {
        sampleRate: options.sampleRate,
        segments: [
          lead,
          tone(targetMidi, 350),
          { type: "silence", durationMs: 120 },
          tone(targetMidi, 350),
          tail,
        ],
      };
    case "sequence":
      return {
        sampleRate: options.sampleRate,
        segments: [
          lead,
          tone(targetMidi, 320),
          { type: "silence", durationMs: 100 },
          tone(targetMidi + 3, 320),
          { type: "silence", durationMs: 100 },
          tone(targetMidi + 5, 320),
          tail,
        ],
      };
    case "early":
    case "late":
    case "single-note":
      return {
        sampleRate: options.sampleRate,
        segments: [lead, tone(targetMidi), tail],
      };
  }
}

export function renderSyntheticScript(script: SyntheticScript): Float32Array {
  const sampleRate = script.sampleRate ?? 48_000;
  const a4Hz = script.a4Hz ?? 440;
  const rendered = script.segments.map((segment, index) =>
    renderSegment(segment, sampleRate, a4Hz, index + 1),
  );
  const totalLength = rendered.reduce((sum, samples) => sum + samples.length, 0);
  const output = new Float32Array(totalLength);
  let writeOffset = 0;
  for (const samples of rendered) {
    output.set(samples, writeOffset);
    writeOffset += samples.length;
  }
  return output;
}

export interface SyntheticPcmSourceOptions {
  script: SyntheticScript;
  chunkSize?: number;
  realTime?: boolean;
  startFrame?: number;
}

export class SyntheticPcmSource implements PcmSource {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running = false;

  constructor(private readonly options: SyntheticPcmSourceOptions) {}

  async start(
    emit: (chunk: PcmChunk) => void,
  ): Promise<AudioInputInfo> {
    await this.stop();
    const sampleRate = this.options.script.sampleRate ?? 48_000;
    const samples = renderSyntheticScript({
      ...this.options.script,
      sampleRate,
    });
    const chunkSize = this.options.chunkSize ?? 1024;
    const realTime = this.options.realTime ?? false;
    const startFrame = this.options.startFrame ?? 0;
    let offset = 0;
    this.running = true;

    const pump = () => {
      if (!this.running || offset >= samples.length) {
        this.running = false;
        this.timer = null;
        return;
      }
      const end = Math.min(samples.length, offset + chunkSize);
      const chunkSamples = samples.slice(offset, end);
      emit({
        samples: chunkSamples,
        startFrame: startFrame + offset,
        sampleRate,
      });
      offset = end;
      if (realTime) {
        this.timer = setTimeout(pump, (chunkSamples.length / sampleRate) * 1000);
      } else {
        this.timer = setTimeout(pump, 0);
      }
    };
    this.timer = setTimeout(pump, 0);

    return {
      deviceId: "synthetic",
      label: "Synthetic input",
      sampleRate,
      channelCount: 1,
      settings: {
        deviceId: "synthetic",
        sampleRate,
        channelCount: 1,
      },
    };
  }

  async stop(): Promise<void> {
    this.running = false;
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }
}

function renderSegment(
  segment: SyntheticSegment,
  sampleRate: number,
  a4Hz: number,
  fallbackSeed: number,
): Float32Array {
  const length = Math.max(0, Math.round((segment.durationMs / 1000) * sampleRate));
  const output = new Float32Array(length);
  if (segment.type === "silence") return output;

  const random = makeRandom(segment.seed ?? fallbackSeed);
  if (segment.type === "noise") {
    const gain = segment.gain ?? 0.002;
    for (let index = 0; index < output.length; index += 1) {
      output[index] = random() * gain;
    }
    return output;
  }

  const baseFrequency =
    segment.frequency ?? midiToFrequency(segment.midi ?? 57, a4Hz);
  const frequency = baseFrequency * 2 ** ((segment.cents ?? 0) / 1200);
  const harmonics = segment.harmonics ?? [1, 0.55, 0.3, 0.15];
  const harmonicPower = Math.sqrt(
    harmonics.reduce((sum, value) => sum + value * value, 0),
  );
  const gain = (segment.gain ?? 0.22) / Math.max(1, harmonicPower);
  const attackSamples = Math.max(
    1,
    Math.round(((segment.attackMs ?? 8) / 1000) * sampleRate),
  );
  const releaseSamples = Math.max(
    1,
    Math.round(((segment.releaseMs ?? 60) / 1000) * sampleRate),
  );
  const noiseGain =
    segment.noiseSnrDb === undefined
      ? 0
      : (segment.gain ?? 0.22) / 10 ** (segment.noiseSnrDb / 20);

  for (let index = 0; index < output.length; index += 1) {
    const attack = Math.min(1, index / attackSamples);
    const remaining = output.length - index;
    const release = Math.min(1, remaining / releaseSamples);
    const naturalDecay = Math.exp(-index / (sampleRate * 1.4));
    const envelope = attack * release * naturalDecay;
    let sample = 0;
    for (let harmonic = 0; harmonic < harmonics.length; harmonic += 1) {
      sample +=
        harmonics[harmonic] *
        Math.sin(
          (2 * Math.PI * frequency * (harmonic + 1) * index) / sampleRate,
        );
    }
    output[index] = envelope * gain * sample + random() * noiseGain;
  }
  return output;
}

function makeRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (1_664_525 * state + 1_013_904_223) >>> 0;
    return (state / 0x1_0000_0000) * 2 - 1;
  };
}
