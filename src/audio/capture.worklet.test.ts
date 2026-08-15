import { afterEach, describe, expect, it, vi } from "vitest";

interface CapturedMessage {
  type: "pcm";
  chunk: {
    samples: Float32Array;
    startFrame: number;
    sampleRate: number;
  };
}

interface CaptureProcessor {
  process(inputs: Float32Array[][]): boolean;
}

describe("guitar PCM capture worklet", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("continues posting full batches after transferring each buffer", async () => {
    const messages: CapturedMessage[] = [];
    let Processor: (new (options?: unknown) => CaptureProcessor) | undefined;

    class TestAudioWorkletProcessor {
      readonly port = {
        postMessage(message: CapturedMessage, transfer: Transferable[]) {
          messages.push(structuredClone(message, { transfer }));
        },
      };
    }

    vi.stubGlobal("AudioWorkletProcessor", TestAudioWorkletProcessor);
    vi.stubGlobal("currentFrame", 0);
    vi.stubGlobal("sampleRate", 48_000);
    vi.stubGlobal(
      "registerProcessor",
      (
        name: string,
        constructor: new (options?: unknown) => CaptureProcessor,
      ) => {
        expect(name).toBe("guitar-pcm-capture");
        Processor = constructor;
      },
    );

    await import("./capture.worklet");
    if (!Processor) throw new Error("Capture processor was not registered");

    const processor = new Processor({
      processorOptions: { batchSize: 128 },
    });
    const quantum = new Float32Array(128).fill(0.25);

    expect(processor.process([[quantum]])).toBe(true);
    expect(processor.process([[quantum]])).toBe(true);

    expect(messages).toHaveLength(2);
    expect(messages.map((message) => message.chunk.samples.length)).toEqual([
      128,
      128,
    ]);
    expect(messages[1].chunk.samples[0]).toBeCloseTo(0.25);
  });
});
