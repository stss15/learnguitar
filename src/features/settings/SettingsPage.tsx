// @refresh reset -- Settings owns long-lived audio refs; remount after hook-shape edits during local development.
import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { DataExportEnvelope, Handedness } from '../../domain';
import { useApp } from '../../app/AppProvider';
import { deriveLoopbackLatency, estimateBrowserLatency, scheduleLatencyProbe } from '../../audio/calibration';
import { getOutputBus, setOutputVolume } from '../../audio/outputBus';
import { useAudioEngine } from '../../audio/useAudioEngine';
import { clarityThresholdsForConfidence } from '../../audio/types';
import { StatusBadge } from '../../components';
import { useDialogFocus } from '../../hooks/useDialogFocus';
import { downloadBackup, exportBackup, importBackup, parseBackup } from '../../persistence/backup';
import { clearAllData, db, resetSampleData } from '../../persistence/database';
import {
  derivePitchToleranceRecommendation,
  MAX_PITCH_TOLERANCE_CENTS,
  MIN_PITCH_TOLERANCE_CENTS,
  MIN_READINGS_PER_TARGET,
  normalizePitchToleranceCents,
  pitchAcceptanceBand,
  type PitchResponseReading,
  type PitchToleranceRecommendation,
} from '../../scoring/pitchTolerance';
import { activeSectionId } from './sectionSpy';
import './settings.css';

const PITCH_RESPONSE_TARGETS = [
  { stringNumber: 6, fret: 3, midi: 43, note: 'G2' },
  { stringNumber: 5, fret: 5, midi: 50, note: 'D3' },
  { stringNumber: 4, fret: 7, midi: 57, note: 'A3' },
  { stringNumber: 2, fret: 10, midi: 69, note: 'A4' },
] as const;

type PitchCalibrationState = 'idle' | 'starting' | 'listening' | 'recommended' | 'failed';

const SETTINGS_SECTIONS = [
  { id: 'audio-settings', label: 'Audio input' },
  { id: 'display-settings', label: 'Display' },
  { id: 'data-settings', label: 'Data & backup' },
  { id: 'about-settings', label: 'About this setup' },
] as const;

export function SettingsPage() {
  const { settings, updateSettings } = useApp();
  const profile = useLiveQuery(() => db.instrumentProfiles.get(settings.instrumentProfileId), [settings.instrumentProfileId]);
  const audio = useAudioEngine({ analysis: {
    a4Hz: settings.a4FrequencyHz,
    ...clarityThresholdsForConfidence(settings.pitchConfidenceThreshold),
    ...(settings.inputLevelThreshold !== undefined ? { gateDb: settings.inputLevelThreshold } : {}),
  } });
  const latestAudioEvent = audio.latestEvent;
  const stopAudio = audio.stop;
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [message, setMessage] = useState('Changes save automatically');
  const [latencyState, setLatencyState] = useState<'idle' | 'running' | 'complete' | 'failed'>('idle');
  const [pitchCalibrationState, setPitchCalibrationState] = useState<PitchCalibrationState>('idle');
  const [pitchCalibrationStep, setPitchCalibrationStep] = useState(0);
  const [pitchCalibrationProgress, setPitchCalibrationProgress] = useState(0);
  const [pitchCalibrationHint, setPitchCalibrationHint] = useState('');
  const [pitchRecommendation, setPitchRecommendation] = useState<PitchToleranceRecommendation>();
  const [pendingImport, setPendingImport] = useState<DataExportEnvelope>();
  const acceptanceBand = pitchAcceptanceBand(settings.pitchToleranceCents);
  const [confirmClear, setConfirmClear] = useState(false);
  const [activeSection, setActiveSection] = useState<string>(SETTINGS_SECTIONS[0].id);
  const latencyOnsets = useRef<number[]>([]);
  const latencyUnsubscribe = useRef<(() => void) | undefined>(undefined);
  const pitchReadings = useRef<PitchResponseReading[]>([]);
  const pitchStep = useRef(0);
  const lastPitchReadingAt = useRef(-Infinity);
  const restoreDialogRef = useDialogFocus<HTMLElement>(Boolean(pendingImport), () => setPendingImport(undefined));
  const clearDialogRef = useDialogFocus<HTMLElement>(confirmClear, () => setConfirmClear(false));

  // Keep the section index in step with the scroll position, so the list says where you are.
  useEffect(() => {
    const scroller = document.querySelector('.app-main');
    if (!scroller) return;
    const update = () => {
      const containerTop = scroller.getBoundingClientRect().top;
      const measured = SETTINGS_SECTIONS.flatMap((section) => {
        const element = document.getElementById(section.id);
        return element ? [{ id: section.id, top: element.getBoundingClientRect().top - containerTop }] : [];
      });
      const next = activeSectionId(measured, scroller);
      if (next) setActiveSection(next);
    };
    update();
    scroller.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    return () => {
      scroller.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, []);

  const refreshDevices = async () => {
    try { setDevices((await navigator.mediaDevices?.enumerateDevices?.())?.filter((device) => device.kind === 'audioinput') ?? []); }
    catch { setDevices([]); }
  };
  useEffect(() => {
    void refreshDevices();
    const handleDeviceChange = () => void refreshDevices();
    navigator.mediaDevices?.addEventListener?.('devicechange', handleDeviceChange);
    return () => navigator.mediaDevices?.removeEventListener?.('devicechange', handleDeviceChange);
  }, []);

  useEffect(() => {
    if (pitchCalibrationState !== 'listening') return;
    const event = latestAudioEvent;
    if (event?.type === 'fault') {
      setPitchCalibrationState('failed');
      setPitchCalibrationHint(event.fault.message);
      void stopAudio();
      return;
    }
    if (event?.type !== 'pitch' || !event.observation.stable) return;
    const target = PITCH_RESPONSE_TARGETS[pitchStep.current];
    if (!target) return;
    const detectedMidi = event.observation.midiFloat;
    if (Math.round(detectedMidi) !== target.midi) {
      setPitchCalibrationHint(`Heard ${event.observation.noteName}${event.observation.octave}. Play ${target.note}: string ${target.stringNumber}, fret ${target.fret}.`);
      return;
    }
    if (event.observation.atContextTime - lastPitchReadingAt.current < 0.06) return;
    lastPitchReadingAt.current = event.observation.atContextTime;
    pitchReadings.current.push({ targetMidi: target.midi, detectedMidi });
    const targetReadingCount = pitchReadings.current.filter((reading) => reading.targetMidi === target.midi).length;
    setPitchCalibrationProgress(Math.min(MIN_READINGS_PER_TARGET, targetReadingCount));
    setPitchCalibrationHint('Hold it steady…');
    if (targetReadingCount < MIN_READINGS_PER_TARGET) return;

    const nextStep = pitchStep.current + 1;
    if (nextStep < PITCH_RESPONSE_TARGETS.length) {
      pitchStep.current = nextStep;
      setPitchCalibrationStep(nextStep);
      setPitchCalibrationProgress(0);
      const nextTarget = PITCH_RESPONSE_TARGETS[nextStep];
      setPitchCalibrationHint(`Now play ${nextTarget.note}: string ${nextTarget.stringNumber}, fret ${nextTarget.fret}.`);
      return;
    }

    try {
      const recommendation = derivePitchToleranceRecommendation(pitchReadings.current);
      setPitchRecommendation(recommendation);
      setPitchCalibrationState('recommended');
      setPitchCalibrationHint('Recommendation ready. Apply it or measure again.');
      setMessage(`Guitar response measured · recommended tolerance ${recommendation.recommendedToleranceCents}¢`);
    } catch (cause) {
      setPitchCalibrationState('failed');
      setPitchCalibrationHint(cause instanceof Error ? cause.message : 'Pitch response could not be measured.');
    }
    void stopAudio();
  }, [latestAudioEvent, pitchCalibrationState, stopAudio]);

  const changeMicrophone = async (deviceId: string) => {
    const calibrationKey = deviceId || 'default';
    const calibrations = await db.calibrations.where('inputDeviceId').equals(calibrationKey).toArray();
    const latest = calibrations.sort((left, right) => right.measuredAt.localeCompare(left.measuredAt))[0];
    audio.engine.configure({ gateDb: latest?.gateDb ?? -62 });
    await updateSettings({
      microphoneDeviceId: deviceId,
      noiseFloorRms: latest?.noiseFloorDb,
      inputLevelThreshold: latest?.gateDb,
      latencyCompensationMs: latest?.latencyCorrectionMs ?? 0,
    });
    setMessage(latest ? 'Loaded the saved calibration for this microphone' : 'Microphone selected · calibrate it in Tuner before scored practice');
  };

  const updateProfile = async (handedness: Handedness) => {
    if (!profile) return;
    await db.instrumentProfiles.put({ ...profile, handedness });
    setMessage(`Fretboard set to ${handedness}-handed`);
  };

  const calibrateLatency = async () => {
    setLatencyState('running');
    setMessage('Measuring eight short clicks');
    latencyOnsets.current = [];
    try {
      const input = await audio.startMicrophone({ deviceId: settings.microphoneDeviceId });
      const context = audio.engine.getAudioContext();
      if (!context) throw new Error('The audio clock could not start.');
      latencyUnsubscribe.current = audio.engine.subscribeEvents((event) => { if (event.type === 'envelope' && event.observation.type === 'onset') latencyOnsets.current.push(event.observation.atContextTime); });
      const probe = scheduleLatencyProbe(context, {
        count: 8,
        intervalMs: 400,
        startDelayMs: 200,
        output: getOutputBus(context, settings.outputVolume),
      });
      window.setTimeout(async () => {
        try {
          const result = deriveLoopbackLatency(probe.scheduledTimes, latencyOnsets.current, { inputDeviceId: input.deviceId, sampleRate: input.sampleRate });
          await updateSettings({ latencyCompensationMs: result.correctionMs });
          await db.calibrations.put({ id: `latency-${input.deviceId}-${input.sampleRate}`, inputDeviceId: input.deviceId, sampleRate: input.sampleRate, noiseFloorDb: settings.noiseFloorRms ?? -60, gateDb: settings.inputLevelThreshold ?? -62, latencyCorrectionMs: result.correctionMs, jitterMs: result.jitterMs, source: result.source, measuredAt: result.measuredAt });
          setLatencyState('complete'); setMessage(`Latency correction set to ${Math.round(result.correctionMs)} ms`);
        } catch {
          const contextWithOutput = context as AudioContext & { outputLatency?: number };
          const estimated = estimateBrowserLatency(contextWithOutput, input.settings);
          await updateSettings({ latencyCompensationMs: estimated.correctionMs });
          setLatencyState('failed'); setMessage(`Clicks were not measured reliably. Browser estimate: ${Math.round(estimated.correctionMs)} ms. You can adjust it manually.`);
        } finally {
          latencyUnsubscribe.current?.();
          await audio.stop();
        }
      }, 3800);
    } catch (cause) {
      setLatencyState('failed'); setMessage(cause instanceof Error ? cause.message : 'Latency calibration could not start.');
    }
  };

  const startPitchCalibration = async () => {
    pitchReadings.current = [];
    pitchStep.current = 0;
    lastPitchReadingAt.current = -Infinity;
    setPitchCalibrationStep(0);
    setPitchCalibrationProgress(0);
    setPitchRecommendation(undefined);
    setPitchCalibrationState('starting');
    setPitchCalibrationHint('Waiting for the microphone');
    try {
      await audio.startMicrophone({ deviceId: settings.microphoneDeviceId });
      const target = PITCH_RESPONSE_TARGETS[0];
      setPitchCalibrationState('listening');
      setPitchCalibrationHint(`Play ${target.note}: string ${target.stringNumber}, fret ${target.fret}. Let it ring cleanly.`);
    } catch (cause) {
      setPitchCalibrationState('failed');
      setPitchCalibrationHint(cause instanceof Error ? cause.message : 'Pitch response calibration could not start.');
    }
  };

  const cancelPitchCalibration = async () => {
    await audio.stop();
    setPitchCalibrationState('idle');
    setPitchCalibrationHint('');
  };

  const applyPitchRecommendation = async () => {
    if (!pitchRecommendation) return;
    await updateSettings({ pitchToleranceCents: pitchRecommendation.recommendedToleranceCents });
    setMessage(`Pitch tolerance set to ${pitchRecommendation.recommendedToleranceCents}¢`);
  };

  const readImport = async (file?: File) => {
    if (!file) return;
    try { setPendingImport(parseBackup(await file.text())); setMessage('Backup checked and ready to restore'); }
    catch (cause) { setPendingImport(undefined); setMessage(cause instanceof Error ? cause.message : 'Backup could not be read.'); }
  };

  const restoreImport = async () => {
    if (!pendingImport) return;
    try {
      downloadBackup(await exportBackup());
      await importBackup(pendingImport);
      window.location.reload();
    } catch (cause) { setMessage(cause instanceof Error ? cause.message : 'Import failed. No data was changed.'); setPendingImport(undefined); }
  };

  const scrollToSection = (sectionId: string) => {
    setActiveSection(sectionId);
    document.getElementById(sectionId)?.scrollIntoView({
      behavior: settings.reducedMotion === 'reduce' ? 'auto' : 'smooth',
      block: 'start',
    });
  };

  return (
    <div className="page settings-page">
      <header className="page-heading"><div><span className="eyebrow">Settings</span><h1>Keep the setup dependable.</h1><p>Audio, appearance and backups stay on this computer. Fretline has no account or cloud connection.</p></div><StatusBadge live="polite" tone={message.includes('failed') || message.includes('could not') ? 'danger' : 'neutral'}>{message}</StatusBadge></header>
      <div className="settings-layout">
        <nav aria-label="Settings sections">
          {SETTINGS_SECTIONS.map((section) => (
            <button
              aria-current={activeSection === section.id ? 'true' : undefined}
              className={activeSection === section.id ? 'is-current' : undefined}
              key={section.id}
              onClick={() => scrollToSection(section.id)}
              type="button"
            >
              {section.label}
            </button>
          ))}
        </nav>
        {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- Keyboard entry point for the settings scroll pane. */}
        <div aria-label="Settings details" className="settings-sections" role="region" tabIndex={0}>
          <section className="settings-section surface" id="audio-settings">
            <div className="settings-heading">
              <span className="eyebrow">Audio</span>
              <h2>Sound and tuning</h2>
              <p>Set what Fretline plays and how it listens. Microphone audio is analysed live and never recorded or stored.</p>
            </div>
            <div className="settings-fields">
              <label className="field">
                <span>Microphone device</span>
                <select onFocus={() => void refreshDevices()} onChange={(event) => void changeMicrophone(event.target.value)} value={settings.microphoneDeviceId ?? ''}>
                  <option value="">System default</option>
                  {devices.map((device, index) => <option key={device.deviceId || index} value={device.deviceId}>{device.label || `Input ${index + 1}`}</option>)}
                </select>
                <small>Device names appear after microphone permission is granted. Each input keeps its own calibration.</small>
              </label>
              <label className="field">
                <span>Concert pitch A4</span>
                <div className="unit-input">
                  <input max="466" min="415" onChange={(event) => void updateSettings({ a4FrequencyHz: Number(event.target.value) })} type="number" value={settings.a4FrequencyHz} />
                  <span>Hz</span>
                </div>
                <small>440 Hz is standard.</small>
              </label>
              <label className="field">
                <span>Assessment confidence</span>
                <div className="unit-input">
                  <input max="99" min="75" onChange={(event) => void updateSettings({ pitchConfidenceThreshold: Number(event.target.value) / 100 })} type="number" value={Math.round(settings.pitchConfidenceThreshold * 100)} />
                  <span>%</span>
                </div>
                <small>Lower only if normal clean notes are repeatedly ignored.</small>
              </label>
              <label className="field">
                <span>Pitch tolerance</span>
                <div className="unit-input">
                  <input
                    max={MAX_PITCH_TOLERANCE_CENTS}
                    min={MIN_PITCH_TOLERANCE_CENTS}
                    onChange={(event) => void updateSettings({ pitchToleranceCents: normalizePitchToleranceCents(Number(event.target.value)) })}
                    step="1"
                    type="number"
                    value={settings.pitchToleranceCents}
                  />
                  <span>cents</span>
                </div>
                <small>
                  How close a fretted target note must be in Practice and Learn.
                  Accepts {Math.abs(acceptanceBand.flatLimitCents)}¢ flat to {acceptanceBand.sharpLimitCents}¢ sharp —
                  fretting pushes notes sharp, so sharp gets more room. Adjacent semitones always remain wrong.
                </small>
              </label>
              <label className="field output-volume-field" htmlFor="output-volume">
                <span>Output volume</span>
                <div className="volume-control">
                  <input
                    aria-valuetext={`${Math.round(settings.outputVolume * 100)} percent`}
                    id="output-volume"
                    max="100"
                    min="0"
                    onChange={(event) => { const outputVolume = Number(event.target.value) / 100; const context = audio.engine.getAudioContext(); if (context) setOutputVolume(context, outputVolume); void updateSettings({ outputVolume }); }}
                    step="1"
                    type="range"
                    value={Math.round(settings.outputVolume * 100)}
                  />
                  <output>{Math.round(settings.outputVolume * 100)}%</output>
                </div>
                <small>Controls reference notes, metronome clicks and calibration sounds.</small>
              </label>
            </div>
            <div className="latency-panel pitch-response-panel">
              <div>
                <h3>Guitar response</h3>
                <p>Play four clean fretted notes across the neck. Fretline measures normal intonation and steadiness, then recommends a safe tolerance. It never shifts note identity.</p>
                {pitchCalibrationState === 'listening' ? (
                  <span className="mono">Note {pitchCalibrationStep + 1} of {PITCH_RESPONSE_TARGETS.length} · steady readings {pitchCalibrationProgress}/{MIN_READINGS_PER_TARGET}</span>
                ) : pitchRecommendation ? (
                  <span className="mono">Median {Math.round(pitchRecommendation.medianAbsoluteCents)}¢ · variation {Math.round(pitchRecommendation.variationCents)}¢ · recommended {pitchRecommendation.recommendedToleranceCents}¢</span>
                ) : (
                  <span className="mono">Accepting {Math.abs(acceptanceBand.flatLimitCents)}¢ flat to {acceptanceBand.sharpLimitCents}¢ sharp</span>
                )}
                {pitchCalibrationHint ? <small role={pitchCalibrationState === 'failed' ? 'alert' : 'status'}>{pitchCalibrationHint}</small> : null}
              </div>
              {pitchCalibrationState === 'starting' || pitchCalibrationState === 'listening' ? (
                <button className="button secondary" onClick={() => void cancelPitchCalibration()} type="button">Cancel measurement</button>
              ) : (
                <button className="button secondary" disabled={latencyState === 'running'} onClick={() => void startPitchCalibration()} type="button">{pitchCalibrationState === 'failed' || pitchCalibrationState === 'recommended' ? 'Measure again' : 'Measure guitar response'}</button>
              )}
              {pitchRecommendation ? (
                <button className="button" disabled={settings.pitchToleranceCents === pitchRecommendation.recommendedToleranceCents} onClick={() => void applyPitchRecommendation()} type="button">Use {pitchRecommendation.recommendedToleranceCents}¢</button>
              ) : null}
            </div>
            <div className="latency-panel">
              <div>
                <h3>Timing latency</h3>
                <p>Use laptop speakers briefly so the microphone can hear eight clicks. Switch back to headphones before scored practice.</p>
                <span className="mono">Current correction: {Math.round(settings.latencyCompensationMs)} ms</span>
              </div>
              <button className="button secondary" disabled={latencyState === 'running' || pitchCalibrationState === 'starting' || pitchCalibrationState === 'listening'} onClick={() => void calibrateLatency()} type="button">{latencyState === 'running' ? 'Measuring…' : 'Calibrate latency'}</button>
              <label className="field">
                <span>Manual correction</span>
                <div className="unit-input">
                  <input max="500" min="0" onChange={(event) => void updateSettings({ latencyCompensationMs: Number(event.target.value) })} type="number" value={Math.round(settings.latencyCompensationMs)} />
                  <span>ms</span>
                </div>
              </label>
            </div>
          </section>

          <section className="settings-section surface" id="display-settings"><div className="settings-heading"><span className="eyebrow">Display</span><h2>Appearance and fretboard</h2></div><div className="settings-fields"><label className="field"><span>Appearance</span><select onChange={(event) => void updateSettings({ appearance: event.target.value as typeof settings.appearance })} value={settings.appearance}><option value="system">Follow system</option><option value="light">Light</option><option value="dark">Dark</option></select></label><label className="field"><span>Fretboard orientation</span><select onChange={(event) => void updateProfile(event.target.value as Handedness)} value={profile?.handedness ?? 'right'}><option value="right">Right-handed</option><option value="left">Left-handed</option></select></label><label className="field"><span>Motion</span><select onChange={(event) => void updateSettings({ reducedMotion: event.target.value as typeof settings.reducedMotion })} value={settings.reducedMotion}><option value="system">Follow system</option><option value="reduce">Reduce motion</option><option value="no-preference">Allow subtle motion</option></select></label></div><div className="settings-checks"><label className="check-row"><input checked={settings.showNoteNames} onChange={(event) => void updateSettings({ showNoteNames: event.target.checked })} type="checkbox" /> Show note names by default</label><label className="check-row"><input checked={settings.showIntervals} onChange={(event) => void updateSettings({ showIntervals: event.target.checked })} type="checkbox" /> Show interval labels by default</label></div></section>

          <section className="settings-section surface" id="data-settings"><div className="settings-heading"><span className="eyebrow">Data</span><h2>Save and restore progress</h2><p>Save one progress file whenever you finish practising. Keep it in iCloud Drive, Google Drive, Dropbox, or another folder you control so your record does not depend on this browser.</p></div><div className="data-actions"><div><strong>Save progress file</strong><span>Includes settings, calibration, sessions, journal, track progress, favourites, notes and library edits.</span><button className="button secondary" onClick={() => void exportBackup().then(downloadBackup)} type="button">Download progress file</button></div><div><strong>Restore progress file</strong><span>Use your saved file on this or another device. Fretline checks it and downloads a safety copy of the current data before restoring.</span><label className="button secondary import-button">Choose progress file<input accept="application/json,.json" onChange={(event) => void readImport(event.target.files?.[0])} type="file" /></label></div><div><strong>Restore the curated track list</strong><span>Restores all 66 picked riffs, solos and songs without deleting your journal.</span><button className="button secondary" onClick={() => void resetSampleData().then(() => setMessage('Curated library reset'))} type="button">Restore all tracks</button></div><div className="danger-zone"><strong>Restart all progress</strong><span>Removes practice history, settings and library edits, then starts fresh with all 66 curated tracks.</span><button className="button danger" onClick={() => setConfirmClear(true)} type="button">Restart all progress</button></div></div></section>

          <section className="settings-section surface" id="about-settings"><div className="settings-heading"><span className="eyebrow">About</span><h2>Electric guitar MVP</h2></div><dl className="about-list"><div><dt>Instrument</dt><dd>Electric guitar · standard E A D G B E · {profile?.fretCount ?? 24} frets</dd></div><div><dt>Storage</dt><dd>IndexedDB in this browser origin</dd></div><div><dt>Audio range</dt><dd>E2 to E6 · monophonic notes only</dd></div><div><dt>Browser target</dt><dd>Current Chrome first; current Safari compatibility</dd></div><div><dt>Assessment limit</dt><dd>Pitch and onset timing only—not chord identity, tone, buzz or technique</dd></div></dl>{import.meta.env.DEV ? <label className="check-row dev-setting"><input checked={settings.syntheticInputEnabled} onChange={(event) => void updateSettings({ syntheticInputEnabled: event.target.checked })} type="checkbox" /> Enable synthetic-input shortcuts <small>Development build only</small></label> : null}</section>
        </div>
      </div>
      {pendingImport ? <div className="dialog-backdrop"><section aria-labelledby="restore-title" aria-modal="true" className="dialog" ref={restoreDialogRef} role="dialog" tabIndex={-1}><h2 id="restore-title">Restore this backup?</h2><p>The backup was exported {new Date(pendingImport.exportedAt).toLocaleString()}. Your current data will download first, then be replaced.</p><div className="button-row dialog-actions"><button className="button" onClick={() => void restoreImport()} type="button">Download current data and restore</button><button className="button secondary" onClick={() => setPendingImport(undefined)} type="button">Cancel</button></div></section></div> : null}
      {confirmClear ? <div className="dialog-backdrop"><section aria-labelledby="clear-title" aria-modal="true" className="dialog" ref={clearDialogRef} role="dialog" tabIndex={-1}><h2 id="clear-title">Restart all Fretline progress?</h2><p>This removes your history, settings and edits from this browser. All 66 curated tracks will be restored. Download a progress file first if you may want the current record later.</p><div className="button-row dialog-actions"><button className="button danger" onClick={() => void clearAllData().then(() => window.location.reload())} type="button">Restart progress</button><button className="button secondary" onClick={() => setConfirmClear(false)} type="button">Keep my progress</button></div></section></div> : null}
    </div>
  );
}
