import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from '../../app/router';
import { useApp } from '../../app/AppProvider';
import { deriveInputCalibration } from '../../audio/calibration';
import { createSyntheticScenario, SyntheticPcmSource } from '../../audio/synthetic';
import { clarityThresholdsForConfidence, type LevelObservation, type PitchObservation } from '../../audio/types';
import { useAudioEngine } from '../../audio/useAudioEngine';
import { AudioLevelMeter, StatusBadge } from '../../components';
import type { GuitarStringNumber, TuningString } from '../../domain';
import { midiToFrequency, midiToNote, STANDARD_TUNING } from '../../music';
import { db } from '../../persistence/database';
import { nextOpenString, orderedOpenStrings, targetRelativeCents } from './tunerFlow';
import './tuner.css';

type CalibrationPhase = 'idle' | 'quiet' | 'playing' | 'complete';

export function TunerPage() {
  const { settings, updateSettings } = useApp();
  const audio = useAudioEngine({ analysis: {
    a4Hz: settings.a4FrequencyHz,
    ...clarityThresholdsForConfidence(settings.pitchConfidenceThreshold),
    ...(settings.inputLevelThreshold !== undefined ? { gateDb: settings.inputLevelThreshold } : {}),
  } });
  const tunings = useLiveQuery(() => db.tunings.toArray(), [], [STANDARD_TUNING]);
  const [selectedTuningId, setSelectedTuningId] = useState(STANDARD_TUNING.id);
  const selectedTuning = tunings.find((tuning) => tuning.id === selectedTuningId)
    ?? tunings[0]
    ?? STANDARD_TUNING;
  const tuningStrings = useMemo(
    () => orderedOpenStrings(selectedTuning.strings),
    [selectedTuning.strings],
  );
  const [targetStringNumber, setTargetStringNumber] = useState<GuitarStringNumber>(6);
  const targetString = tuningStrings.find(
    (string) => string.stringNumber === targetStringNumber,
  ) ?? tuningStrings[0];
  const targetNote = midiToNote(
    targetString.openMidi,
    settings.a4FrequencyHz,
    settings.accidentalPreference,
  );
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDevice, setSelectedDevice] = useState(settings.microphoneDeviceId ?? '');
  const [message, setMessage] = useState('Microphone is off');
  const [level, setLevel] = useState(0);
  const [levelObservation, setLevelObservation] = useState<LevelObservation>();
  const [pitch, setPitch] = useState<PitchObservation>();
  const [showMeter, setShowMeter] = useState(true);
  const [checkRevealed, setCheckRevealed] = useState(false);
  const [awaitingFreshReading, setAwaitingFreshReading] = useState(false);
  const [tunedStrings, setTunedStrings] = useState<ReadonlySet<GuitarStringNumber>>(
    () => new Set(),
  );
  const [onsetState, setOnsetState] = useState('idle');
  const [calibrationPhase, setCalibrationPhase] = useState<CalibrationPhase>('idle');
  const [calibrationCountdown, setCalibrationCountdown] = useState(0);
  const [calibrationResult, setCalibrationResult] = useState<ReturnType<typeof deriveInputCalibration>>();
  const quietSamples = useRef<LevelObservation[]>([]);
  const playingSamples = useRef<LevelObservation[]>([]);
  const calibrationTimers = useRef<number[]>([]);
  const readingVisible = showMeter || checkRevealed;

  const refreshDevices = async () => {
    try {
      const all = await navigator.mediaDevices?.enumerateDevices?.();
      setDevices(all?.filter((device) => device.kind === 'audioinput') ?? []);
    } catch {
      setDevices([]);
    }
  };

  useEffect(() => {
    void refreshDevices();
    const handler = () => void refreshDevices();
    navigator.mediaDevices?.addEventListener?.('devicechange', handler);
    return () => navigator.mediaDevices?.removeEventListener?.('devicechange', handler);
  }, []);

  useEffect(() => {
    const event = audio.latestEvent;
    if (!event) return;
    if (event.type === 'level') {
      setLevelObservation(event.observation);
      setLevel(Math.min(1, Math.max(0, (event.observation.rmsDb + 70) / 65)));
      if (calibrationPhase === 'quiet') quietSamples.current.push(event.observation);
      if (calibrationPhase === 'playing') playingSamples.current.push(event.observation);
    } else if (event.type === 'pitch') {
      setPitch(event.observation);
      setAwaitingFreshReading(false);
    } else if (event.type === 'envelope') {
      setOnsetState(event.observation.kind);
    } else if (event.type === 'note-release') {
      setOnsetState('release');
    } else if (event.type === 'fault') {
      setMessage(event.fault.message);
    }
  }, [audio.latestEvent, calibrationPhase]);

  useEffect(() => () => calibrationTimers.current.forEach(window.clearTimeout), []);

  const applyDeviceCalibration = async (deviceId: string) => {
    const calibrations = await db.calibrations.where('inputDeviceId').equals(deviceId).toArray();
    const latest = calibrations.sort((left, right) => right.measuredAt.localeCompare(left.measuredAt))[0];
    const gateDb = latest?.gateDb ?? -62;
    audio.engine.configure({ gateDb });
    await updateSettings({
      microphoneDeviceId: deviceId,
      noiseFloorRms: latest?.noiseFloorDb,
      inputLevelThreshold: latest?.gateDb,
      latencyCompensationMs: latest?.latencyCorrectionMs ?? 0,
    });
    if (latest) setMessage('Loaded calibration for this input');
  };

  const start = async (): Promise<boolean> => {
    try {
      setPitch(undefined);
      await audio.startMicrophone({ deviceId: selectedDevice || undefined });
      await refreshDevices();
      const actualDevice = audio.engine.getSnapshot().input?.deviceId;
      if (actualDevice) {
        setSelectedDevice(actualDevice);
        await applyDeviceCalibration(actualDevice);
      }
      setMessage(`Listening for String ${targetString.stringNumber} · ${targetNote.name}`);
      return true;
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : 'Microphone could not start.');
      return false;
    }
  };

  const stopListening = async () => {
    await audio.stop();
    setPitch(undefined);
    setAwaitingFreshReading(false);
    setMessage('Listening stopped');
  };

  const changeDevice = async (deviceId: string) => {
    setSelectedDevice(deviceId);
    if (audio.state === 'running') {
      try {
        const input = await audio.startMicrophone({ deviceId });
        await applyDeviceCalibration(input.deviceId);
        setMessage('Input device changed');
      } catch (cause) {
        setMessage(cause instanceof Error ? cause.message : 'That input is no longer available.');
      }
    } else await applyDeviceCalibration(deviceId);
  };

  const beginCalibration = async () => {
    if (audio.state !== 'running' && !(await start())) return;
    quietSamples.current = [];
    playingSamples.current = [];
    setCalibrationResult(undefined);
    setCalibrationPhase('quiet');
    setCalibrationCountdown(6);
    const countdown = window.setInterval(() => setCalibrationCountdown((value) => Math.max(0, value - 1)), 1000);
    calibrationTimers.current.push(countdown);
    calibrationTimers.current.push(window.setTimeout(() => {
      setCalibrationPhase('playing');
      setMessage('Pluck three notes at your normal playing level');
    }, 2500));
    calibrationTimers.current.push(window.setTimeout(async () => {
      window.clearInterval(countdown);
      try {
        const result = deriveInputCalibration(quietSamples.current, playingSamples.current);
        setCalibrationResult(result);
        setCalibrationPhase('complete');
        setMessage(result.quality === 'good' ? 'Input level calibrated' : `Calibration complete · ${result.quality} input`);
        audio.engine.configure({ gateDb: result.gateDb });
        await updateSettings({ noiseFloorRms: result.noiseFloorDb, inputLevelThreshold: result.gateDb });
        const input = audio.engine.getSnapshot().input;
        if (input) await db.calibrations.put({ id: `calibration-${input.deviceId}-${input.sampleRate}`, inputDeviceId: input.deviceId, sampleRate: input.sampleRate, noiseFloorDb: result.noiseFloorDb, gateDb: result.gateDb, playingLevelDb: result.playingMedianDb, latencyCorrectionMs: settings.latencyCompensationMs, source: 'browser-estimate', measuredAt: new Date().toISOString() });
      } catch (cause) {
        setCalibrationPhase('idle');
        setMessage(cause instanceof Error ? cause.message : 'Calibration did not collect enough sound.');
      }
    }, 6000));
  };

  const startSynthetic = async () => {
    try {
      await audio.engine.startSource(new SyntheticPcmSource({ script: createSyntheticScenario('sustained', { targetMidi: 45, expectedAtMs: 150, noteDurationMs: 1600 }), realTime: true }), 48_000);
      setMessage('Synthetic A2 input · development only');
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : 'Synthetic input failed.');
    }
  };

  const selectStringTarget = (string: TuningString) => {
    const note = midiToNote(
      string.openMidi,
      settings.a4FrequencyHz,
      settings.accidentalPreference,
    );
    setTargetStringNumber(string.stringNumber);
    setPitch(undefined);
    setCheckRevealed(false);
    setAwaitingFreshReading(false);
    setMessage(
      showMeter
        ? `Pluck String ${string.stringNumber} · ${note.name}`
        : `Listen and tune String ${string.stringNumber} · ${note.name} by ear`,
    );
  };

  const changeTuning = (tuningId: string) => {
    const tuning = tunings.find((item) => item.id === tuningId) ?? STANDARD_TUNING;
    const firstString = orderedOpenStrings(tuning.strings)[0];
    setSelectedTuningId(tuning.id);
    setTunedStrings(new Set());
    if (firstString) selectStringTarget(firstString);
  };

  const changeMeterVisibility = (visible: boolean) => {
    setShowMeter(visible);
    setCheckRevealed(false);
    setAwaitingFreshReading(false);
    setPitch(undefined);
    setMessage(
      visible
        ? `Pluck String ${targetString.stringNumber} · ${targetNote.name}`
        : `Listen and tune String ${targetString.stringNumber} · ${targetNote.name} by ear`,
    );
  };

  const checkString = async () => {
    if (audio.state !== 'running' && !(await start())) return;
    setPitch(undefined);
    setCheckRevealed(true);
    setAwaitingFreshReading(true);
    setMessage(`Pluck String ${targetString.stringNumber} again to check ${targetNote.name}`);
  };

  const listenByEarAgain = () => {
    setPitch(undefined);
    setCheckRevealed(false);
    setAwaitingFreshReading(false);
    setMessage(`Listen and tune String ${targetString.stringNumber} · ${targetNote.name} by ear`);
  };

  const markTunedAndAdvance = () => {
    const updated = new Set(tunedStrings);
    updated.add(targetString.stringNumber);
    setTunedStrings(updated);
    const next = nextOpenString(tuningStrings, targetString.stringNumber);
    if (next) {
      selectStringTarget(next);
    } else {
      setMessage(`All ${tuningStrings.length} strings are marked tuned`);
    }
  };

  const cents = pitch
    ? targetRelativeCents(
      pitch.smoothedFrequency,
      targetString.openMidi,
      settings.a4FrequencyHz,
    )
    : 0;
  const isInTune = Boolean(readingVisible && pitch?.stable && Math.abs(cents) <= 5);
  const confidence = pitch?.clarity ?? 0;
  const detectedNoteLabel = pitch ? `${pitch.noteName}${pitch.octave}` : '—';
  const confidenceEnough = confidence >= settings.pitchConfidenceThreshold;
  const allStringsTuned = tuningStrings.every((string) => tunedStrings.has(string.stringNumber));
  const tuningNoteNames = tuningStrings.map((string) => midiToNote(
    string.openMidi,
    settings.a4FrequencyHz,
    settings.accidentalPreference,
  ).name.replace(/-?\d+$/, '')).join(' ');
  const statusMessage = calibrationPhase === 'quiet' || calibrationPhase === 'playing' || audio.fault
    ? message
    : readingVisible && pitch
      ? !pitch.stable
        ? 'Hold the note a moment'
        : isInTune
          ? `String ${targetString.stringNumber} · ${targetNote.name} is in tune`
          : `${Math.abs(Math.round(cents))} cents ${cents < 0 ? 'flat' : 'sharp'} of ${targetNote.name}`
      : message;

  return (
    <div className="page tuner-page">
      <header className="page-heading">
        <div><span className="eyebrow">Warm-up · Tuner</span><h1>Settle the strings.</h1><p>Work from the low string to the high string. Keep the meter visible, or hide it and trust your ear before checking.</p></div>
        <Link className="button secondary" to="/practice">Back to Practice</Link>
      </header>

      <section className={`tuner-bench surface ${isInTune ? 'in-tune' : ''}`}>
        <div className="tuner-toolbar">
          <div className="tuner-toolbar-fields">
            <label className="field">
              <span>Tuning</span>
              <select onChange={(event) => changeTuning(event.target.value)} value={selectedTuning.id}>
                {tunings.map((tuning) => <option key={tuning.id} value={tuning.id}>{tuning.name}</option>)}
              </select>
            </label>
            <label className="field">
              <span>Microphone</span>
              <select disabled={!devices.length} onChange={(event) => void changeDevice(event.target.value)} value={selectedDevice}>
                {!devices.length
                  ? <option value="">Default input</option>
                  : devices.map((device, index) => <option key={device.deviceId || index} value={device.deviceId}>{device.label || `Input ${index + 1}`}</option>)}
              </select>
            </label>
          </div>
          {audio.state === 'running'
            ? <button className="button secondary" onClick={() => void stopListening()} type="button">Stop listening</button>
            : <button className="button" disabled={audio.state === 'requesting-permission'} onClick={() => void start()} type="button">{audio.state === 'requesting-permission' ? 'Waiting for permission…' : 'Start listening'}</button>}
        </div>
        {audio.fault ? <div className="inline-notice danger" role="alert"><span aria-hidden="true">×</span><div><strong>{audio.fault.code === 'permission-denied' ? 'Microphone access is blocked' : 'Audio input stopped'}</strong><div>{audio.fault.message}</div></div></div> : null}
        <div className="tuner-target-bar">
          <div><span className="eyebrow">Tune low to high</span><strong>{tunedStrings.size} of {tuningStrings.length} marked tuned</strong></div>
          <label className="check-row meter-toggle"><input checked={showMeter} onChange={(event) => changeMeterVisibility(event.target.checked)} type="checkbox" /> Show meter while listening</label>
        </div>
        <ol aria-label="Open string targets, low to high" className="string-targets">
          {tuningStrings.map((string) => {
            const note = midiToNote(string.openMidi, settings.a4FrequencyHz, settings.accidentalPreference);
            const current = string.stringNumber === targetString.stringNumber;
            const tuned = tunedStrings.has(string.stringNumber);
            return (
              <li key={string.stringNumber}>
                <button
                  aria-current={current ? 'step' : undefined}
                  aria-label={`String ${string.stringNumber}, ${note.name}${tuned ? ', tuned' : ''}`}
                  className={`string-target${current ? ' current' : ''}${tuned ? ' tuned' : ''}`}
                  onClick={() => selectStringTarget(string)}
                  type="button"
                >
                  <span>{string.stringNumber}</span>
                  <strong>{note.name}</strong>
                  <small className="mono">{midiToFrequency(string.openMidi, settings.a4FrequencyHz).toFixed(1)} Hz</small>
                  <i aria-hidden="true">{tuned ? 'tuned' : current ? 'now' : ''}</i>
                </button>
              </li>
            );
          })}
        </ol>
        <div className="tuner-display">
          <div className="target-note">
            <span>String {targetString.stringNumber} target</span>
            <strong className="target-note-name">{targetNote.name}</strong>
            <small className="mono">{midiToFrequency(targetString.openMidi, settings.a4FrequencyHz).toFixed(2)} Hz</small>
          </div>
          <StatusBadge className="tuner-status" live="polite" tone={isInTune ? 'positive' : confidenceEnough && readingVisible ? 'accent' : 'uncertain'}>{isInTune ? 'In tune' : statusMessage}</StatusBadge>
          {readingVisible ? (
            <div className="tuner-reading">
              <div className="detected-note">
                <span>Detected</span>
                <strong className="tuner-note" aria-live="polite">{detectedNoteLabel}</strong>
              </div>
              <div className="cents-readout">
                <span className="mono">{pitch ? `${Math.abs(Math.round(cents))}¢ ${cents < -1 ? 'flat' : cents > 1 ? 'sharp' : 'centred'} from ${targetNote.name}` : awaitingFreshReading ? 'Pluck this string again' : 'Play the target string'}</span>
                <span className="frequency mono">{pitch ? `Detected ${detectedNoteLabel} · ${pitch.smoothedFrequency.toFixed(2)} Hz` : 'Waiting for a clear note'}</span>
              </div>
              <div aria-label={pitch ? `${Math.round(cents)} cents from ${targetNote.name}` : `No pitch for ${targetNote.name}`} className="tuner-ruler" role="meter" aria-valuemin={-50} aria-valuemax={50} aria-valuenow={Math.max(-50, Math.min(50, Math.round(cents)))}>
                <div className="ruler-ticks" aria-hidden="true">{Array.from({ length: 11 }, (_, index) => <span key={index} />)}</div>
                <span className="ruler-centre" aria-hidden="true" />
                <span className="tuner-needle" aria-hidden="true" style={{ '--cents': Math.max(-50, Math.min(50, cents)) } as React.CSSProperties} />
              </div>
              <div className="tuner-guidance"><span>♭ flatter</span><span>{targetNote.name}</span><span>sharper ♯</span></div>
              {!showMeter && checkRevealed ? <button className="button tertiary compact" onClick={listenByEarAgain} type="button">Hide result and listen again</button> : null}
            </div>
          ) : (
            <div className="tuner-listen-only">
              <strong>Meter hidden</strong>
              <p>Tune {targetNote.name} by ear. When it feels settled, check it and pluck the string again.</p>
              <button className="button" onClick={() => void checkString()} type="button">Check this string</button>
            </div>
          )}
          <div className="tuner-flow-actions">
            <span>{allStringsTuned ? 'The full tuning pass is complete.' : `Current target · String ${targetString.stringNumber}`}</span>
            <button className="button secondary" disabled={allStringsTuned} onClick={markTunedAndAdvance} type="button">{allStringsTuned ? 'All strings marked tuned' : targetString.stringNumber === 1 ? 'Mark tuned' : 'Mark tuned & next'}</button>
          </div>
        </div>
        <div className="tuner-input"><AudioLevelMeter confidence={confidence} level={level} showValue /><div className="input-numbers"><span>Input <strong className="mono">{levelObservation ? `${levelObservation.rmsDb.toFixed(1)} dBFS` : '—'}</strong></span><span>Confidence <strong>{Math.round(confidence * 100)}%</strong></span></div></div>
      </section>

      <section className="tuner-lower">
        <div className="surface calibration-panel">
          <div><span className="eyebrow">Input calibration</span><h2>Fit the gate to this room.</h2><p>Six seconds: first stay quiet, then pluck three normal notes. Fretline sets its silence threshold without recording audio.</p></div>
          {calibrationPhase === 'quiet' || calibrationPhase === 'playing' ? <div className="calibration-active"><strong className="mono">{calibrationCountdown}</strong><span>{calibrationPhase === 'quiet' ? 'Stay quiet' : 'Pluck three notes'}</span></div> : <button className="button secondary" onClick={() => void beginCalibration()} type="button">Calibrate input</button>}
          {calibrationResult ? <dl className="calibration-result"><div><dt>Room floor</dt><dd>{calibrationResult.noiseFloorDb.toFixed(1)} dBFS</dd></div><div><dt>Silence gate</dt><dd>{calibrationResult.gateDb.toFixed(1)} dBFS</dd></div><div><dt>Signal above room</dt><dd>{calibrationResult.signalToNoiseDb.toFixed(1)} dB</dd></div></dl> : null}
        </div>
        <div className="surface tuning-reference"><div><span className="eyebrow">Selected tuning</span><h2>{tuningNoteNames}</h2><p>{selectedTuning.name}</p></div><ol>{tuningStrings.map((string) => { const note = midiToNote(string.openMidi, settings.a4FrequencyHz, settings.accidentalPreference); return <li key={string.stringNumber}><span>{string.stringNumber}</span><strong>{note.name}</strong><small className="mono">{midiToFrequency(string.openMidi, settings.a4FrequencyHz).toFixed(2)} Hz</small></li>; })}</ol></div>
      </section>

      {import.meta.env.DEV ? <details className="audio-debug surface"><summary>Audio debug · development only</summary><div className="debug-grid"><span>Raw frequency <strong>{pitch?.rawFrequency.toFixed(3) ?? '—'}</strong></span><span>Smoothed <strong>{pitch?.smoothedFrequency.toFixed(3) ?? '—'}</strong></span><span>MIDI <strong>{pitch?.midiFloat.toFixed(3) ?? '—'}</strong></span><span>Detected note <strong>{detectedNoteLabel}</strong></span><span>Nearest-note cents <strong>{pitch?.cents.toFixed(2) ?? '—'}</strong></span><span>Target cents <strong>{pitch ? cents.toFixed(2) : '—'}</strong></span><span>RMS <strong>{levelObservation?.rms.toFixed(5) ?? '—'}</strong></span><span>Confidence <strong>{confidence.toFixed(3)}</strong></span><span>Onset state <strong>{onsetState}</strong></span><span>Expected note <strong>{targetNote.name}</strong></span></div><button className="button secondary compact" onClick={() => void startSynthetic()} type="button">Feed synthetic A2</button></details> : null}
    </div>
  );
}
