import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_OUTPUT_VOLUME,
  getOutputBus,
  setOutputVolume,
} from "./outputBus";

function audioParam(initial = 0) {
  return {
    value: initial,
    cancelAndHoldAtTime: vi.fn(),
    cancelScheduledValues: vi.fn(),
    setValueAtTime: vi.fn(),
    setTargetAtTime: vi.fn(),
  };
}

function outputContext() {
  const input = {
    gain: audioParam(),
    connect: vi.fn(),
  };
  const limiter = {
    threshold: audioParam(),
    knee: audioParam(),
    ratio: audioParam(),
    attack: audioParam(),
    release: audioParam(),
    connect: vi.fn(),
  };
  const destination = {};
  const context = {
    currentTime: 12.5,
    destination,
    createGain: vi.fn(() => input),
    createDynamicsCompressor: vi.fn(() => limiter),
  } as unknown as BaseAudioContext;
  return { context, destination, input, limiter };
}

describe("shared output bus", () => {
  it("creates one gain-to-limiter path per audio context", () => {
    const { context, destination, input, limiter } = outputContext();

    const first = getOutputBus(context);
    const second = getOutputBus(context, 0.7);

    expect(first).toBe(second);
    expect(context.createGain).toHaveBeenCalledTimes(1);
    expect(context.createDynamicsCompressor).toHaveBeenCalledTimes(1);
    expect(input.gain.value).toBe(DEFAULT_OUTPUT_VOLUME);
    expect(input.connect).toHaveBeenCalledWith(limiter);
    expect(limiter.connect).toHaveBeenCalledWith(destination);
    expect(limiter.threshold.value).toBe(-3);
    expect(limiter.ratio.value).toBe(20);
    expect(input.gain.setTargetAtTime).toHaveBeenLastCalledWith(0.7, 12.5, 0.02);
  });

  it("smooths and clamps live volume changes", () => {
    const { context, input } = outputContext();
    getOutputBus(context, 0.5);

    setOutputVolume(context, 2);

    expect(input.gain.cancelAndHoldAtTime).toHaveBeenCalledWith(12.5);
    expect(input.gain.setTargetAtTime).toHaveBeenLastCalledWith(1, 12.5, 0.02);
  });
});
