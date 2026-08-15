import captureWorkletUrl from "./capture.worklet.ts?worker&url";
import type {
  AudioInputFault,
  AudioInputInfo,
  AudioInputOptions,
  PcmChunk,
  PcmSource,
} from "./types";

const loadedContexts = new WeakSet<AudioContext>();

interface WorkletPcmMessage {
  type: "pcm";
  chunk: PcmChunk;
}

export class MicrophonePcmSource implements PcmSource {
  private stream: MediaStream | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private highPass: BiquadFilterNode | null = null;
  private lowPass: BiquadFilterNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private muteTimer: ReturnType<typeof setTimeout> | null = null;
  private generation = 0;
  private readonly faultListeners = new Set<
    (fault: AudioInputFault) => void
  >();
  private readonly deviceListeners = new Set<() => void>();

  constructor(readonly context: AudioContext) {}

  subscribeFault(listener: (fault: AudioInputFault) => void): () => void {
    this.faultListeners.add(listener);
    return () => this.faultListeners.delete(listener);
  }

  subscribeDeviceChange(listener: () => void): () => void {
    this.deviceListeners.add(listener);
    return () => this.deviceListeners.delete(listener);
  }

  async start(
    emit: (chunk: PcmChunk) => void,
    options: AudioInputOptions = {},
  ): Promise<AudioInputInfo> {
    await this.stop();
    const generation = ++this.generation;
    let mediaDevices: MediaDevices;
    try {
      mediaDevices = getMediaDevices();
    } catch (error) {
      if (error instanceof AudioInputError) this.emitFault(error.fault);
      throw error;
    }

    if (this.context.state === "suspended") {
      await this.context.resume();
    }
    if (!loadedContexts.has(this.context)) {
      try {
        await this.context.audioWorklet.addModule(captureWorkletUrl);
        // Only mark a context after the processor module has loaded fully so a
        // transient Safari/worklet failure can be retried.
        loadedContexts.add(this.context);
      } catch (error) {
        const fault: AudioInputFault = {
          code: "worklet-failed",
          message:
            "Microphone processing could not start. Reload Fretline and try again.",
          recoverable: true,
          cause: error,
        };
        this.emitFault(fault);
        throw new AudioInputError(fault);
      }
    }

    let stream: MediaStream;
    try {
      stream = await requestAudioStream(mediaDevices, options.deviceId);
    } catch (error) {
      const selectedDeviceFault = mapMicrophoneError(error);
      if (
        options.deviceId &&
        selectedDeviceFault.code === "constraints-failed"
      ) {
        try {
          // Persisted device IDs can rotate. Fall back to the current system
          // default instead of leaving microphone input unusable.
          stream = await requestAudioStream(mediaDevices);
        } catch (fallbackError) {
          const fault = mapMicrophoneError(fallbackError);
          this.emitFault(fault);
          throw new AudioInputError(fault);
        }
      } else {
        this.emitFault(selectedDeviceFault);
        throw new AudioInputError(selectedDeviceFault);
      }
    }

    if (generation !== this.generation) {
      for (const track of stream.getTracks()) track.stop();
      throw new AudioInputError({
        code: "device-unavailable",
        message: "Microphone request was cancelled.",
        recoverable: true,
      });
    }

    const [track] = stream.getAudioTracks();
    if (!track) {
      for (const mediaTrack of stream.getTracks()) mediaTrack.stop();
      const fault: AudioInputFault = {
        code: "no-device",
        message: "The browser returned no microphone audio track.",
        recoverable: true,
      };
      this.emitFault(fault);
      throw new AudioInputError(fault);
    }

    this.stream = stream;
    track.addEventListener("ended", this.handleTrackEnded);
    track.addEventListener("mute", this.handleTrackMuted);
    track.addEventListener("unmute", this.handleTrackUnmuted);
    mediaDevices.addEventListener?.("devicechange", this.handleDeviceChange);

    try {
      this.sourceNode = this.context.createMediaStreamSource(stream);
      this.highPass = new BiquadFilterNode(this.context, {
        type: "highpass",
        frequency: 55,
        Q: Math.SQRT1_2,
        channelCount: 1,
      });
      this.lowPass = new BiquadFilterNode(this.context, {
        type: "lowpass",
        frequency: 3500,
        Q: Math.SQRT1_2,
        channelCount: 1,
      });
      this.workletNode = new AudioWorkletNode(
        this.context,
        "guitar-pcm-capture",
        {
          numberOfInputs: 1,
          numberOfOutputs: 0,
          channelCount: 1,
          channelCountMode: "explicit",
          processorOptions: { batchSize: options.batchSize ?? 1024 },
        },
      );
      this.workletNode.addEventListener(
        "processorerror",
        this.handleWorkletError,
      );
      this.workletNode.port.onmessage = (event: MessageEvent<unknown>) => {
        if (isWorkletPcmMessage(event.data)) emit(event.data.chunk);
      };
      this.sourceNode
        .connect(this.highPass)
        .connect(this.lowPass)
        .connect(this.workletNode);
    } catch (error) {
      const fault: AudioInputFault = {
        code: "worklet-failed",
        message:
          "Real-time microphone processing could not be created in this browser.",
        recoverable: true,
        cause: error,
      };
      await this.stop();
      this.emitFault(fault);
      throw new AudioInputError(fault);
    }

    const settings = track.getSettings();
    return {
      deviceId: settings.deviceId ?? options.deviceId ?? "default",
      label: track.label || "Default microphone",
      // The worklet runs at the AudioContext rate; capture hardware may report
      // a different value in settings when the browser resamples internally.
      sampleRate: this.context.sampleRate,
      channelCount: settings.channelCount ?? 1,
      settings,
    };
  }

  async stop(): Promise<void> {
    this.generation += 1;
    const mediaDevices = getOptionalMediaDevices();
    mediaDevices?.removeEventListener?.(
      "devicechange",
      this.handleDeviceChange,
    );
    const track = this.stream?.getAudioTracks()[0];
    track?.removeEventListener("ended", this.handleTrackEnded);
    track?.removeEventListener("mute", this.handleTrackMuted);
    track?.removeEventListener("unmute", this.handleTrackUnmuted);
    if (this.muteTimer !== null) clearTimeout(this.muteTimer);
    this.muteTimer = null;
    this.workletNode?.removeEventListener(
      "processorerror",
      this.handleWorkletError,
    );
    if (this.workletNode) this.workletNode.port.onmessage = null;

    for (const node of [
      this.sourceNode,
      this.highPass,
      this.lowPass,
      this.workletNode,
    ]) {
      try {
        node?.disconnect();
      } catch {
        // A node may already be disconnected after a device failure.
      }
    }
    for (const mediaTrack of this.stream?.getTracks() ?? []) mediaTrack.stop();

    this.stream = null;
    this.sourceNode = null;
    this.highPass = null;
    this.lowPass = null;
    this.workletNode = null;
  }

  getTrackSettings(): MediaTrackSettings | null {
    return this.stream?.getAudioTracks()[0]?.getSettings() ?? null;
  }

  private readonly handleTrackEnded = () => {
    this.emitFault({
      code: "device-ended",
      message: "The selected microphone disconnected.",
      recoverable: true,
    });
  };

  private readonly handleTrackMuted = () => {
    if (this.muteTimer !== null) clearTimeout(this.muteTimer);
    this.muteTimer = setTimeout(() => {
      const track = this.stream?.getAudioTracks()[0];
      if (track?.muted) {
        this.emitFault({
          code: "device-muted",
          message: "The selected microphone stopped providing audio.",
          recoverable: true,
        });
      }
    }, 3000);
  };

  private readonly handleTrackUnmuted = () => {
    if (this.muteTimer !== null) clearTimeout(this.muteTimer);
    this.muteTimer = null;
  };

  private readonly handleWorkletError = () => {
    this.emitFault({
      code: "worklet-failed",
      message: "Real-time microphone analysis stopped unexpectedly.",
      recoverable: true,
    });
  };

  private readonly handleDeviceChange = () => {
    for (const listener of this.deviceListeners) listener();
  };

  private emitFault(fault: AudioInputFault): void {
    for (const listener of this.faultListeners) listener(fault);
  }
}

export class AudioInputError extends Error {
  constructor(readonly fault: AudioInputFault) {
    super(fault.message);
    this.name = "AudioInputError";
  }
}

export async function listAudioInputDevices(): Promise<MediaDeviceInfo[]> {
  const devices = await getMediaDevices().enumerateDevices();
  return devices.filter((device) => device.kind === "audioinput");
}

export function mapMicrophoneError(error: unknown): AudioInputFault {
  const name = error instanceof DOMException ? error.name : "";
  switch (name) {
    case "NotAllowedError":
    case "SecurityError":
      return {
        code: "permission-denied",
        message:
          "Microphone access was denied. Allow it in the browser and macOS privacy settings, then try again.",
        recoverable: true,
        cause: error,
      };
    case "NotFoundError":
      return {
        code: "no-device",
        message: "No microphone is available.",
        recoverable: true,
        cause: error,
      };
    case "NotReadableError":
    case "AbortError":
      return {
        code: "device-unavailable",
        message:
          "The microphone could not be opened. It may be disconnected or in use by another application.",
        recoverable: true,
        cause: error,
      };
    case "OverconstrainedError":
      return {
        code: "constraints-failed",
        message:
          "The selected microphone is no longer available. Choose another input.",
        recoverable: true,
        cause: error,
      };
    default:
      return {
        code: "unknown",
        message:
          error instanceof Error
            ? error.message
            : "The microphone could not be started.",
        recoverable: true,
        cause: error,
      };
  }
}

function getMediaDevices(): MediaDevices {
  const mediaDevices = getOptionalMediaDevices();
  if (!mediaDevices?.getUserMedia) {
    throw new AudioInputError({
      code: "unsupported",
      message:
        "Microphone input requires a current browser on localhost or HTTPS.",
      recoverable: false,
    });
  }
  return mediaDevices;
}

function getOptionalMediaDevices(): MediaDevices | undefined {
  return typeof navigator === "undefined"
    ? undefined
    : navigator.mediaDevices;
}

function requestAudioStream(
  mediaDevices: MediaDevices,
  deviceId?: string,
): Promise<MediaStream> {
  const constraints: MediaTrackConstraints & { latency?: ConstrainDouble } = {
    ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
    channelCount: 1,
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
    latency: 0,
  };
  return mediaDevices.getUserMedia({ audio: constraints, video: false });
}

function isWorkletPcmMessage(value: unknown): value is WorkletPcmMessage {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<WorkletPcmMessage>;
  return (
    candidate.type === "pcm" &&
    candidate.chunk?.samples instanceof Float32Array &&
    Number.isFinite(candidate.chunk?.startFrame) &&
    Number.isFinite(candidate.chunk?.sampleRate)
  );
}
