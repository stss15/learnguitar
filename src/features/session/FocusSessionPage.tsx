import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Link } from '../../app/router';
import { useApp } from '../../app/AppProvider';
import { ReferenceTonePlayer } from '../../audio/referenceTone';
import { MetronomeScheduler } from '../../audio/metronome';
import { getOutputBus } from '../../audio/outputBus';
import { SyntheticPcmSource, type SyntheticScript } from '../../audio/synthetic';
import { useAudioEngine } from '../../audio/useAudioEngine';
import { clarityThresholdsForConfidence } from '../../audio/types';
import type { PracticeRating, SessionActivityKind, SessionReflection } from '../../domain';
import { AppMark, formatTimer, Fretboard, PracticeRail, SongProgressMeter, StatusBadge, TimerDisplay } from '../../components';
import { useDialogFocus } from '../../hooks/useDialogFocus';
import { db } from '../../persistence/database';
import { currentPracticeDayStreak } from '../journal/journalDashboard';
import { activityOptionsForBlock, DIRECTED_ROLE_COPY } from './sessionPlan';
import { sessionActivityDiagram } from './activityDiagram';
import './focusSession.css';

const statusLabel = {
  planning: 'Choose',
  active: 'Playing',
  paused: 'Paused',
  reflecting: 'Review',
  completed: 'Complete',
  'ended-early': 'Ended early',
} as const;

const choiceHeading = {
  'warm-up': 'Choose a warm-up',
  technique: 'Choose today’s scale work',
  music: 'Choose what to play',
  closing: 'Choose a finish',
} as const;

type CallRepeatState = 'idle' | 'playing' | 'settling' | 'listening' | 'matched' | 'retry' | 'complete';
const CALL_SCALE_NOTES = {
  'a-minor-pentatonic': [57, 60, 62, 64, 67],
  'e-minor-pentatonic': [52, 55, 57, 59, 62],
} as const;
const CALL_PATTERNS = [[0], [1, 0], [0, 2, 1], [3, 1, 2, 0]] as const;
const RATING_DIMENSIONS = [
  { key: 'focusRating', label: 'Focus', low: 'Scattered', high: 'Fully focused' },
  { key: 'enjoymentRating', label: 'Enjoyment', low: 'Not enjoyable', high: 'Really enjoyable' },
  { key: 'progressRating', label: 'Progress', low: 'Stood still', high: 'Moved forward' },
] as const;
type RatingKey = typeof RATING_DIMENSIONS[number]['key'];
type RatingValues = Partial<Record<RatingKey, PracticeRating>>;

function ReflectionRatings({
  idPrefix,
  onChange,
  values,
}: {
  idPrefix: string;
  onChange: (key: RatingKey, value: PracticeRating) => void;
  values: RatingValues;
}) {
  return (
    <div className="reflection-ratings">
      {RATING_DIMENSIONS.map((dimension) => (
        <fieldset className="reflection-rating" key={dimension.key}>
          <legend>{dimension.label}</legend>
          <div>
            {([1, 2, 3, 4, 5] as const).map((value) => (
              <label key={value}>
                <input
                  checked={values[dimension.key] === value}
                  name={`${idPrefix}-${dimension.key}`}
                  onChange={() => onChange(dimension.key, value)}
                  required
                  type="radio"
                  value={value}
                />
                <span aria-hidden="true">★</span>
                <span className="sr-only">{value} out of 5</span>
              </label>
            ))}
          </div>
          <small><span>{dimension.low}</span><span>{dimension.high}</span></small>
        </fieldset>
      ))}
    </div>
  );
}

function syntheticCallResponse(sequence: readonly number[]): SyntheticScript {
  return {
    sampleRate: 48_000,
    segments: [
      { type: 'silence', durationMs: 160 },
      ...sequence.flatMap((midi) => [
        // Keep development responses long enough for the analyser worker to
        // confirm each note even when the full browser suite is under load.
        { type: 'tone' as const, midi, durationMs: 1_100, gain: 0.24 },
        { type: 'silence' as const, durationMs: 260 },
      ]),
      { type: 'silence', durationMs: 360 },
    ],
  };
}

function beginLabel(kind: SessionActivityKind): string {
  if (kind === 'riff' || kind === 'solo' || kind === 'song') return 'Begin playing';
  if (kind === 'ear-call-repeat') return 'Begin recall';
  if (kind === 'spider') return 'Begin warm-up';
  return 'Begin activity';
}

function routeLabel(kind: SessionActivityKind): string {
  if (kind === 'learn-scale') return 'Open Learn';
  if (kind === 'practice-scale') return 'Set tempo';
  if (kind === 'ear-find') return 'Open Ear Training';
  if (kind === 'rhythm') return 'Open Rhythm';
  if (kind === 'tuner') return 'Open Tuner';
  return 'Open activity';
}

function activeTimeLabel(seconds: number): string {
  if (seconds < 60) return `${seconds} second${seconds === 1 ? '' : 's'}`;
  const minutes = Math.round(seconds / 60);
  return `${minutes} minute${minutes === 1 ? '' : 's'}`;
}

export function FocusSessionPage() {
  const {
    activeSession,
    beginBlockActivity,
    completeBlockActivity,
    endSession,
    lastCompletedSession,
    pauseSession,
    resetBlockChoice,
    resumeSession,
    selectSessionActivity,
    settings,
    skipBlock,
    updateSettings,
  } = useApp();
  const routine = useLiveQuery(() => activeSession?.routineId ? db.routines.get(activeSession.routineId) : undefined, [activeSession?.routineId]);
  const libraryItems = useLiveQuery(() => db.libraryItems.orderBy('sortOrder').toArray(), [], []);
  const instrumentProfile = useLiveQuery(() => db.instrumentProfiles.get(settings.instrumentProfileId), [settings.instrumentProfileId]);
  const journalDates = useLiveQuery(
    () => db.journalEntries.toArray().then((entries) => entries.map((entry) => entry.date)),
    [],
    [],
  );
  const [showEnd, setShowEnd] = useState(false);
  const endDialogRef = useDialogFocus<HTMLElement>(showEnd, () => setShowEnd(false));
  const [note, setNote] = useState('');
  const [ratings, setRatings] = useState<RatingValues>({});
  const [announcement, setAnnouncement] = useState('');
  const [previousBlock, setPreviousBlock] = useState(activeSession?.activeBlockIndex ?? 0);
  const [callPlaying, setCallPlaying] = useState(false);
  const [callScale, setCallScale] = useState<keyof typeof CALL_SCALE_NOTES>('a-minor-pentatonic');
  const [callLevel, setCallLevel] = useState(1);
  const [callStep, setCallStep] = useState(0);
  const [callState, setCallState] = useState<CallRepeatState>('idle');
  const [callFeedback, setCallFeedback] = useState('Hear the call, then play it back before the listening window closes.');
  const callCleanup = useRef<(() => void) | undefined>(undefined);
  const processedCallNotes = useRef(new Set<string>());
  const reflectionHeading = useRef<HTMLHeadingElement | null>(null);
  const [warmupBpm, setWarmupBpm] = useState(
    settings.recentBpmByExercise['guided-spider'] ?? 70,
  );
  const [warmupMetronomeEnabled, setWarmupMetronomeEnabled] = useState(false);
  const warmupMetronome = useRef<MetronomeScheduler | undefined>(undefined);
  const warmupAudioContext = useRef<AudioContext | undefined>(undefined);
  const callAudio = useAudioEngine({ analysis: {
    a4Hz: settings.a4FrequencyHz,
    ...clarityThresholdsForConfidence(settings.pitchConfidenceThreshold),
    ...(settings.inputLevelThreshold !== undefined ? { gateDb: settings.inputLevelThreshold } : {}),
  } });
  const latestCallEvent = callAudio.latestEvent;
  const stopCallAudio = callAudio.stop;
  const callSequence = useMemo(() => {
    const notes = CALL_SCALE_NOTES[callScale];
    return CALL_PATTERNS[callLevel - 1].map((index) => notes[index]);
  }, [callLevel, callScale]);

  useEffect(() => {
    document.title = 'Guided practice · Fretline';
  }, []);

  useEffect(() => {
    if (!activeSession || activeSession.activeBlockIndex === previousBlock) return;
    const block = activeSession.completedBlocks[activeSession.activeBlockIndex];
    setAnnouncement(`Next: ${block.title ?? DIRECTED_ROLE_COPY[block.role ?? 'warm-up'].title}. Choose one activity.`);
    setPreviousBlock(activeSession.activeBlockIndex);
  }, [activeSession, previousBlock]);

  useEffect(() => () => { callCleanup.current?.(); void stopCallAudio(); }, [stopCallAudio]);

  useEffect(() => {
    const event = latestCallEvent;
    if (callState === 'listening' && event?.type === 'fault') {
      callCleanup.current?.();
      pauseSession();
      setCallState('retry');
      setCallFeedback(`${event.fault.message} Recall was paused and no attempt was counted.`);
      return;
    }
    if (callState !== 'listening' || event?.type !== 'note' || event.note.status !== 'confirmed' || !event.note.pitch) return;
    if (processedCallNotes.current.has(event.note.id)) return;
    processedCallNotes.current.add(event.note.id);
    const expectedMidi = callSequence[callStep];
    const detectedMidi = Math.round(event.note.pitch.midiFloat);
    if (detectedMidi !== expectedMidi) {
      const samePitchClass = ((detectedMidi - expectedMidi) % 12 + 12) % 12 === 0;
      setCallFeedback(samePitchClass ? 'Right note name, wrong octave. Try that note in the reference register.' : detectedMidi < expectedMidi ? 'That note is lower than the call. Try the current note again.' : 'That note is higher than the call. Try the current note again.');
      return;
    }
    const nextStep = callStep + 1;
    if (nextStep < callSequence.length) {
      setCallStep(nextStep);
      setCallFeedback(`${nextStep} of ${callSequence.length} notes matched. Keep going.`);
      return;
    }
    setCallStep(nextStep);
    callCleanup.current?.();
    void stopCallAudio();
    if (callLevel >= CALL_PATTERNS.length) {
      setCallState('complete');
      setCallFeedback('Four-note call matched. Finish here while it is still clear.');
    } else {
      setCallState('matched');
      setCallFeedback(`${callSequence.length}-note call matched. The next call adds one note.`);
    }
  }, [callLevel, callSequence, callState, callStep, latestCallEvent, pauseSession, stopCallAudio]);

  useEffect(() => {
    if (activeSession?.status === 'active' || activeSession?.status === 'paused') return;
    callCleanup.current?.();
    void stopCallAudio();
  }, [activeSession?.status, stopCallAudio]);

  useEffect(() => {
    if (activeSession?.status !== 'reflecting') return;
    reflectionHeading.current?.focus();
  }, [activeSession?.status]);

  const currentBlock = activeSession?.completedBlocks[activeSession.activeBlockIndex];
  const currentActivityKind = currentBlock?.selectedActivity?.kind;
  const currentBlockPhase = currentBlock?.phase;
  const stopWarmupMetronome = useCallback(() => {
    warmupMetronome.current?.stop();
  }, []);
  const startWarmupMetronome = useCallback(async () => {
    const Constructor = window.AudioContext
      ?? (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Constructor) {
      setAnnouncement('Metronome playback is not supported in this browser.');
      setWarmupMetronomeEnabled(false);
      return;
    }
    const context = warmupAudioContext.current ?? new Constructor({ latencyHint: 'interactive' });
    warmupAudioContext.current = context;
    await context.resume();
    getOutputBus(context, settings.outputVolume);
    const scheduler = warmupMetronome.current
      ?? new MetronomeScheduler(context, getOutputBus(context, settings.outputVolume));
    warmupMetronome.current = scheduler;
    scheduler.start({ bpm: warmupBpm, beatsPerBar: 4, countInBeats: 0 });
    setAnnouncement(`Metronome on at ${warmupBpm} BPM.`);
  }, [settings.outputVolume, warmupBpm]);

  useEffect(() => {
    const shouldRun = warmupMetronomeEnabled
      && activeSession?.status === 'active'
      && currentBlockPhase === 'active'
      && currentActivityKind === 'spider'
      && !showEnd;
    if (shouldRun) void startWarmupMetronome();
    else stopWarmupMetronome();
  }, [
    activeSession?.status,
    currentActivityKind,
    currentBlockPhase,
    startWarmupMetronome,
    stopWarmupMetronome,
    warmupMetronomeEnabled,
    showEnd,
  ]);

  useEffect(() => () => {
    warmupMetronome.current?.dispose();
    warmupMetronome.current = undefined;
    void warmupAudioContext.current?.close();
    warmupAudioContext.current = undefined;
  }, []);

  const toggleWarmupMetronome = async () => {
    if (warmupMetronomeEnabled) {
      setWarmupMetronomeEnabled(false);
      stopWarmupMetronome();
      setAnnouncement('Metronome off.');
      return;
    }
    setWarmupMetronomeEnabled(true);
    if (activeSession?.status === 'active') await startWarmupMetronome();
  };

  const changeWarmupBpm = (value: number) => {
    const bpm = Math.min(180, Math.max(40, Math.round(value || 70)));
    setWarmupBpm(bpm);
    void updateSettings({
      recentBpmByExercise: {
        ...settings.recentBpmByExercise,
        'guided-spider': bpm,
      },
    });
  };

  const beginCurrentActivity = () => {
    if (!currentBlock) return;
    if (currentActivityKind === 'spider') {
      setWarmupMetronomeEnabled(true);
      void startWarmupMetronome();
    }
    beginBlockActivity(currentBlock.blockId);
  };

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (
        event.code !== 'Space'
        || event.target instanceof HTMLInputElement
        || event.target instanceof HTMLTextAreaElement
        || event.target instanceof HTMLSelectElement
        || event.target instanceof HTMLButtonElement
        || !activeSession
      ) return;
      if (activeSession.status !== 'active' && activeSession.status !== 'paused') return;
      event.preventDefault();
      if (activeSession.status === 'paused') {
        resumeSession();
        if (warmupMetronomeEnabled) void startWarmupMetronome();
      } else {
        stopWarmupMetronome();
        pauseSession();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [
    activeSession,
    pauseSession,
    resumeSession,
    startWarmupMetronome,
    stopWarmupMetronome,
    warmupMetronomeEnabled,
  ]);
  const recentBpm = settings.recentBpmByExercise[settings.lastExerciseId ?? ''] ?? 70;
  const options = useMemo(
    () => currentBlock ? activityOptionsForBlock(currentBlock, libraryItems, recentBpm) : [],
    [currentBlock, libraryItems, recentBpm],
  );
  const diagram = useMemo(
    () => sessionActivityDiagram(currentBlock?.selectedActivity, settings.accidentalPreference),
    [currentBlock?.selectedActivity, settings.accidentalPreference],
  );

  // The choice list numbers each option, so make those numbers actually work.
  useEffect(() => {
    if (currentBlockPhase !== 'choosing' || showEnd || !options.length) return;
    const handler = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (
        event.target instanceof HTMLInputElement
        || event.target instanceof HTMLTextAreaElement
        || event.target instanceof HTMLSelectElement
      ) return;
      const index = Number(event.key) - 1;
      if (!Number.isInteger(index) || index < 0 || index >= options.length) return;
      event.preventDefault();
      selectSessionActivity(options[index]);
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [currentBlockPhase, options, selectSessionActivity, showEnd]);

  if (!activeSession) {
    const completed = lastCompletedSession;
    const streak = currentPracticeDayStreak(journalDates);
    return (
      <main className="focus-complete" id="main-content">
        <AppMark size={48} />
        <span className="eyebrow">Session saved</span>
        <h1>{completed ? 'Practice complete.' : 'No active session.'}</h1>
        {completed ? <p>{activeTimeLabel(completed.elapsedSeconds)} saved to your journal{streak > 1 ? ` · ${streak}-day streak` : ''}.</p> : null}
        <div className="button-row">{completed ? <Link className="button" to="/journal">View journal</Link> : null}<Link className={completed ? 'button secondary' : 'button'} to="/today">Back to Today</Link></div>
      </main>
    );
  }

  const block = currentBlock!;
  const phase = block.phase ?? 'choosing';
  const selected = block.selectedActivity;
  const blockTitle = block.title ?? DIRECTED_ROLE_COPY[block.role ?? 'warm-up'].title;
  const handedness = instrumentProfile?.handedness ?? 'right';
  const blockRemaining = Math.max(0, block.plannedSeconds - block.completedSeconds);
  const sessionRemaining = activeSession.completedBlocks.reduce((total, item, index) => {
    if (item.phase === 'complete' || item.phase === 'skipped' || index < activeSession.activeBlockIndex) return total;
    return total + Math.max(0, item.plannedSeconds - item.completedSeconds);
  }, 0);
  const paused = activeSession.status === 'paused';
  const segments = activeSession.completedBlocks.map((item, index) => ({
    id: item.blockId,
    label: item.title ?? DIRECTED_ROLE_COPY[item.role ?? 'warm-up'].title,
    percentage: item.plannedSeconds / (activeSession.plannedDurationMinutes * 60) * 100,
    minutes: Math.round(item.plannedSeconds / 60),
    active: index === activeSession.activeBlockIndex,
    done: index !== activeSession.activeBlockIndex
      && (item.phase === 'complete' || item.phase === 'skipped' || index < activeSession.activeBlockIndex),
  }));
  const ratingsComplete = Boolean(
    ratings.focusRating
    && ratings.enjoymentRating
    && ratings.progressRating,
  );
  const setRating = (key: RatingKey, value: PracticeRating) => {
    setRatings((current) => ({ ...current, [key]: value }));
  };

  const saveAndEnd = async () => {
    if (!ratingsComplete) return;
    const reflection: SessionReflection = {
      focusRating: ratings.focusRating!,
      enjoymentRating: ratings.enjoymentRating!,
      progressRating: ratings.progressRating!,
      comment: note.trim() || undefined,
    };
    const ended = await endSession(reflection);
    if (ended) setShowEnd(false);
  };

  const playCall = async () => {
    callCleanup.current?.();
    await callAudio.stop();
    processedCallNotes.current.clear();
    setCallStep(0);
    const Constructor = window.AudioContext ?? (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Constructor) {
      setAnnouncement('Reference playback is not supported in this browser.');
      return;
    }
    const context = new Constructor({ latencyHint: 'interactive' });
    await context.resume();
    const player = new ReferenceTonePlayer(
      context,
      getOutputBus(context, settings.outputVolume),
    );
    player.playSequence(callSequence, { stepSeconds: 0.58, noteDurationSeconds: 0.42, a4Hz: settings.a4FrequencyHz });
    setCallPlaying(true);
    setCallState('playing');
    setCallFeedback(`Listen to the ${callSequence.length}-note call.`);
    const playbackMs = 350 + callSequence.length * 580;
    const playbackTimeout = window.setTimeout(() => {
      player.dispose();
      void context.close();
      setCallPlaying(false);
      setCallState('settling');
      setCallFeedback('Letting the speakers settle…');
      const settleTimeout = window.setTimeout(async () => {
        try {
          await callAudio.startMicrophone({ deviceId: settings.microphoneDeviceId });
          setCallState('listening');
          setCallFeedback(`Your turn · play ${callSequence.length} note${callSequence.length === 1 ? '' : 's'}.`);
          setAnnouncement(`Your turn. Play back the ${callSequence.length}-note call.`);
          const deadline = window.setTimeout(() => {
            void callAudio.stop();
            setCallState('retry');
            setCallFeedback('The listening window closed. Replay the call or finish the activity.');
          }, Math.max(7000, callSequence.length * 3500));
          callCleanup.current = () => { window.clearTimeout(deadline); void callAudio.stop(); };
        } catch (cause) {
          setCallState('retry');
          setCallFeedback(cause instanceof Error ? cause.message : 'Microphone listening could not start.');
        }
      }, 300);
      callCleanup.current = () => { window.clearTimeout(settleTimeout); void callAudio.stop(); };
    }, playbackMs);
    callCleanup.current = () => {
      window.clearTimeout(playbackTimeout);
      player.dispose();
      void context.close();
      setCallPlaying(false);
    };
  };

  const nextCall = () => {
    setCallLevel((level) => Math.min(CALL_PATTERNS.length, level + 1));
    setCallStep(0);
    setCallState('idle');
    setCallFeedback('The next call is one note longer. Hear it before touching the guitar.');
  };

  const feedSyntheticResponse = async () => {
    callCleanup.current?.();
    processedCallNotes.current.clear();
    setCallPlaying(false);
    setCallStep(0);
    setCallState('listening');
    setCallFeedback(`Synthetic response · ${callSequence.length} note${callSequence.length === 1 ? '' : 's'} through the real analyser.`);
    await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
    await callAudio.engine.startSource(new SyntheticPcmSource({
      script: syntheticCallResponse(callSequence),
      // Realtime delivery mirrors the microphone path and avoids flooding the
      // worker with zero-delay chunks during parallel browser checks.
      realTime: true,
    }), 48_000);
    callCleanup.current = () => { void stopCallAudio(); };
  };

  if (activeSession.status === 'reflecting') {
    return (
      <main className="focus-session focus-reflection" id="main-content">
        <header className="focus-header">
          <div className="focus-brand"><AppMark size={34} /><span>Fretline</span></div>
          <div><span>Guided session</span><strong>{routine?.name ?? 'Practice session'}</strong></div>
          <StatusBadge tone="positive">Ready to save</StatusBadge>
        </header>
        <section className="reflection-stage">
          <div className="reflection-summary">
            <span className="eyebrow">Practice complete</span>
            <h1 ref={reflectionHeading} tabIndex={-1}>How did that practice feel?</h1>
            <p>Time is already saved. Three quick ratings make the journal useful next time.</p>
            <div className="reflection-time"><strong>{activeSession.elapsedSeconds < 60 ? activeSession.elapsedSeconds : Math.round(activeSession.elapsedSeconds / 60)}</strong><span>{activeSession.elapsedSeconds < 60 ? 'seconds played' : 'minutes played'}</span></div>
          </div>
          <div className="reflection-note surface">
            <ReflectionRatings idPrefix="session" onChange={setRating} values={ratings} />
            <label className="field" htmlFor="session-note"><span>Optional comment</span><textarea id="session-note" maxLength={240} onChange={(event) => setNote(event.target.value)} placeholder="One thing to carry into next time…" value={note} /></label>
            <button className="button" disabled={!ratingsComplete} onClick={() => void saveAndEnd()} type="button">Save reflection <span aria-hidden="true">→</span></button>
          </div>
        </section>
      </main>
    );
  }

  return (
    <main className="focus-session" id="main-content">
      <header className="focus-header">
        <div className="focus-brand"><AppMark size={34} /><span>Fretline</span></div>
        <div><span>Step {activeSession.activeBlockIndex + 1} of {activeSession.completedBlocks.length}</span><strong>{routine?.name ?? 'Guided practice'}</strong></div>
        <StatusBadge tone={paused ? 'warning' : activeSession.status === 'active' ? 'accent' : 'neutral'}>{phase === 'ready' ? 'Ready' : statusLabel[activeSession.status]}</StatusBadge>
      </header>

      {phase === 'choosing' ? (
        <section className="focus-choice-stage">
          <div className="focus-choice-intro">
            <span className="eyebrow">{blockTitle} · {Math.round(block.plannedSeconds / 60)} min</span>
            <h1>{choiceHeading[block.role ?? 'warm-up']}</h1>
            {block.role === 'music' ? <p>Your riffs, solos and songs are all here, with anything in progress brought to the top.</p> : null}
            {options.length > 1 ? (
              <span className="choice-hint">
                Press <kbd>1</kbd>–<kbd>{Math.min(9, options.length)}</kbd> to choose.
              </span>
            ) : null}
          </div>
          <div
            aria-label={block.role === 'music' ? 'Music choices, scrollable' : `${blockTitle} activity choices`}
            className={`activity-choice-list ${block.role === 'music' ? 'song-choice-list' : ''}`}
            role={block.role === 'music' ? 'region' : 'group'}
            tabIndex={block.role === 'music' ? 0 : undefined}
          >
            {options.map((option, index) => (
              <button className="activity-choice" key={option.id} onClick={() => selectSessionActivity(option)} type="button">
                <span className="choice-number" aria-hidden="true">{index + 1}</span>
                <span><strong>{option.title}</strong><small>{option.description}</small>{option.songProgress ? <SongProgressMeter compact progress={option.songProgress} /> : null}</span>
                <span className="choice-arrow" aria-hidden="true">→</span>
              </button>
            ))}
          </div>
        </section>
      ) : phase === 'ready' && selected ? (
        <section className={`focus-ready-stage${diagram ? ' has-diagram' : ''}`}>
          <div className="ready-copy">
            <button className="back-choice" onClick={resetBlockChoice} type="button">← Back</button>
            <span className="eyebrow">{blockTitle} · {Math.round(block.plannedSeconds / 60)} min</span>
            <h1>{selected.title}</h1>
            <p>{selected.setupInstruction}</p>
            {selected.kind === 'riff' || selected.kind === 'solo' || selected.kind === 'song' ? <span className="unassessed-note">No microphone · no score</span> : null}
          </div>
          <div className="ready-action">
            {selected.tutorialUrl ? <a className="button secondary" href={selected.tutorialUrl} rel="noopener noreferrer" target="_blank">Open tutorial <span aria-hidden="true">↗</span></a> : selected.route ? <Link className="button" onClick={beginCurrentActivity} to={selected.route}>{routeLabel(selected.kind)} <span aria-hidden="true">→</span></Link> : null}
            {!selected.route || selected.tutorialUrl ? <button className="button" onClick={beginCurrentActivity} type="button">{beginLabel(selected.kind)}</button> : null}
          </div>
          {diagram ? (
            <figure className="activity-diagram">
              <Fretboard
                ariaLabel={diagram.ariaLabel}
                endFret={diagram.endFret}
                handedness={handedness}
                positions={diagram.positions}
                showFretNumbers
                showIntervals={diagram.showIntervals}
                showNoteNames={settings.showNoteNames}
                startFret={diagram.startFret}
              />
              <figcaption>{diagram.caption}</figcaption>
            </figure>
          ) : null}
        </section>
      ) : selected ? (
        <section className={`focus-active-stage${diagram ? ' has-diagram' : ''}`}>
          <div className="focus-timers"><TimerDisplay label={`${blockTitle} remaining`} seconds={blockRemaining} size="large" state={paused ? 'paused' : 'running'} secondaryLabel="Guided session remaining" secondarySeconds={sessionRemaining} liveMessage={announcement} /></div>
          <div className="focus-instruction">
            <h1>{selected.title}</h1>
            <p>{selected.activeInstruction}</p>
            {selected.kind === 'spider' ? (
              <div className="warmup-metronome surface" aria-label="Warm-up metronome">
                <label className="field"><span>Tempo</span><div><input aria-label="Warm-up BPM" max="180" min="40" onChange={(event) => changeWarmupBpm(Number(event.target.value))} type="number" value={warmupBpm} /><span>BPM</span></div></label>
                <button aria-pressed={warmupMetronomeEnabled} className={`button ${warmupMetronomeEnabled ? 'secondary' : ''}`} disabled={paused && !warmupMetronomeEnabled} onClick={() => void toggleWarmupMetronome()} type="button">{warmupMetronomeEnabled ? 'Metronome on' : 'Start metronome'}</button>
                <small>Steady quarter notes · accent on beat one</small>
              </div>
            ) : null}
            {selected.kind === 'ear-call-repeat' ? <div className="call-repeat-game surface" aria-label="Call and repeat exercise">
              <div className="call-game-heading"><div><span className="eyebrow">Phrase {callLevel} of {CALL_PATTERNS.length}</span><strong>{callSequence.length} note{callSequence.length === 1 ? '' : 's'}</strong></div><label className="field"><span>Scale</span><select disabled={callState === 'playing' || callState === 'settling' || callState === 'listening'} onChange={(event) => { setCallScale(event.target.value as keyof typeof CALL_SCALE_NOTES); setCallLevel(1); setCallState('idle'); }} value={callScale}><option value="a-minor-pentatonic">A minor pentatonic</option><option value="e-minor-pentatonic">E minor pentatonic</option></select></label></div>
              <StatusBadge live="polite" tone={callState === 'complete' || callState === 'matched' ? 'positive' : callState === 'retry' ? 'warning' : callState === 'listening' ? 'accent' : 'neutral'}>{callFeedback}</StatusBadge>
              <div className="call-progress" aria-label={`${callStep} of ${callSequence.length} notes matched`}>{callSequence.map((_, index) => <span className={index < callStep || callState === 'matched' || callState === 'complete' ? 'matched' : ''} key={index} />)}</div>
              <div className="button-row">{callState === 'matched' ? <button className="button secondary" onClick={nextCall} type="button">Add one note <span aria-hidden="true">→</span></button> : callState !== 'complete' ? <button className="button secondary" disabled={callPlaying || callState === 'settling'} onClick={() => void playCall()} type="button">{callState === 'idle' ? `Play ${callSequence.length}-note call` : callState === 'listening' ? 'Replay call' : 'Try call again'}</button> : null}{import.meta.env.DEV && settings.syntheticInputEnabled && callState !== 'complete' ? <button className="button tertiary compact" onClick={() => void feedSyntheticResponse()} type="button">Synthetic match</button> : null}<span className="quiet">Headphones recommended · exact octave matters</span></div>
            </div> : null}
            <div className="button-row active-actions">
              {selected.tutorialUrl ? <a className="button secondary" href={selected.tutorialUrl} rel="noopener noreferrer" target="_blank">Tutorial <span aria-hidden="true">↗</span></a> : selected.route ? <Link className="button secondary" to={selected.route}>Return to activity</Link> : null}
              <button className="button" onClick={() => { stopWarmupMetronome(); setWarmupMetronomeEnabled(false); completeBlockActivity(block.blockId); }} type="button">Done · next <span aria-hidden="true">→</span></button>
            </div>
          </div>
          {diagram ? (
            <figure className="activity-diagram">
              <Fretboard
                ariaLabel={diagram.ariaLabel}
                endFret={diagram.endFret}
                handedness={handedness}
                positions={diagram.positions}
                showFretNumbers
                showIntervals={diagram.showIntervals}
                showNoteNames={settings.showNoteNames}
                startFret={diagram.startFret}
              />
              <figcaption>{diagram.caption}</figcaption>
            </figure>
          ) : null}
        </section>
      ) : null}

      <PracticeRail ariaLabel="Guided session progress" className="focus-session-rail" segments={segments} />

      <footer className="focus-controls">
        <span>Played {formatTimer(activeSession.elapsedSeconds)}</span>
        <div>
          {activeSession.status === 'active' || activeSession.status === 'paused' ? <button className="button secondary" onClick={paused ? () => { resumeSession(); if (warmupMetronomeEnabled) void startWarmupMetronome(); } : () => { stopWarmupMetronome(); pauseSession(); }} type="button">{paused ? 'Resume · Space' : 'Pause · Space'}</button> : null}
          <button className="button tertiary" onClick={() => { stopWarmupMetronome(); setWarmupMetronomeEnabled(false); skipBlock(); }} type="button">Skip</button>
          <button className="button tertiary" onClick={() => setShowEnd(true)} type="button">End session</button>
        </div>
      </footer>
      <span aria-live="polite" className="sr-only">{announcement}</span>

      {showEnd ? (
        <div className="dialog-backdrop">
          <section aria-labelledby="end-session-title" aria-modal="true" className="dialog" ref={endDialogRef} role="dialog" tabIndex={-1}>
            <h2 id="end-session-title">End session?</h2>
            <p>Completed time is ready. Add the same three quick ratings before saving.</p>
            <ReflectionRatings idPrefix="early-session" onChange={setRating} values={ratings} />
            <label className="field"><span>Optional comment</span><textarea maxLength={240} onChange={(event) => setNote(event.target.value)} placeholder="One thing to carry into next time…" value={note} /></label>
            <div className="button-row dialog-actions"><button className="button" disabled={!ratingsComplete} onClick={() => void saveAndEnd()} type="button">Save and end</button><button className="button secondary" onClick={() => setShowEnd(false)} type="button">Keep practising</button></div>
          </section>
        </div>
      ) : null}
    </main>
  );
}
