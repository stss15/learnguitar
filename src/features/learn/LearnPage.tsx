import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { Exercise, ExerciseDirection, GuitarStringNumber } from '../../domain';
import { useApp } from '../../app/AppProvider';
import { useAudioEngine } from '../../audio/useAudioEngine';
import { clarityThresholdsForConfidence } from '../../audio/types';
import { ReferenceTonePlayer } from '../../audio/referenceTone';
import { getOutputBus } from '../../audio/outputBus';
import { AudioLevelMeter, Fretboard, StatusBadge, TabStrip, type FretboardPosition } from '../../components';
import { useDialogFocus } from '../../hooks/useDialogFocus';
import { db } from '../../persistence/database';
import { createCustomScaleDefinition, generateScaleBoxExercise, STANDARD_TUNING } from '../../music';
import { classifyPitchAgainstTarget, describePitchMiss } from '../../scoring/pitchTolerance';
import {
  EXERCISE_TYPE_OPTIONS,
  KEY_OPTIONS,
  buildExercise,
  defaultExerciseSelection,
  patternOptions,
  triadVoicingOptions,
  type CatalogExerciseType,
  type ExerciseSelection,
} from '../exercises/catalog';
import './learn.css';

const stringIndex = (stringNumber: GuitarStringNumber) => stringNumber - 1;

function visibleFretRange(exercise: Exercise): [number, number] {
  const frets = exercise.steps.map((step) => step.fret);
  const minimum = Math.max(0, Math.min(...frets) - 1);
  return [minimum, Math.max(...frets) + 1];
}

async function playOne(midi: number, a4FrequencyHz: number, outputVolume: number) {
  const AudioContextConstructor = window.AudioContext ?? (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioContextConstructor) return;
  const context = new AudioContextConstructor({ latencyHint: 'interactive' });
  await context.resume();
  const player = new ReferenceTonePlayer(
    context,
    getOutputBus(context, outputVolume),
  );
  player.playMidi(midi, { a4Hz: a4FrequencyHz, durationSeconds: 1.1 });
  await new Promise<void>((resolve) => window.setTimeout(resolve, 1250));
  player.dispose();
  await context.close();
}

export function LearnPage() {
  const { activeSession, beginBlockActivity, completeBlockActivity, settings, updateSettings } = useApp();
  const profile = useLiveQuery(() => db.instrumentProfiles.get(settings.instrumentProfileId), [settings.instrumentProfileId]);
  const savedCustomExercises = useLiveQuery(() => db.exercises.where('source').equals('custom').toArray(), [], []);
  const [selection, setSelection] = useState<ExerciseSelection>(defaultExerciseSelection);
  const [customExerciseId, setCustomExerciseId] = useState('');
  const generated = useMemo(() => buildExercise(selection, settings.accidentalPreference), [selection, settings.accidentalPreference]);
  const exercise = savedCustomExercises.find((item) => item.id === customExerciseId) ?? generated;
  const [stepIndex, setStepIndex] = useState(0);
  const [completed, setCompleted] = useState<Set<number>>(new Set());
  const [listening, setListening] = useState(false);
  const [playbackBpm, setPlaybackBpm] = useState(80);
  const [demoPlaying, setDemoPlaying] = useState(false);
  const [audioMessage, setAudioMessage] = useState('Microphone is off');
  const [inputLevel, setInputLevel] = useState(0);
  const [confidence, setConfidence] = useState(0);
  const [lastPitch, setLastPitch] = useState<string>();
  const [showCustom, setShowCustom] = useState(false);
  const [customName, setCustomName] = useState('My scale');
  const [customIntervals, setCustomIntervals] = useState('0, 2, 3, 5, 7, 8, 10');
  const [customFrets, setCustomFrets] = useState<[number, number]>([5, 9]);
  const [customStrings, setCustomStrings] = useState<GuitarStringNumber[]>([6, 5, 4, 3, 2, 1]);
  const demoTimers = useRef<number[]>([]);
  const appliedGuidedActivity = useRef<string | undefined>(undefined);
  const [restoredExerciseId, setRestoredExerciseId] = useState<string>();
  const audio = useAudioEngine({ analysis: {
    a4Hz: settings.a4FrequencyHz,
    ...clarityThresholdsForConfidence(settings.pitchConfidenceThreshold),
    ...(settings.inputLevelThreshold !== undefined ? { gateDb: settings.inputLevelThreshold } : {}),
  } });
  const pauseAudio = audio.pause;
  const customDialogRef = useDialogFocus<HTMLElement>(showCustom, () => setShowCustom(false));

  const guidedBlock = activeSession?.completedBlocks[activeSession.activeBlockIndex];
  const guidedLearn = guidedBlock?.selectedActivity?.kind === 'learn-scale';

  useEffect(() => {
    const selected = guidedBlock?.selectedActivity;
    if (!guidedLearn || !selected?.exercisePreset || appliedGuidedActivity.current === selected.id) return;
    appliedGuidedActivity.current = selected.id;
    setCustomExerciseId('');
    setSelection(selected.exercisePreset);
  }, [guidedBlock?.selectedActivity, guidedLearn]);

  useEffect(() => {
    let cancelled = false;
    setStepIndex(0);
    setCompleted(new Set());
    setRestoredExerciseId(undefined);
    void db.metadata.get('learnProgress').then((record) => {
      const value = record?.value as { exerciseId?: unknown; stepIndex?: unknown; completed?: unknown } | undefined;
      if (cancelled || value?.exerciseId !== exercise.id) return;
      const savedIndex = typeof value.stepIndex === 'number' ? Math.min(Math.max(0, value.stepIndex), exercise.steps.length - 1) : 0;
      const savedCompleted = Array.isArray(value.completed) ? value.completed.filter((item): item is number => Number.isInteger(item) && item >= 0 && item < exercise.steps.length) : [];
      setStepIndex(savedIndex);
      setCompleted(new Set(savedCompleted));
      setAudioMessage(savedCompleted.length ? `Continued at note ${savedIndex + 1}` : 'Microphone is off');
    }).finally(() => { if (!cancelled) setRestoredExerciseId(exercise.id); });
    return () => { cancelled = true; };
  }, [exercise.id, exercise.steps.length]);

  useEffect(() => {
    if (restoredExerciseId !== exercise.id) return;
    const timeout = window.setTimeout(() => {
      void db.metadata.put({ key: 'learnProgress', value: { exerciseId: exercise.id, stepIndex, completed: [...completed], updatedAt: new Date().toISOString() } });
    }, 250);
    return () => window.clearTimeout(timeout);
  }, [completed, exercise.id, restoredExerciseId, stepIndex]);

  useEffect(() => {
    if (settings.lastExerciseId !== exercise.id) void updateSettings({ lastExerciseId: exercise.id });
  }, [exercise.id, settings.lastExerciseId, updateSettings]);

  useEffect(() => {
    const event = audio.latestEvent;
    if (!event) return;
    if (event.type === 'level') {
      setInputLevel(Math.min(1, Math.max(0, (event.observation.rmsDb + 70) / 65)));
    }
    if (event.type === 'pitch') {
      setConfidence(event.observation.clarity);
      setLastPitch(`${event.observation.noteName}${event.observation.octave} · ${Math.round(event.observation.cents)}¢`);
    }
    if (event.type === 'fault') {
      setListening(false);
      setAudioMessage(`${event.fault.message} Listening stopped; this note was not counted.`);
      return;
    }
    if (!listening || demoPlaying || event.type !== 'note' || event.note.status !== 'confirmed' || !event.note.pitch) return;
    const target = exercise.steps[stepIndex];
    if (!target) return;
    const pitchMatch = classifyPitchAgainstTarget(
      event.note.pitch.midiFloat,
      target.midi,
      settings.pitchToleranceCents,
    );
    if (pitchMatch.kind === 'within-tolerance') {
      if (guidedLearn && guidedBlock?.phase === 'ready') beginBlockActivity(guidedBlock.blockId);
      setCompleted((current) => new Set(current).add(stepIndex));
      setAudioMessage(`Accepted ${target.noteName}${target.octave}`);
      if (stepIndex >= exercise.steps.length - 1) {
        setAudioMessage('Pattern complete');
        if (guidedLearn && guidedBlock) window.setTimeout(() => completeBlockActivity(guidedBlock.blockId), 220);
      } else {
        window.setTimeout(() => setStepIndex((index) => Math.min(exercise.steps.length - 1, index + 1)), 180);
      }
    } else if (pitchMatch.kind === 'same-note-out-of-tune') {
      setAudioMessage(`Right note · ${describePitchMiss(pitchMatch.centsDelta)}`);
    } else {
      const direction = event.note.pitch.midiFloat < target.midi ? 'lower' : 'higher';
      setAudioMessage(`${event.note.pitch.noteName}${event.note.pitch.octave} is ${direction} than the target`);
    }
  }, [audio.latestEvent, beginBlockActivity, completeBlockActivity, demoPlaying, exercise.steps, guidedBlock, guidedLearn, listening, settings.pitchToleranceCents, stepIndex]);

  useEffect(() => {
    const pauseWhenHidden = () => {
      if (!document.hidden || !listening) return;
      void pauseAudio();
      setListening(false);
      setAudioMessage('Listening paused when this tab lost focus. Resume when you are ready.');
    };
    document.addEventListener('visibilitychange', pauseWhenHidden);
    return () => document.removeEventListener('visibilitychange', pauseWhenHidden);
  }, [listening, pauseAudio]);

  useEffect(() => () => demoTimers.current.forEach(window.clearTimeout), []);

  const current = exercise.steps[stepIndex];
  const range = visibleFretRange(exercise);
  const positions: FretboardPosition[] = exercise.steps.map((step, index) => ({
    id: `${step.id}-${index}`,
    stringIndex: stringIndex(step.stringNumber),
    fret: step.fret,
    note: step.noteName,
    interval: step.degreeLabel,
    isRoot: step.isRoot,
    state: index === stepIndex ? 'current' : index === stepIndex - 1 ? 'previous' : index === stepIndex + 1 ? 'next' : completed.has(index) ? 'correct' : 'default',
    ariaLabel: `${step.noteName}${step.octave}, string ${step.stringNumber}, fret ${step.fret}`,
  }));
  const directionSummary = selection.direction === 'ascending-descending'
    ? 'Up and down'
    : selection.direction === 'ascending'
      ? 'Ascending'
      : 'Descending';

  const toggleListening = async () => {
    if (listening) {
      await audio.pause();
      setListening(false);
      setAudioMessage('Listening paused');
      return;
    }
    try {
      if (audio.state === 'paused') await audio.resume();
      else if (audio.state !== 'running') await audio.startMicrophone({ deviceId: settings.microphoneDeviceId });
      setListening(true);
      setAudioMessage('Listening for the target note');
    } catch (cause) {
      setAudioMessage(cause instanceof Error ? cause.message : 'Microphone could not be started');
    }
  };

  const playDemo = () => {
    if (demoPlaying) {
      demoTimers.current.forEach(window.clearTimeout);
      demoTimers.current = [];
      setDemoPlaying(false);
      return;
    }
    if (listening) {
      void audio.pause();
      setListening(false);
    }
    const AudioContextConstructor = window.AudioContext ?? (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextConstructor) return;
    const context = new AudioContextConstructor({ latencyHint: 'interactive' });
    const player = new ReferenceTonePlayer(
      context,
      getOutputBus(context, settings.outputVolume),
    );
    const seconds = 60 / playbackBpm;
    player.playSequence(exercise.steps.map((step) => step.midi), { stepSeconds: seconds, a4Hz: settings.a4FrequencyHz });
    setDemoPlaying(true);
    demoTimers.current = exercise.steps.map((_, index) => window.setTimeout(() => setStepIndex(index), (0.1 + index * seconds) * 1000));
    demoTimers.current.push(window.setTimeout(() => {
      setDemoPlaying(false);
      player.dispose();
      void context.close();
    }, (0.2 + exercise.steps.length * seconds) * 1000));
  };

  const replayTarget = async () => {
    if (!current) return;
    const shouldResume = listening;
    if (shouldResume) {
      await audio.pause();
      setListening(false);
    }
    setAudioMessage('Playing the reference · microphone paused');
    await playOne(
      current.midi,
      settings.a4FrequencyHz,
      settings.outputVolume,
    );
    await new Promise<void>((resolve) => window.setTimeout(resolve, 180));
    if (shouldResume) {
      await audio.resume();
      setListening(true);
      setAudioMessage('Listening for the target note');
    } else {
      setAudioMessage('Reference finished · microphone is off');
    }
  };

  const manualNext = () => {
    if (guidedLearn && guidedBlock?.phase === 'ready') beginBlockActivity(guidedBlock.blockId);
    setCompleted((currentCompleted) => new Set(currentCompleted).add(stepIndex));
    if (stepIndex >= exercise.steps.length - 1) {
      setAudioMessage('Pattern complete with manual fallback');
      if (guidedLearn && guidedBlock) window.setTimeout(() => completeBlockActivity(guidedBlock.blockId), 120);
      return;
    }
    setStepIndex((index) => Math.min(exercise.steps.length - 1, index + 1));
    setAudioMessage('Advanced manually');
  };

  const saveCustomExercise = async () => {
    try {
      const intervals = customIntervals.split(/[\s,]+/).filter(Boolean).map(Number);
      const definition = createCustomScaleDefinition(`custom-scale-${crypto.randomUUID()}`, customName.trim() || 'My scale', intervals);
      const custom = generateScaleBoxExercise({
        definition,
        keyPitchClass: selection.keyPitchClass,
        tuning: STANDARD_TUNING,
        direction: selection.direction,
        startFret: customFrets[0],
        endFret: customFrets[1],
        strings: customStrings,
        source: 'custom',
      });
      await db.exercises.put(custom);
      setCustomExerciseId(custom.id);
      setShowCustom(false);
    } catch (cause) {
      setAudioMessage(cause instanceof Error ? cause.message : 'The custom scale could not be created.');
    }
  };

  return (
    <div className="page learn-page">
      <header className="page-heading learn-page-heading">
        <div>
          <span className="eyebrow">Learn</span>
          <h1>One clear note at a time.</h1>
          <p>See the position, hear the target if needed, then play it cleanly.</p>
        </div>
      </header>

      <details className="practice-options learn-options">
        <summary>
          <span>Exercise setup</span>
          <strong>{exercise.title}</strong>
          <small>{directionSummary}</small>
        </summary>
        <section className="exercise-chooser" aria-label="Exercise selection">
          <label className="field">
            <span>Exercise</span>
            <select onChange={(event) => { const value = event.target.value; if (value.startsWith('custom:')) setCustomExerciseId(value.slice(7)); else { setCustomExerciseId(''); setSelection((currentSelection) => ({ ...currentSelection, type: value as CatalogExerciseType, patternIndex: 0, voicingIndex: 0 })); } }} value={customExerciseId ? `custom:${customExerciseId}` : selection.type}>
              <optgroup label="Scales, triads and CAGED">
                {EXERCISE_TYPE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </optgroup>
              {savedCustomExercises.length ? <optgroup label="Your exercises">{savedCustomExercises.map((item) => <option key={item.id} value={`custom:${item.id}`}>{item.title}</option>)}</optgroup> : null}
            </select>
          </label>
          <label className="field">
            <span>Key</span>
            <select onChange={(event) => setSelection((currentSelection) => ({ ...currentSelection, keyPitchClass: Number(event.target.value), voicingIndex: 0 }))} value={selection.keyPitchClass}>
              {KEY_OPTIONS.map((key, index) => <option key={key} value={index}>{key}</option>)}
            </select>
          </label>
          {!customExerciseId && (selection.type.includes('pentatonic') || selection.type === 'caged') ? (
            <label className="field">
              <span>{selection.type === 'caged' ? 'Shape' : 'Position'}</span>
              <select onChange={(event) => setSelection((currentSelection) => selection.type === 'caged' ? { ...currentSelection, cagedIndex: Number(event.target.value) } : { ...currentSelection, patternIndex: Number(event.target.value) })} value={selection.type === 'caged' ? selection.cagedIndex : selection.patternIndex}>
                {patternOptions(selection.type).map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select>
            </label>
          ) : null}
          {!customExerciseId && selection.type.includes('triad') ? (
            <label className="field">
              <span>Inversion</span>
              <select onChange={(event) => setSelection((currentSelection) => ({ ...currentSelection, inversion: event.target.value as ExerciseSelection['inversion'], voicingIndex: 0 }))} value={selection.inversion}>
                <option value="root">Root position</option><option value="first">First inversion</option><option value="second">Second inversion</option>
              </select>
            </label>
          ) : null}
          {!customExerciseId && selection.type.includes('triad') ? (
            <label className="field">
              <span>String set / voicing</span>
              <select onChange={(event) => setSelection((currentSelection) => ({ ...currentSelection, voicingIndex: Number(event.target.value) }))} value={selection.voicingIndex}>
                {triadVoicingOptions(selection).map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select>
            </label>
          ) : null}
          <label className="field">
            <span>Direction</span>
            <select onChange={(event) => setSelection((currentSelection) => ({ ...currentSelection, direction: event.target.value as ExerciseDirection }))} value={selection.direction}>
              <option value="ascending">Ascending</option><option value="descending">Descending</option><option value="ascending-descending">Up and down</option>
            </select>
          </label>
          <button className="button tertiary compact exercise-custom-action" onClick={() => setShowCustom(true)} type="button">Create custom scale</button>
        </section>
      </details>

      <section className="learn-workspace surface" aria-labelledby="exercise-title">
        <div className="learn-stage">
          <div className="learn-cue">
            <div className="learn-cue-heading">
              <span className="eyebrow">Step {stepIndex + 1} of {exercise.steps.length}</span>
              <h2 id="exercise-title">{exercise.title}</h2>
            </div>
            <div className="target-note">
              <span>Play</span>
              <strong>{current?.noteName}<sup>{current?.octave}</sup></strong>
              <small>Interval {current?.degreeLabel} · string {current?.stringNumber}, fret {current?.fret}</small>
            </div>
            <StatusBadge className="learn-feedback" live="polite" tone={audioMessage.startsWith('Accepted') ? 'positive' : listening ? 'accent' : 'neutral'}>{audioMessage}</StatusBadge>
            <button className="button learn-listen-action" onClick={() => void toggleListening()} type="button">{listening ? 'Pause listening' : 'Start listening'}</button>
          </div>
          <div className="learn-instrument">
            <Fretboard
              className="learn-fretboard"
              endFret={range[1]}
              handedness={profile?.handedness ?? 'right'}
              liveAnnouncement={current ? `Target ${current.noteName}${current.octave}, string ${current.stringNumber}, fret ${current.fret}` : undefined}
              positions={positions}
              showIntervals={settings.showIntervals}
              showNoteNames={settings.showNoteNames}
              startFret={range[0]}
            />
            <div className="learn-tab-region">
              <span>Pattern map</span>
              <TabStrip className="learn-tabstrip" currentIndex={stepIndex} steps={exercise.steps.map((step) => ({ id: step.id, fret: step.fret, stringIndex: stringIndex(step.stringNumber), note: `${step.noteName}${step.octave}`, interval: step.degreeLabel }))} />
            </div>
          </div>
        </div>

        <div className="learn-controls">
          <div className="button-row">
            <button className="button secondary" disabled={stepIndex === 0} onClick={() => setStepIndex((index) => Math.max(0, index - 1))} type="button">Previous note</button>
            <button className="button secondary" onClick={() => void replayTarget()} type="button">Replay target</button>
            <button className="button tertiary" onClick={manualNext} type="button">{stepIndex >= exercise.steps.length - 1 ? 'Complete exercise' : 'Manual next'}</button>
          </div>
          <div className="label-controls">
            <label className="check-row"><input checked={settings.showNoteNames} onChange={(event) => void updateSettings({ showNoteNames: event.target.checked })} type="checkbox" /> Note names</label>
            <label className="check-row"><input checked={settings.showIntervals} onChange={(event) => void updateSettings({ showIntervals: event.target.checked })} type="checkbox" /> Intervals</label>
            <button className="button tertiary compact" onClick={() => { setStepIndex(0); setCompleted(new Set()); }} type="button">Restart</button>
          </div>
        </div>

        <details className="learn-demo">
          <summary><span>Hear the full pattern</span><small>{playbackBpm} BPM</small></summary>
          <div className="demo-row">
            <p className="quiet">The fretboard and tab follow a clean reference tone. Listening pauses during playback.</p>
            <label className="playback-speed">Speed <input max="160" min="40" onChange={(event) => setPlaybackBpm(Number(event.target.value))} type="range" value={playbackBpm} /> <span className="mono">{playbackBpm} BPM</span></label>
            <button className="button secondary" onClick={playDemo} type="button">{demoPlaying ? 'Stop demonstration' : 'Play demonstration'}</button>
          </div>
        </details>

        <details className="audio-detail">
          <summary>Input details</summary>
          <div className="audio-detail-body">
            <AudioLevelMeter confidence={confidence} level={inputLevel} showValue />
            <span className="mono">{lastPitch ?? 'No stable pitch yet'}</span>
          </div>
        </details>
      </section>

      {showCustom ? (
        <div className="dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowCustom(false); }}>
          <section aria-labelledby="custom-scale-title" aria-modal="true" className="dialog" ref={customDialogRef} role="dialog" tabIndex={-1}>
            <h2 id="custom-scale-title">Create a custom scale exercise</h2>
            <p className="muted">Enter semitone intervals from the root. Fretline generates and checks every note.</p>
            <div className="form-grid">
              <label className="field"><span>Name</span><input onChange={(event) => setCustomName(event.target.value)} value={customName} /></label>
              <label className="field"><span>Intervals</span><input aria-describedby="interval-help" onChange={(event) => setCustomIntervals(event.target.value)} value={customIntervals} /><small id="interval-help">Example: 0, 2, 3, 5, 7, 8, 10</small></label>
              <label className="field"><span>Start fret</span><input max="20" min="0" onChange={(event) => setCustomFrets(([, end]) => [Number(event.target.value), end])} type="number" value={customFrets[0]} /></label>
              <label className="field"><span>End fret</span><input max="24" min={customFrets[0]} onChange={(event) => setCustomFrets(([start]) => [start, Number(event.target.value)])} type="number" value={customFrets[1]} /></label>
            </div>
            <fieldset className="string-choices"><legend>Strings</legend>{([6, 5, 4, 3, 2, 1] as GuitarStringNumber[]).map((string) => <label className="check-row" key={string}><input checked={customStrings.includes(string)} onChange={(event) => setCustomStrings((current) => event.target.checked ? [...current, string].sort((a, b) => b - a) : current.filter((value) => value !== string))} type="checkbox" /> {string}</label>)}</fieldset>
            <div className="button-row dialog-actions"><button className="button" disabled={!customStrings.length} onClick={() => void saveCustomExercise()} type="button">Create exercise</button><button className="button secondary" onClick={() => setShowCustom(false)} type="button">Cancel</button></div>
          </section>
        </div>
      ) : null}
    </div>
  );
}
