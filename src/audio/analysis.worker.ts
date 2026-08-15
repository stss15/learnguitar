import { analyseLevel, PitchStreamAnalyser } from "./analysis";
import {
  EnvelopeOnsetDetector,
  NoteEventTracker,
} from "./noteEventTracker";
import {
  DEFAULT_PITCH_ANALYSIS_CONFIG,
  type AnalysisWorkerInboundMessage,
  type AnalysisWorkerOutboundMessage,
  type AudioAnalysisEvent,
  type NoteTrackerOutput,
  type PitchAnalysisConfig,
} from "./types";

interface WorkerScope {
  onmessage:
    | ((event: MessageEvent<AnalysisWorkerInboundMessage>) => void)
    | null;
  postMessage(message: AnalysisWorkerOutboundMessage): void;
}

const scope = globalThis as unknown as WorkerScope;
let sampleRate = 0;
let config: PitchAnalysisConfig = { ...DEFAULT_PITCH_ANALYSIS_CONFIG };
let pitchAnalyser: PitchStreamAnalyser | null = null;
let onsetDetector: EnvelopeOnsetDetector | null = null;
let noteTracker: NoteEventTracker | null = null;

scope.onmessage = (messageEvent) => {
  try {
    handleMessage(messageEvent.data);
  } catch (error) {
    scope.postMessage({
      type: "error",
      message: error instanceof Error ? error.message : String(error),
    });
  }
};

function handleMessage(message: AnalysisWorkerInboundMessage): void {
  switch (message.type) {
    case "initialise":
      sampleRate = message.sampleRate;
      config = { ...DEFAULT_PITCH_ANALYSIS_CONFIG, ...message.config };
      createPipeline();
      scope.postMessage({ type: "ready" });
      return;
    case "configure":
      assertInitialised();
      config = { ...config, ...message.config };
      createPipeline();
      scope.postMessage({ type: "ready" });
      return;
    case "reset":
      pitchAnalyser?.reset();
      onsetDetector?.reset();
      noteTracker?.reset();
      return;
    case "chunk":
      processChunk(message.chunk);
      return;
  }
}

function createPipeline(): void {
  pitchAnalyser = new PitchStreamAnalyser({ sampleRate, config });
  onsetDetector = new EnvelopeOnsetDetector(sampleRate, config);
  noteTracker = new NoteEventTracker(config);
}

function processChunk(
  chunk: Extract<AnalysisWorkerInboundMessage, { type: "chunk" }>[
    "chunk"
  ],
): void {
  assertInitialised();
  const chunkEndTime =
    (chunk.startFrame + chunk.samples.length) / chunk.sampleRate;
  emit({
    type: "level",
    observation: analyseLevel(chunk.samples, chunkEndTime),
  });

  const envelopeEvents = onsetDetector!.push(chunk);
  if (envelopeEvents.some((event) => event.type === "onset")) {
    pitchAnalyser!.resetSmoothing();
  }
  const pitches = pitchAnalyser!.push(chunk);

  const timedEvents: Array<
    | { kind: "envelope"; time: number; value: (typeof envelopeEvents)[number] }
    | { kind: "pitch"; time: number; value: (typeof pitches)[number] }
  > = [
    ...envelopeEvents.map((value) => ({
      kind: "envelope" as const,
      time: value.atContextTime,
      value,
    })),
    ...pitches.map((value) => ({
      kind: "pitch" as const,
      time: value.atContextTime,
      value,
    })),
  ].sort((left, right) => left.time - right.time);

  for (const timedEvent of timedEvents) {
    if (timedEvent.kind === "envelope") {
      emit({ type: "envelope", observation: timedEvent.value });
      emitTrackerOutputs(noteTracker!.pushEnvelope(timedEvent.value));
    } else {
      emit({ type: "pitch", observation: timedEvent.value });
      emitTrackerOutputs(noteTracker!.pushPitch(timedEvent.value));
    }
  }
  emitTrackerOutputs(noteTracker!.tick(chunkEndTime));
}

function emitTrackerOutputs(outputs: NoteTrackerOutput[]): void {
  for (const output of outputs) {
    if (output.type === "note") {
      emit({ type: "note", note: output.note });
    } else {
      emit({
        type: "note-release",
        noteId: output.noteId,
        atContextTime: output.atContextTime,
      });
    }
  }
}

function emit(event: AudioAnalysisEvent): void {
  scope.postMessage({ type: "analysis", event });
}

function assertInitialised(): void {
  if (!pitchAnalyser || !onsetDetector || !noteTracker) {
    throw new Error("Audio analysis worker has not been initialised");
  }
}

