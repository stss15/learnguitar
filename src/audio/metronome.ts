export interface MetronomeOptions {
  bpm: number;
  notesPerBeat?: number;
  beatsPerBar?: number;
  countInBeats?: number;
  startAt?: number;
  totalTicks?: number;
}

export interface ScheduledBeat {
  tick: number;
  beat: number;
  subdivision: number;
  atContextTime: number;
  accent: boolean;
  countIn: boolean;
}

interface ScheduleCursor {
  tick: number;
  atContextTime: number;
}

const CLICK_DURATION_SECONDS = 0.06;
const LATE_TICK_TOLERANCE_SECONDS = 0.05;

export function describeMetronomeTick(
  tick: number,
  atContextTime: number,
  notesPerBeat: number,
  beatsPerBar: number,
  countInBeats: number,
): ScheduledBeat {
  const subdivision = tick % notesPerBeat;
  const beat = Math.floor(tick / notesPerBeat);
  const countIn = beat < countInBeats;
  const phaseBeat = countIn ? beat : beat - countInBeats;
  const accent = subdivision === 0 && phaseBeat % beatsPerBar === 0;
  return { tick, beat, subdivision, atContextTime, accent, countIn };
}

export function recoverLateSchedule(
  cursor: ScheduleCursor,
  now: number,
  stepSeconds: number,
): ScheduleCursor {
  if (cursor.atContextTime >= now - LATE_TICK_TOLERANCE_SECONDS) {
    return cursor;
  }
  const missedTicks = Math.ceil((now - cursor.atContextTime) / stepSeconds);
  return {
    tick: cursor.tick + missedTicks,
    atContextTime: cursor.atContextTime + missedTicks * stepSeconds,
  };
}

export function renderMetronomeClick(
  sampleRate: number,
  frequency: number,
  trim = 1,
): Float32Array {
  const length = Math.ceil(CLICK_DURATION_SECONDS * sampleRate);
  const samples = new Float32Array(length);
  const bodyTau = 0.012;
  const noiseTau = 0.0016;
  const fadeDuration = 0.004;
  const fadeStart = CLICK_DURATION_SECONDS - fadeDuration;
  let randomState = Math.floor(frequency) >>> 0;
  let peak = 0;

  for (let index = 0; index < length; index += 1) {
    randomState =
      (Math.imul(1_664_525, randomState) + 1_013_904_223) >>> 0;
    const noise = (randomState / 0x1_0000_0000) * 2 - 1;
    const time = index / sampleRate;
    const body =
      Math.exp(-time / bodyTau) *
      Math.sin(2 * Math.PI * frequency * time);
    const overtone =
      Math.exp(-time / (bodyTau * 0.6)) *
      Math.sin(2 * Math.PI * frequency * 2.02 * time);
    const transient = Math.exp(-time / noiseTau) * noise;
    const fade =
      time < fadeStart
        ? 1
        : 0.5 *
          (1 + Math.cos((Math.PI * (time - fadeStart)) / fadeDuration));
    const value =
      fade * (0.62 * body + 0.24 * overtone + 0.3 * transient);
    samples[index] = value;
    peak = Math.max(peak, Math.abs(value));
  }

  const scale = peak > 0 ? Math.min(1, Math.max(0, trim)) / peak : 0;
  for (let index = 0; index < samples.length; index += 1) {
    samples[index] *= scale;
  }
  return samples;
}

export class MetronomeScheduler {
  private readonly output: GainNode;
  private readonly normalClick: AudioBuffer;
  private readonly accentClick: AudioBuffer;
  private readonly listeners = new Set<(beat: ScheduledBeat) => void>();
  private readonly scheduledSources = new Map<
    AudioBufferSourceNode,
    { tick: number; atContextTime: number }
  >();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private options: Required<
    Pick<
      MetronomeOptions,
      "bpm" | "notesPerBeat" | "beatsPerBar" | "countInBeats"
    >
  > &
    Pick<MetronomeOptions, "totalTicks"> = {
      bpm: 100,
      notesPerBeat: 1,
      beatsPerBar: 4,
      countInBeats: 0,
    };
  private nextTickTime = 0;
  private nextTick = 0;
  private running = false;

  readonly lookaheadMs = 25;
  readonly scheduleAheadSeconds = 0.25;

  constructor(
    readonly context: AudioContext,
    destination: AudioNode = context.destination,
  ) {
    this.output = context.createGain();
    this.output.gain.value = 1;
    this.output.connect(destination);
    this.normalClick = createClickBuffer(context, 2000, 0.62);
    this.accentClick = createClickBuffer(context, 3150, 1);
  }

  subscribe(listener: (beat: ScheduledBeat) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  start(options: MetronomeOptions): void {
    validateOptions(options);
    this.stop();
    this.options = {
      bpm: options.bpm,
      notesPerBeat: options.notesPerBeat ?? 1,
      beatsPerBar: options.beatsPerBar ?? 4,
      countInBeats: options.countInBeats ?? 0,
      totalTicks: options.totalTicks,
    };
    this.nextTick = 0;
    this.nextTickTime =
      options.startAt ?? this.context.currentTime + this.scheduleAheadSeconds;
    this.running = true;
    this.schedule();
  }

  pause(): void {
    if (!this.running) return;
    this.running = false;
    this.clearTimer();
    const firstCancelledTick = this.cancelScheduledSources();
    if (firstCancelledTick !== undefined) {
      this.nextTick = Math.min(this.nextTick, firstCancelledTick);
    }
  }

  resume(): void {
    if (this.running) return;
    this.nextTickTime = this.context.currentTime + this.scheduleAheadSeconds;
    this.running = true;
    this.schedule();
  }

  stop(): void {
    this.running = false;
    this.clearTimer();
    this.cancelScheduledSources();
    this.nextTick = 0;
  }

  dispose(): void {
    this.stop();
    this.listeners.clear();
    this.output.disconnect();
  }

  private schedule = (): void => {
    if (!this.running) return;
    const now = this.context.currentTime;
    const stepSeconds = 60 / this.options.bpm / this.options.notesPerBeat;
    const recovered = recoverLateSchedule(
      { tick: this.nextTick, atContextTime: this.nextTickTime },
      now,
      stepSeconds,
    );
    this.nextTick = recovered.tick;
    this.nextTickTime = recovered.atContextTime;
    const horizon = now + this.scheduleAheadSeconds;
    while (this.running && this.nextTickTime < horizon) {
      if (
        this.options.totalTicks !== undefined &&
        this.nextTick >= this.options.totalTicks
      ) {
        this.running = false;
        break;
      }
      this.scheduleTick(this.nextTick, this.nextTickTime);
      this.nextTick += 1;
      this.nextTickTime += stepSeconds;
    }
    if (this.running) {
      this.timer = setTimeout(this.schedule, this.lookaheadMs);
    }
  };

  private scheduleTick(tick: number, atContextTime: number): void {
    const event = describeMetronomeTick(
      tick,
      atContextTime,
      this.options.notesPerBeat,
      this.options.beatsPerBar,
      this.options.countInBeats,
    );
    const source = new AudioBufferSourceNode(this.context, {
      buffer: event.accent ? this.accentClick : this.normalClick,
    });
    source.connect(this.output);
    source.addEventListener("ended", () => {
      this.scheduledSources.delete(source);
      source.disconnect();
    });
    this.scheduledSources.set(source, { tick, atContextTime });
    source.start(atContextTime);

    for (const listener of this.listeners) listener(event);
  }

  private clearTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  private cancelScheduledSources(): number | undefined {
    let firstCancelledTick: number | undefined;
    for (const [source, scheduled] of this.scheduledSources) {
      if (scheduled.atContextTime >= this.context.currentTime) {
        firstCancelledTick = Math.min(
          firstCancelledTick ?? scheduled.tick,
          scheduled.tick,
        );
      }
      try {
        source.stop();
      } catch {
        // It may have already ended between scheduling and cancellation.
      }
    }
    this.scheduledSources.clear();
    return firstCancelledTick;
  }
}

function createClickBuffer(
  context: BaseAudioContext,
  frequency: number,
  trim: number,
): AudioBuffer {
  const samples = renderMetronomeClick(context.sampleRate, frequency, trim);
  const buffer = context.createBuffer(1, samples.length, context.sampleRate);
  buffer.getChannelData(0).set(samples);
  return buffer;
}

function validateOptions(options: MetronomeOptions): void {
  if (!Number.isFinite(options.bpm) || options.bpm < 20 || options.bpm > 400) {
    throw new RangeError("Metronome BPM must be between 20 and 400");
  }
  const notesPerBeat = options.notesPerBeat ?? 1;
  const beatsPerBar = options.beatsPerBar ?? 4;
  if (!Number.isInteger(notesPerBeat) || notesPerBeat < 1 || notesPerBeat > 8) {
    throw new RangeError("Notes per beat must be an integer from 1 to 8");
  }
  if (!Number.isInteger(beatsPerBar) || beatsPerBar < 1 || beatsPerBar > 16) {
    throw new RangeError("Beats per bar must be an integer from 1 to 16");
  }
}
