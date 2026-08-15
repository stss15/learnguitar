export const DEFAULT_OUTPUT_VOLUME = 0.85;

interface OutputBus {
  input: GainNode;
  limiter: DynamicsCompressorNode;
}

const outputBuses = new WeakMap<BaseAudioContext, OutputBus>();

function clampVolume(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_OUTPUT_VOLUME;
  return Math.min(1, Math.max(0, value));
}

function createOutputBus(context: BaseAudioContext, volume: number): OutputBus {
  const input = context.createGain();
  const limiter = context.createDynamicsCompressor();

  input.gain.value = clampVolume(volume);
  limiter.threshold.value = -3;
  limiter.knee.value = 0;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.003;
  limiter.release.value = 0.08;

  input.connect(limiter);
  limiter.connect(context.destination);
  return { input, limiter };
}

/**
 * Return the single protected output path for an audio context.
 * All app-generated sound shares this gain and peak limiter.
 */
export function getOutputBus(
  context: BaseAudioContext,
  volume = DEFAULT_OUTPUT_VOLUME,
): GainNode {
  const existing = outputBuses.get(context);
  if (existing) {
    setOutputVolume(context, volume);
    return existing.input;
  }

  const created = createOutputBus(context, volume);
  outputBuses.set(context, created);
  return created.input;
}

/** Smooth volume changes so moving the Settings control cannot create a click. */
export function setOutputVolume(
  context: BaseAudioContext,
  volume: number,
): void {
  const bus = outputBuses.get(context) ?? createOutputBus(context, volume);
  if (!outputBuses.has(context)) outputBuses.set(context, bus);

  const now = context.currentTime;
  const gain = bus.input.gain;
  if (typeof gain.cancelAndHoldAtTime === "function") {
    gain.cancelAndHoldAtTime(now);
  } else {
    const currentValue = gain.value;
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(currentValue, now);
  }
  gain.setTargetAtTime(clampVolume(volume), now, 0.02);
}
