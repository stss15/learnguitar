import { afterEach, describe, expect, it, vi } from "vitest";
import { MicrophonePcmSource } from "./microphone";

const originalMediaDevices = Object.getOwnPropertyDescriptor(
  navigator,
  "mediaDevices",
);

class ConnectableNode {
  connect<T>(destination: T): T {
    return destination;
  }

  disconnect(): void {}
}

class TestBiquadFilterNode extends ConnectableNode {}

class TestAudioWorkletNode extends ConnectableNode {
  readonly port = { onmessage: null as ((event: MessageEvent) => void) | null };

  addEventListener(): void {}

  removeEventListener(): void {}
}

describe("microphone PCM source", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    if (originalMediaDevices) {
      Object.defineProperty(navigator, "mediaDevices", originalMediaDevices);
    } else {
      Reflect.deleteProperty(navigator, "mediaDevices");
    }
  });

  it("retries the system default when a persisted device ID is stale", async () => {
    const track = createTrack("current-device");
    const stream = createStream(track);
    const getUserMedia = vi
      .fn()
      .mockRejectedValueOnce(
        new DOMException("Device ID is stale", "OverconstrainedError"),
      )
      .mockResolvedValueOnce(stream);
    installMediaDevices(getUserMedia);
    installAudioNodeGlobals();
    const source = new MicrophonePcmSource(createContext());
    const faults: string[] = [];
    source.subscribeFault((fault) => faults.push(fault.code));

    const input = await source.start(() => undefined, {
      deviceId: "old-device",
    });

    expect(getUserMedia).toHaveBeenCalledTimes(2);
    expect(getUserMedia.mock.calls[0][0].audio.deviceId).toEqual({
      exact: "old-device",
    });
    expect(getUserMedia.mock.calls[1][0].audio.deviceId).toBeUndefined();
    expect(input.deviceId).toBe("current-device");
    expect(faults).toEqual([]);
    await source.stop();
  });

  it("reports an AudioWorklet module failure as a visible input fault", async () => {
    const getUserMedia = vi.fn();
    installMediaDevices(getUserMedia);
    installAudioNodeGlobals();
    const context = createContext();
    vi.mocked(context.audioWorklet.addModule).mockRejectedValueOnce(
      new Error("module blocked"),
    );
    const source = new MicrophonePcmSource(context);
    const faults: string[] = [];
    source.subscribeFault((fault) => faults.push(fault.code));

    await expect(source.start(() => undefined)).rejects.toMatchObject({
      name: "AudioInputError",
      fault: { code: "worklet-failed" },
    });
    expect(faults).toEqual(["worklet-failed"]);
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it("waits through a short device mute before reporting an interruption", async () => {
    vi.useFakeTimers();
    const track = createTrack("current-device");
    const getUserMedia = vi.fn().mockResolvedValue(createStream(track));
    installMediaDevices(getUserMedia);
    installAudioNodeGlobals();
    const source = new MicrophonePcmSource(createContext());
    const faults: string[] = [];
    source.subscribeFault((fault) => faults.push(fault.code));
    await source.start(() => undefined);

    Object.defineProperty(track, "muted", {
      configurable: true,
      value: true,
    });
    track.dispatchEvent(new Event("mute"));
    await vi.advanceTimersByTimeAsync(2_999);
    expect(faults).toEqual([]);

    await vi.advanceTimersByTimeAsync(1);
    expect(faults).toEqual(["device-muted"]);
    await source.stop();
  });
});

function installAudioNodeGlobals(): void {
  vi.stubGlobal("BiquadFilterNode", TestBiquadFilterNode);
  vi.stubGlobal("AudioWorkletNode", TestAudioWorkletNode);
}

function installMediaDevices(getUserMedia: ReturnType<typeof vi.fn>): void {
  const mediaDevices = Object.assign(new EventTarget(), {
    getUserMedia,
    enumerateDevices: vi.fn().mockResolvedValue([]),
  });
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: mediaDevices,
  });
}

function createContext(): AudioContext {
  return {
    state: "running",
    sampleRate: 48_000,
    audioWorklet: {
      addModule: vi.fn().mockResolvedValue(undefined),
    },
    createMediaStreamSource: vi.fn(() => new ConnectableNode()),
    resume: vi.fn().mockResolvedValue(undefined),
  } as unknown as AudioContext;
}

function createTrack(deviceId: string): MediaStreamTrack {
  const track = new EventTarget() as MediaStreamTrack;
  Object.assign(track, {
    label: "Built-in microphone",
    muted: false,
    stop: vi.fn(),
    getSettings: () => ({ deviceId, channelCount: 1, sampleRate: 48_000 }),
  });
  return track;
}

function createStream(track: MediaStreamTrack): MediaStream {
  return {
    getAudioTracks: () => [track],
    getTracks: () => [track],
  } as unknown as MediaStream;
}
