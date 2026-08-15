interface AudioWorkletProcessorLike {
  readonly port: MessagePort;
}

declare const AudioWorkletProcessor: {
  new (options?: unknown): AudioWorkletProcessorLike;
};
declare const currentFrame: number;
declare const sampleRate: number;
declare function registerProcessor(
  name: string,
  processor: typeof GuitarPcmCaptureProcessor,
): void;

interface CaptureProcessorOptions {
  processorOptions?: { batchSize?: number };
}

class GuitarPcmCaptureProcessor extends AudioWorkletProcessor {
  private buffer: Float32Array;
  private fill = 0;
  private batchStartFrame = 0;

  constructor(options?: CaptureProcessorOptions) {
    super(options);
    const requested = options?.processorOptions?.batchSize ?? 1024;
    const batchSize =
      Number.isInteger(requested) && requested >= 128 ? requested : 1024;
    this.buffer = new Float32Array(batchSize);
  }

  process(inputs: Float32Array[][]): boolean {
    const channels = inputs[0];
    if (!channels || channels.length === 0) return true;
    const frameCount = channels[0]?.length ?? 0;

    for (let frameOffset = 0; frameOffset < frameCount; frameOffset += 1) {
      if (this.fill === 0) {
        this.batchStartFrame = currentFrame + frameOffset;
      }
      let sample = 0;
      for (const channel of channels) sample += channel[frameOffset] ?? 0;
      this.buffer[this.fill] = sample / channels.length;
      this.fill += 1;

      if (this.fill === this.buffer.length) {
        const completed = this.buffer;
        // Transferring the buffer detaches `completed`, including its length.
        // Capture the allocation size before posting so capture can continue.
        const batchSize = completed.length;
        this.port.postMessage(
          {
            type: "pcm",
            chunk: {
              samples: completed,
              startFrame: this.batchStartFrame,
              sampleRate,
            },
          },
          [completed.buffer],
        );
        this.buffer = new Float32Array(batchSize);
        this.fill = 0;
      }
    }
    return true;
  }
}

registerProcessor("guitar-pcm-capture", GuitarPcmCaptureProcessor);

export {};
