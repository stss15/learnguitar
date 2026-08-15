import { afterEach, describe, expect, it, vi } from "vitest";
import { AudioEngine, type AudioEngineSnapshot } from "./audioEngine";

describe("audio engine startup and visibility lifecycle", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    setDocumentHidden(false);
  });

  it("faults instead of hanging when the analysis worker never becomes ready", async () => {
    vi.useFakeTimers();
    const context = createContext();
    const worker = createWorker();
    const engine = new AudioEngine({
      contextFactory: () => context,
      workerFactory: () => worker,
    });

    const start = expect(engine.startMicrophone()).rejects.toMatchObject({
      name: "AudioInputError",
      fault: { code: "worklet-failed" },
    });
    await vi.advanceTimersByTimeAsync(5_000);

    await start;
    expect(engine.getSnapshot()).toMatchObject({
      state: "faulted",
      fault: {
        code: "worklet-failed",
        message: expect.stringContaining("within 5 seconds"),
      },
    });
    expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it("puts unexpected startup errors into the public fault snapshot", async () => {
    const engine = new AudioEngine({
      contextFactory: () => {
        throw new Error("Audio context creation failed");
      },
    });

    await expect(engine.startMicrophone()).rejects.toMatchObject({
      name: "AudioInputError",
      message: "Audio context creation failed",
    });
    expect(engine.getSnapshot()).toMatchObject({
      state: "faulted",
      fault: {
        code: "unknown",
        message: "Audio context creation failed",
      },
    });
  });

  it("resumes capture that the engine paused when the tab becomes visible", async () => {
    const context = createContext();
    const engine = new AudioEngine();
    const internal = engine as unknown as {
      context: AudioContext;
      snapshot: AudioEngineSnapshot;
      handleVisibilityChange(): void;
    };
    internal.context = context;
    internal.snapshot = {
      state: "running",
      input: null,
      latestEvent: null,
      fault: null,
    };

    setDocumentHidden(true);
    internal.handleVisibilityChange();
    await vi.waitFor(() => expect(engine.getSnapshot().state).toBe("paused"));

    setDocumentHidden(false);
    internal.handleVisibilityChange();
    await vi.waitFor(() => expect(engine.getSnapshot().state).toBe("running"));

    expect(context.suspend).toHaveBeenCalledOnce();
    expect(context.resume).toHaveBeenCalledOnce();
  });
});

function createContext(): AudioContext {
  const context = {
    state: "running" as AudioContextState,
    sampleRate: 48_000,
    suspend: vi.fn(async () => {
      context.state = "suspended";
    }),
    resume: vi.fn(async () => {
      context.state = "running";
    }),
    close: vi.fn(async () => {
      context.state = "closed";
    }),
  };
  return context as unknown as AudioContext;
}

function createWorker(): Worker {
  return {
    onmessage: null,
    onerror: null,
    postMessage: vi.fn(),
    terminate: vi.fn(),
  } as unknown as Worker;
}

function setDocumentHidden(hidden: boolean): void {
  Object.defineProperty(document, "hidden", {
    configurable: true,
    value: hidden,
  });
}
