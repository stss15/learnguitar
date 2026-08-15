import analysisWorkerUrl from "./analysis.worker.ts?worker&url";
import { AudioInputError, MicrophonePcmSource } from "./microphone";
import {
  DEFAULT_PITCH_ANALYSIS_CONFIG,
  type AnalysisWorkerInboundMessage,
  type AnalysisWorkerOutboundMessage,
  type AudioAnalysisEvent,
  type AudioEngineState,
  type AudioInputFault,
  type AudioInputInfo,
  type AudioInputOptions,
  type PcmSource,
  type PitchAnalysisConfig,
} from "./types";

const WORKER_READY_TIMEOUT_MS = 5_000;

export interface AudioEngineSnapshot {
  state: AudioEngineState;
  input: AudioInputInfo | null;
  latestEvent: AudioAnalysisEvent | null;
  fault: AudioInputFault | null;
}

export interface AudioEngineOptions {
  analysis?: Partial<PitchAnalysisConfig>;
  contextFactory?: () => AudioContext;
  workerFactory?: () => Worker;
}

export class AudioEngine {
  private context: AudioContext | null = null;
  private source: PcmSource | null = null;
  private microphone: MicrophonePcmSource | null = null;
  private worker: Worker | null = null;
  private sourceFaultUnsubscribe: (() => void) | null = null;
  private sourceDeviceUnsubscribe: (() => void) | null = null;
  private workerReadyResolver: (() => void) | null = null;
  private workerReadyRejecter: ((reason: unknown) => void) | null = null;
  private workerReadyTimer: ReturnType<typeof setTimeout> | null = null;
  private pausedForVisibility = false;
  private manualPauseRequested = false;
  private operationId = 0;
  private listeners = new Set<(snapshot: AudioEngineSnapshot) => void>();
  private eventListeners = new Set<(event: AudioAnalysisEvent) => void>();
  private deviceChangeListeners = new Set<() => void>();
  private config: PitchAnalysisConfig;
  private snapshot: AudioEngineSnapshot = {
    state: "idle",
    input: null,
    latestEvent: null,
    fault: null,
  };

  constructor(private readonly options: AudioEngineOptions = {}) {
    this.config = {
      ...DEFAULT_PITCH_ANALYSIS_CONFIG,
      ...options.analysis,
    };
  }

  getSnapshot = (): AudioEngineSnapshot => this.snapshot;

  getAudioContext(): AudioContext | null {
    return this.context;
  }

  subscribe(listener: (snapshot: AudioEngineSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  subscribeEvents(listener: (event: AudioAnalysisEvent) => void): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  subscribeDeviceChange(listener: () => void): () => void {
    this.deviceChangeListeners.add(listener);
    return () => this.deviceChangeListeners.delete(listener);
  }

  async startMicrophone(
    inputOptions: AudioInputOptions = {},
  ): Promise<AudioInputInfo> {
    await this.stopSourceOnly();
    const operationId = ++this.operationId;
    this.updateSnapshot({
      state: "requesting-permission",
      fault: null,
      input: null,
    });
    try {
      const context = this.ensureContext();
      if (context.state === "suspended") await context.resume();
      await this.ensureWorker(context.sampleRate);

      const microphone = new MicrophonePcmSource(context);
      this.microphone = microphone;
      this.source = microphone;
      this.sourceFaultUnsubscribe = microphone.subscribeFault((fault) =>
        this.handleFault(fault),
      );
      this.sourceDeviceUnsubscribe = microphone.subscribeDeviceChange(() => {
        for (const listener of this.deviceChangeListeners) listener();
      });

      const input = await microphone.start(
        (chunk) => this.forwardChunk(chunk),
        inputOptions,
      );
      if (operationId !== this.operationId) {
        await microphone.stop();
        throw new AudioInputError({
          code: "device-unavailable",
          message: "Microphone startup was cancelled.",
          recoverable: true,
        });
      }
      this.pausedForVisibility = false;
      this.manualPauseRequested = false;
      this.updateSnapshot({ state: "running", input, fault: null });
      this.attachVisibilityListener();
      return input;
    } catch (error) {
      if (operationId !== this.operationId) throw error;
      const fault = startupFault(
        error,
        "The microphone could not be started.",
      );
      if (this.snapshot.fault !== fault) {
        this.handleFault(fault);
      }
      await this.stopSourceOnly();
      throw error instanceof AudioInputError
        ? error
        : new AudioInputError(fault);
    }
  }

  async startSource(
    source: PcmSource,
    sampleRate: number,
    inputOptions: AudioInputOptions = {},
  ): Promise<AudioInputInfo> {
    await this.stopSourceOnly();
    const operationId = ++this.operationId;
    this.updateSnapshot({ state: "requesting-permission", fault: null });
    try {
      await this.ensureWorker(sampleRate);
      this.source = source;
      const input = await source.start(
        (chunk) => this.forwardChunk(chunk),
        inputOptions,
      );
      if (operationId !== this.operationId) {
        await source.stop();
        throw new AudioInputError({
          code: "device-unavailable",
          message: "Audio input startup was cancelled.",
          recoverable: true,
        });
      }
      this.manualPauseRequested = false;
      this.updateSnapshot({ state: "running", input, fault: null });
      return input;
    } catch (error) {
      if (operationId !== this.operationId) throw error;
      const fault = startupFault(error, "Audio input could not be started.");
      if (this.snapshot.fault !== fault) this.handleFault(fault);
      await this.stopSourceOnly();
      throw error instanceof AudioInputError
        ? error
        : new AudioInputError(fault);
    }
  }

  configure(config: Partial<PitchAnalysisConfig>): void {
    this.config = { ...this.config, ...config };
    this.postToWorker({ type: "configure", config });
  }

  resetAnalysis(): void {
    this.postToWorker({ type: "reset" });
  }

  async pause(): Promise<void> {
    this.manualPauseRequested = true;
    this.pausedForVisibility = false;
    await this.pauseInternal();
  }

  private async pauseInternal(): Promise<void> {
    if (this.snapshot.state !== "running") return;
    if (this.context?.state === "running") await this.context.suspend();
    this.updateSnapshot({ state: "paused" });
  }

  async resume(): Promise<void> {
    if (this.snapshot.state !== "paused") return;
    if (this.context?.state === "suspended") await this.context.resume();
    this.pausedForVisibility = false;
    this.manualPauseRequested = false;
    this.resetAnalysis();
    this.updateSnapshot({ state: "running" });
  }

  async stop(): Promise<void> {
    this.operationId += 1;
    this.pausedForVisibility = false;
    this.manualPauseRequested = false;
    await this.stopSourceOnly();
    this.detachVisibilityListener();
    this.rejectWorkerReady(new Error("Audio analysis startup was cancelled."));
    this.worker?.terminate();
    this.worker = null;
    if (this.context && this.context.state !== "closed") {
      await this.context.close();
    }
    this.context = null;
    this.updateSnapshot({
      state: "idle",
      input: null,
      latestEvent: null,
      fault: null,
    });
  }

  private ensureContext(): AudioContext {
    if (this.context && this.context.state !== "closed") return this.context;
    if (this.options.contextFactory) {
      this.context = this.options.contextFactory();
      return this.context;
    }
    const ContextConstructor = (
      globalThis as typeof globalThis & {
        webkitAudioContext?: typeof AudioContext;
      }
    ).AudioContext ??
      (
        globalThis as typeof globalThis & {
          webkitAudioContext?: typeof AudioContext;
        }
      ).webkitAudioContext;
    if (!ContextConstructor) {
      throw new Error("This browser does not support the Web Audio API");
    }
    this.context = new ContextConstructor({ latencyHint: "interactive" });
    return this.context;
  }

  private async ensureWorker(sampleRate: number): Promise<void> {
    const worker =
      this.worker ??
      (this.options.workerFactory
        ? this.options.workerFactory()
        : createAnalysisWorker());
    if (!this.worker) {
      this.worker = worker;
      worker.onmessage = (
        event: MessageEvent<AnalysisWorkerOutboundMessage>,
      ) => this.handleWorkerMessage(event.data);
      worker.onerror = (event) => {
        const fault: AudioInputFault = {
          code: "worklet-failed",
          message: event.message || "Audio analysis stopped unexpectedly.",
          recoverable: true,
          cause: event,
        };
        this.rejectWorkerReady(new AudioInputError(fault));
        if (this.worker === worker) {
          worker.terminate();
          this.worker = null;
        }
        this.handleFault(fault);
      };
    }

    this.rejectWorkerReady(
      new Error("A newer audio analysis startup replaced this one."),
    );
    const ready = new Promise<void>((resolve, reject) => {
      this.workerReadyResolver = resolve;
      this.workerReadyRejecter = reject;
    });
    this.workerReadyTimer = setTimeout(() => {
      const fault: AudioInputFault = {
        code: "worklet-failed",
        message:
          "Audio analysis did not start within 5 seconds. Reload Fretline and try again.",
        recoverable: true,
      };
      this.rejectWorkerReady(new AudioInputError(fault));
      if (this.worker === worker) {
        worker.terminate();
        this.worker = null;
      }
      this.handleFault(fault);
    }, WORKER_READY_TIMEOUT_MS);
    try {
      worker.postMessage({
        type: "initialise",
        sampleRate,
        config: this.config,
      } satisfies AnalysisWorkerInboundMessage);
    } catch (error) {
      this.rejectWorkerReady(error);
      await ready.catch(() => undefined);
      if (this.worker === worker) {
        worker.terminate();
        this.worker = null;
      }
      throw error;
    }
    await ready;
  }

  private forwardChunk(chunk: {
    samples: Float32Array;
    startFrame: number;
    sampleRate: number;
  }): void {
    if (!this.worker) return;
    const message: AnalysisWorkerInboundMessage = { type: "chunk", chunk };
    this.worker.postMessage(message, [chunk.samples.buffer as ArrayBuffer]);
  }

  private postToWorker(message: AnalysisWorkerInboundMessage): void {
    this.worker?.postMessage(message);
  }

  private handleWorkerMessage(message: AnalysisWorkerOutboundMessage): void {
    if (message.type === "ready") {
      this.resolveWorkerReady();
      return;
    }
    if (message.type === "error") {
      const fault: AudioInputFault = {
        code: "worklet-failed",
        message: message.message,
        recoverable: true,
      };
      this.rejectWorkerReady(new AudioInputError(fault));
      this.handleFault(fault);
      return;
    }
    this.emitEvent(message.event);
  }

  private emitEvent(event: AudioAnalysisEvent): void {
    this.updateSnapshot({ latestEvent: event });
    for (const listener of this.eventListeners) listener(event);
  }

  private handleFault(fault: AudioInputFault): void {
    this.emitEvent({ type: "fault", fault });
    this.updateSnapshot({ state: "faulted", fault });
    if (this.context?.state === "running") {
      void this.context.suspend();
    }
  }

  private async stopSourceOnly(): Promise<void> {
    this.sourceFaultUnsubscribe?.();
    this.sourceFaultUnsubscribe = null;
    this.sourceDeviceUnsubscribe?.();
    this.sourceDeviceUnsubscribe = null;
    await this.source?.stop();
    this.source = null;
    this.microphone = null;
  }

  private resolveWorkerReady(): void {
    if (this.workerReadyTimer !== null) clearTimeout(this.workerReadyTimer);
    this.workerReadyTimer = null;
    const resolve = this.workerReadyResolver;
    this.workerReadyResolver = null;
    this.workerReadyRejecter = null;
    resolve?.();
  }

  private rejectWorkerReady(reason: unknown): void {
    if (this.workerReadyTimer !== null) clearTimeout(this.workerReadyTimer);
    this.workerReadyTimer = null;
    const reject = this.workerReadyRejecter;
    this.workerReadyResolver = null;
    this.workerReadyRejecter = null;
    reject?.(reason);
  }

  private updateSnapshot(patch: Partial<AudioEngineSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of this.listeners) listener(this.snapshot);
  }

  private readonly handleVisibilityChange = () => {
    if (typeof document === "undefined") return;
    if (
      document.hidden &&
      this.snapshot.state === "running" &&
      !this.manualPauseRequested
    ) {
      this.pausedForVisibility = true;
      void this.pauseInternal().catch((error) =>
        this.handleFault(
          startupFault(error, "Microphone input could not be paused."),
        ),
      );
    } else if (
      !document.hidden &&
      this.pausedForVisibility &&
      this.snapshot.state === "paused"
    ) {
      void this.resume().catch((error) =>
        this.handleFault(
          startupFault(error, "Microphone input could not be resumed."),
        ),
      );
    }
  };

  private attachVisibilityListener(): void {
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", this.handleVisibilityChange);
    }
  }

  private detachVisibilityListener(): void {
    if (typeof document !== "undefined") {
      document.removeEventListener(
        "visibilitychange",
        this.handleVisibilityChange,
      );
    }
  }
}

function startupFault(error: unknown, fallbackMessage: string): AudioInputFault {
  if (error instanceof AudioInputError) return error.fault;
  const message = error instanceof Error && error.message
    ? error.message
    : fallbackMessage;
  const unsupported =
    message.includes("does not support the Web Audio API") ||
    message.includes("does not support background audio analysis");
  return {
    code: unsupported ? "unsupported" : "unknown",
    message,
    recoverable: !unsupported,
    cause: error,
  };
}

function createAnalysisWorker(): Worker {
  if (typeof Worker === "undefined") {
    throw new Error("This browser does not support background audio analysis");
  }
  return new Worker(analysisWorkerUrl, {
    type: "module",
    name: "guitar-pitch-analysis",
  });
}
