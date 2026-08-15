import { midiToFrequency } from "./music";
import { DEFAULT_A4_HZ } from "./types";

export interface ReferenceToneOptions {
  durationSeconds?: number;
  startAt?: number;
  gain?: number;
  a4Hz?: number;
}

export interface ScheduledReferenceTone {
  midi: number;
  frequency: number;
  startAt: number;
  endAt: number;
  stop(): void;
}

export interface ReferenceSequenceOptions {
  stepSeconds: number;
  startAt?: number;
  noteDurationSeconds?: number;
  gain?: number;
  a4Hz?: number;
}

export interface ReferencePartial {
  frequency: number;
  amplitude: number;
  t60Seconds: number;
}

export const DEFAULT_REFERENCE_TONE_DURATION_SECONDS = 1.8;

const REFERENCE_HARMONICS = [
  1,
  0.68,
  0.42,
  0.3,
  0.2,
  0.14,
  0.1,
  0.07,
  0.05,
  0.04,
] as const;
const STRING_INHARMONICITY = 0.00005;
const FUNDAMENTAL_T60_SECONDS = 2.6;

export function buildReferencePartials(
  fundamental: number,
  sampleRate: number,
): ReferencePartial[] {
  return REFERENCE_HARMONICS.flatMap((amplitude, index) => {
    const harmonic = index + 1;
    const frequency =
      harmonic *
      fundamental *
      Math.sqrt(1 + STRING_INHARMONICITY * harmonic * harmonic);
    if (frequency > sampleRate * 0.45) return [];
    return [{
      frequency,
      amplitude,
      t60Seconds:
        FUNDAMENTAL_T60_SECONDS / Math.pow(harmonic, 0.55),
    }];
  });
}

function createPickNoiseBuffer(
  context: BaseAudioContext,
  seedFrequency: number,
): AudioBuffer {
  const duration = 0.008;
  const length = Math.ceil(duration * context.sampleRate);
  const buffer = context.createBuffer(1, length, context.sampleRate);
  const channel = buffer.getChannelData(0);
  let state = Math.floor(seedFrequency * 100) >>> 0;
  for (let index = 0; index < length; index += 1) {
    state = (Math.imul(1_664_525, state) + 1_013_904_223) >>> 0;
    const noise = (state / 0x1_0000_0000) * 2 - 1;
    channel[index] = noise * Math.exp(-(index / context.sampleRate) / 0.0016);
  }
  return buffer;
}

export class ReferenceTonePlayer {
  private readonly output: GainNode;
  private readonly activeStops = new Set<() => void>();

  constructor(
    readonly context: AudioContext,
    destination: AudioNode = context.destination,
  ) {
    this.output = context.createGain();
    this.output.gain.value = 1;
    this.output.connect(destination);
  }

  playMidi(
    midi: number,
    options: ReferenceToneOptions = {},
  ): ScheduledReferenceTone {
    const a4Hz = options.a4Hz ?? DEFAULT_A4_HZ;
    const frequency = midiToFrequency(midi, a4Hz);
    return this.playFrequency(frequency, { ...options, a4Hz }, midi);
  }

  playFrequency(
    frequency: number,
    options: ReferenceToneOptions = {},
    midi = 69 + 12 * Math.log2(frequency / (options.a4Hz ?? DEFAULT_A4_HZ)),
  ): ScheduledReferenceTone {
    if (!Number.isFinite(frequency) || frequency <= 0) {
      throw new RangeError("Reference frequency must be positive and finite");
    }
    const startAt = options.startAt ?? this.context.currentTime + 0.02;
    const duration =
      options.durationSeconds ?? DEFAULT_REFERENCE_TONE_DURATION_SECONDS;
    if (!Number.isFinite(duration) || duration <= 0) {
      throw new RangeError("Reference-tone duration must be positive");
    }
    const endAt = startAt + duration;
    const overallGain = options.gain ?? 0.25;
    const partials = buildReferencePartials(
      frequency,
      this.context.sampleRate,
    );
    const oscillators: OscillatorNode[] = [];
    const sources: AudioScheduledSourceNode[] = [];
    const amplitudeNodes: GainNode[] = [];
    const connectedNodes: AudioNode[] = [];
    let stopped = false;

    const toneBus = this.context.createGain();
    const lowPass = this.context.createBiquadFilter();
    lowPass.type = "lowpass";
    lowPass.Q.value = 0.7;
    const safeMaximum = this.context.sampleRate * 0.45;
    const filterStart = Math.min(safeMaximum, Math.max(3500, 6 * frequency));
    const filterEnd = Math.min(safeMaximum, Math.max(700, 2 * frequency));
    lowPass.frequency.setValueAtTime(filterStart, startAt);
    lowPass.frequency.exponentialRampToValueAtTime(
      Math.max(1, filterEnd),
      startAt + Math.min(1.2, duration * 0.75),
    );
    toneBus.connect(lowPass).connect(this.output);
    connectedNodes.push(toneBus, lowPass);

    for (const partial of partials) {
      const oscillator = this.context.createOscillator();
      oscillator.type = "sine";
      oscillator.frequency.value = partial.frequency;
      const gain = this.context.createGain();
      gain.gain.value = 0;
      oscillator.connect(gain).connect(toneBus);
      const peak = Math.max(0.0001, overallGain * partial.amplitude);
      const attackEnd = startAt + Math.min(0.004, duration * 0.1);
      const fadeDuration = Math.min(0.04, duration * 0.2);
      const fadeStart = Math.max(attackEnd, endAt - fadeDuration);
      const timeConstant = partial.t60Seconds / 6.9;
      gain.gain.setValueAtTime(0, startAt);
      gain.gain.linearRampToValueAtTime(peak, attackEnd);
      if (fadeStart > attackEnd) {
        gain.gain.setTargetAtTime(0.0001, attackEnd, timeConstant);
        const valueAtFade =
          0.0001 +
          (peak - 0.0001) *
            Math.exp(-(fadeStart - attackEnd) / timeConstant);
        gain.gain.setValueAtTime(Math.max(0.0001, valueAtFade), fadeStart);
      }
      gain.gain.exponentialRampToValueAtTime(0.0001, endAt);
      oscillator.start(startAt);
      oscillator.stop(endAt + 0.01);
      oscillators.push(oscillator);
      sources.push(oscillator);
      amplitudeNodes.push(gain);
      connectedNodes.push(gain);
    }

    const pickSource = this.context.createBufferSource();
    const pickFilter = this.context.createBiquadFilter();
    const pickGain = this.context.createGain();
    pickSource.buffer = createPickNoiseBuffer(this.context, frequency);
    pickFilter.type = "bandpass";
    pickFilter.frequency.value = Math.min(safeMaximum, 2500);
    pickFilter.Q.value = 1.2;
    pickGain.gain.value = overallGain * 0.15;
    pickSource.connect(pickFilter).connect(pickGain).connect(toneBus);
    pickSource.start(startAt);
    pickSource.stop(startAt + 0.009);
    sources.push(pickSource);
    amplitudeNodes.push(pickGain);
    connectedNodes.push(pickFilter, pickGain);

    const stop = () => {
      if (stopped) return;
      stopped = true;
      const now = this.context.currentTime;
      for (const gain of amplitudeNodes) {
        gain.gain.cancelScheduledValues(now);
        gain.gain.setTargetAtTime(0.0001, now, 0.008);
      }
      for (const source of sources) {
        try {
          source.stop(now + 0.04);
        } catch {
          // The scheduled source may already have ended.
        }
      }
      this.activeStops.delete(stop);
    };
    this.activeStops.add(stop);
    oscillators[0]?.addEventListener("ended", () => {
      for (const source of sources) source.disconnect();
      for (const node of connectedNodes) node.disconnect();
      this.activeStops.delete(stop);
    });

    return { midi, frequency, startAt, endAt, stop };
  }

  playSequence(
    midiNotes: number[],
    options: ReferenceSequenceOptions,
  ): ScheduledReferenceTone[] {
    if (
      !Number.isFinite(options.stepSeconds) ||
      options.stepSeconds <= 0
    ) {
      throw new RangeError("Reference sequence speed must be positive");
    }
    const startAt = options.startAt ?? this.context.currentTime + 0.1;
    const duration =
      options.noteDurationSeconds ?? Math.min(0.9, options.stepSeconds * 0.82);
    return midiNotes.map((midi, index) =>
      this.playMidi(midi, {
        durationSeconds: duration,
        startAt: startAt + index * options.stepSeconds,
        gain: options.gain,
        a4Hz: options.a4Hz,
      }),
    );
  }

  stopAll(): void {
    for (const stop of [...this.activeStops]) stop();
  }

  dispose(): void {
    this.stopAll();
    this.output.disconnect();
  }
}
