import { useCallback, useEffect, useState } from "react";
import {
  AudioEngine,
  type AudioEngineOptions,
  type AudioEngineSnapshot,
} from "./audioEngine";
import type { AudioInputOptions } from "./types";

export function useAudioEngine(options: AudioEngineOptions = {}) {
  const [engine] = useState(() => new AudioEngine(options));
  const [snapshot, setSnapshot] = useState<AudioEngineSnapshot>(
    engine.getSnapshot(),
  );

  useEffect(() => {
    const unsubscribe = engine.subscribe(setSnapshot);
    return () => {
      unsubscribe();
      void engine.stop();
    };
  }, [engine]);

  const startMicrophone = useCallback(
    (inputOptions?: AudioInputOptions) =>
      engine.startMicrophone(inputOptions),
    [engine],
  );
  const pause = useCallback(() => engine.pause(), [engine]);
  const resume = useCallback(() => engine.resume(), [engine]);
  const stop = useCallback(() => engine.stop(), [engine]);

  return {
    engine,
    ...snapshot,
    startMicrophone,
    pause,
    resume,
    stop,
  };
}
