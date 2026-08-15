import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { EarAttemptResult, EarTrainingAttempt, GuitarStringNumber } from '../../domain';
import { useApp } from '../../app/AppProvider';
import { useAudioEngine } from '../../audio/useAudioEngine';
import { clarityThresholdsForConfidence } from '../../audio/types';
import { ReferenceTonePlayer } from '../../audio/referenceTone';
import { getOutputBus } from '../../audio/outputBus';
import { SyntheticPcmSource, createSyntheticScenario } from '../../audio/synthetic';
import { Fretboard, StatusBadge, TimerDisplay } from '../../components';
import { useNavigate } from '../../app/router';
import { findPitchClassPositions, fretPosition, midiToNote, pitchClassName, STANDARD_TUNING } from '../../music';
import { db } from '../../persistence/database';
import { classifyPitchAgainstTarget } from '../../scoring/pitchTolerance';
import './ear.css';

type EarMode = 'find-note' | 'match-note';
type EarPhase = 'setup' | 'reference' | 'settling' | 'listening' | 'complete';

interface Question {
  targetMidi: number;
  targetPosition: { stringNumber: GuitarStringNumber; fret: number };
}

const createQuestion = (fretRange: [number, number], strings: GuitarStringNumber[]): Question => {
  const stringNumber = strings[Math.floor(Math.random() * strings.length)] ?? 6;
  const fret = fretRange[0] + Math.floor(Math.random() * (fretRange[1] - fretRange[0] + 1));
  return { targetMidi: fretPosition(STANDARD_TUNING, stringNumber, fret).note.midi, targetPosition: { stringNumber, fret } };
};

export function EarTrainingPage() {
  const { activeSession, beginBlockActivity, completeBlockActivity, settings } = useApp();
  const navigate = useNavigate();
  const guidedBlock = activeSession?.completedBlocks[activeSession.activeBlockIndex];
  const guidedEar = guidedBlock?.selectedActivity?.kind === 'ear-find';
  const [mode, setMode] = useState<EarMode>('find-note');
  const [fretRange, setFretRange] = useState<[number, number]>([0, 5]);
  const [strings, setStrings] = useState<GuitarStringNumber[]>([6, 5, 4, 3, 2, 1]);
  const [difficulty, setDifficulty] = useState<'gentle' | 'focused'>('gentle');
  const [question, setQuestion] = useState<Question>(() => createQuestion([0, 5], [6, 5, 4, 3, 2, 1]));
  const [phase, setPhase] = useState<EarPhase>('setup');
  const [attemptsTaken, setAttemptsTaken] = useState(0);
  const [feedback, setFeedback] = useState('Choose Play reference when you are ready');
  const [lastResult, setLastResult] = useState<EarAttemptResult>();
  const [sessionAttempts, setSessionAttempts] = useState<EarTrainingAttempt[]>([]);
  const referenceTimer = useRef<number | undefined>(undefined);
  const referencePlayer = useRef<ReferenceTonePlayer | undefined>(undefined);
  const referenceContext = useRef<AudioContext | undefined>(undefined);
  const processedNoteIds = useRef(new Set<string>());
  const [guidedBlockId, setGuidedBlockId] = useState<string | undefined>(() => guidedEar ? guidedBlock.blockId : undefined);
  const completedGuidedBlockId = useRef<string | undefined>(undefined);
  const audio = useAudioEngine({ analysis: {
    a4Hz: settings.a4FrequencyHz,
    ...clarityThresholdsForConfidence(settings.pitchConfidenceThreshold),
    ...(settings.inputLevelThreshold !== undefined ? { gateDb: settings.inputLevelThreshold } : {}),
  } });
  const pauseAudio = audio.pause;
  const stopAudio = audio.stop;
  const targetNote = midiToNote(question.targetMidi, settings.a4FrequencyHz);
  const matchingPositions = useMemo(() => findPitchClassPositions(STANDARD_TUNING, targetNote.pitchClass, fretRange, strings).filter((position) => position.note.midi === question.targetMidi), [fretRange, question.targetMidi, strings, targetNote.pitchClass]);
  const guidedSessionBlock = activeSession?.completedBlocks.find((block) => block.blockId === guidedBlockId);
  const guidedBlockRemaining = guidedSessionBlock
    ? Math.max(0, guidedSessionBlock.plannedSeconds - guidedSessionBlock.completedSeconds)
    : 0;
  const guidedSessionRemaining = activeSession?.completedBlocks.reduce((total, block, index) => {
    if (block.phase === 'complete' || block.phase === 'skipped' || index < activeSession.activeBlockIndex) return total;
    return total + Math.max(0, block.plannedSeconds - block.completedSeconds);
  }, 0) ?? 0;
  const guidedTimerState = guidedBlockRemaining === 0
    ? 'complete'
    : activeSession?.status === 'paused'
      ? 'paused'
      : activeSession?.status === 'active'
        ? 'running'
        : 'idle';

  const stopReferencePlayback = useCallback(() => {
    if (referenceTimer.current) window.clearTimeout(referenceTimer.current);
    referenceTimer.current = undefined;
    referencePlayer.current?.dispose();
    referencePlayer.current = undefined;
    const context = referenceContext.current;
    referenceContext.current = undefined;
    if (context && context.state !== 'closed') void context.close();
  }, []);

  const completeAttempt = useCallback(async (result: EarAttemptResult, detectedMidi: number | undefined, count = attemptsTaken) => {
    const attempt: EarTrainingAttempt = {
      id: `ear-${crypto.randomUUID()}`,
      exerciseKind: mode,
      targetMidi: question.targetMidi,
      detectedMidi,
      result,
      semitonesAway: detectedMidi === undefined ? undefined : Math.abs(detectedMidi - question.targetMidi),
      attemptsTaken: count,
      targetPosition: question.targetPosition,
      completedAt: new Date().toISOString(),
    };
    await db.earTrainingAttempts.put(attempt);
    setSessionAttempts((items) => [...items, attempt]);
    setPhase('complete');
    await stopAudio();
  }, [attemptsTaken, mode, question.targetMidi, question.targetPosition, stopAudio]);

  useEffect(() => {
    const event = audio.latestEvent;
    if (event?.type === 'fault') {
      setPhase('setup');
      setFeedback(`${event.fault.message} Listening stopped; this attempt was not counted.`);
      return;
    }
    if (phase !== 'listening' || event?.type !== 'note' || event.note.status !== 'confirmed' || !event.note.pitch) return;
    if (processedNoteIds.current.has(event.note.id)) return;
    processedNoteIds.current.add(event.note.id);
    const pitchMatch = classifyPitchAgainstTarget(
      event.note.pitch.midiFloat,
      question.targetMidi,
      settings.pitchToleranceCents,
    );
    const detected = pitchMatch.nearestMidi;
    const signedDistance = detected - question.targetMidi;
    const semitonesAway = Math.abs(signedDistance);
    let result: EarAttemptResult;
    if (detected === question.targetMidi) result = 'correct';
    else if (((detected - question.targetMidi) % 12 + 12) % 12 === 0) result = 'wrong-octave';
    else if (semitonesAway === 1) result = 'very-close';
    else result = signedDistance > 0 ? 'higher' : 'lower';
    const nextCount = attemptsTaken + 1;
    setAttemptsTaken(nextCount);
    setLastResult(result);
    const detail = difficulty === 'gentle' && result !== 'correct' ? ` · ${semitonesAway} semitone${semitonesAway === 1 ? '' : 's'} away` : '';
    const intonationDetail = pitchMatch.kind === 'same-note-out-of-tune'
      ? ` · note recognised, ${Math.abs(Math.round(pitchMatch.centsDelta))}¢ ${pitchMatch.centsDelta < 0 ? 'flat' : 'sharp'}`
      : '';
    const messages: Record<EarAttemptResult, string> = {
      correct: `Correct · ${targetNote.name}${intonationDetail}`,
      'wrong-octave': `Right note name, wrong octave${detail}`,
      'very-close': `Very close · ${signedDistance > 0 ? 'slightly higher' : 'slightly lower'}${detail}`,
      higher: `Your note is higher than the target${detail}`,
      lower: `Your note is lower than the target${detail}`,
      revealed: 'Answer revealed',
      uncertain: 'Input was uncertain and was not counted',
    };
    setFeedback(messages[result]);
    if (result === 'correct') void completeAttempt(result, detected, nextCount);
  }, [audio.latestEvent, attemptsTaken, completeAttempt, difficulty, phase, question.targetMidi, settings.pitchToleranceCents, targetNote.name]);

  useEffect(() => () => {
    stopReferencePlayback();
    void stopAudio();
  }, [stopAudio, stopReferencePlayback]);

  useEffect(() => {
    if (!guidedBlockId && guidedEar) setGuidedBlockId(guidedBlock.blockId);
  }, [guidedBlock, guidedBlockId, guidedEar]);

  useEffect(() => {
    const blockId = guidedBlockId;
    if (
      !activeSession
      || !blockId
      || !guidedSessionBlock
      || guidedBlockRemaining > 0
      || completedGuidedBlockId.current === blockId
    ) return;

    completedGuidedBlockId.current = blockId;
    stopReferencePlayback();
    void stopAudio();
    completeBlockActivity(blockId);
    navigate(`/session/${activeSession.id}`, { replace: true });
  }, [
    activeSession,
    completeBlockActivity,
    guidedBlockId,
    guidedBlockRemaining,
    guidedSessionBlock,
    navigate,
    stopAudio,
    stopReferencePlayback,
  ]);

  useEffect(() => {
    const pauseWhenHidden = () => {
      if (!document.hidden || !['reference', 'settling', 'listening'].includes(phase)) return;
      stopReferencePlayback();
      void pauseAudio();
      setPhase('setup');
      setFeedback('Ear training paused when this tab lost focus. Replay the reference when you are ready.');
    };
    document.addEventListener('visibilitychange', pauseWhenHidden);
    return () => document.removeEventListener('visibilitychange', pauseWhenHidden);
  }, [pauseAudio, phase, stopReferencePlayback]);

  const playReference = async () => {
    stopReferencePlayback();
    await stopAudio();
    if (guidedEar && guidedBlock?.phase === 'ready') beginBlockActivity(guidedBlock.blockId);
    setPhase('reference');
    setFeedback('Listen to the reference note');
    const Constructor = window.AudioContext ?? (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Constructor) {
      setFeedback('This browser does not support reference-tone playback.');
      setPhase('setup');
      return;
    }
    const context = new Constructor({ latencyHint: 'interactive' });
    await context.resume();
    const player = new ReferenceTonePlayer(
      context,
      getOutputBus(context, settings.outputVolume),
    );
    referenceContext.current = context;
    referencePlayer.current = player;
    player.playMidi(question.targetMidi, {
      a4Hz: settings.a4FrequencyHz,
      durationSeconds: 1.8,
    });
    referenceTimer.current = window.setTimeout(async () => {
      player.dispose();
      referencePlayer.current = undefined;
      await context.close();
      referenceContext.current = undefined;
      setPhase('settling');
      setFeedback('Letting the room settle…');
      referenceTimer.current = window.setTimeout(async () => {
        try {
          await audio.startMicrophone({ deviceId: settings.microphoneDeviceId });
          setPhase('listening');
          setFeedback('Find and play the note');
        } catch (cause) {
          setFeedback(cause instanceof Error ? cause.message : 'Microphone could not start.');
          setPhase('setup');
        }
      }, 250);
    }, 1950);
  };

  const reveal = async () => {
    setLastResult('revealed');
    setFeedback(`Answer: ${targetNote.name} · string ${question.targetPosition.stringNumber}, fret ${question.targetPosition.fret}`);
    await completeAttempt('revealed', undefined, attemptsTaken);
  };

  const nextQuestion = () => {
    processedNoteIds.current.clear();
    setQuestion(createQuestion(fretRange, strings));
    setAttemptsTaken(0);
    setLastResult(undefined);
    setFeedback('Choose Play reference when you are ready');
    setPhase('setup');
  };

  const syntheticCorrect = async () => {
    setPhase('listening');
    await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
    // Keep the development signal ringing long enough to remain deterministic
    // when several browser audio journeys run concurrently.
    await audio.engine.startSource(new SyntheticPcmSource({ script: createSyntheticScenario('sustained', { targetMidi: question.targetMidi, expectedAtMs: 120 }), realTime: true }), 48_000);
  };

  const boardPositions = phase === 'complete' || mode === 'match-note'
    ? (phase === 'complete' ? matchingPositions : [fretPosition(STANDARD_TUNING, question.targetPosition.stringNumber, question.targetPosition.fret)]).map((position, index) => ({
        id: `ear-position-${position.stringNumber}-${position.fret}-${index}`,
        stringIndex: position.stringNumber - 1,
        fret: position.fret,
        note: phase === 'complete' ? pitchClassName(position.note.pitchClass, settings.accidentalPreference) : '?',
        interval: phase === 'complete' ? `${position.note.octave}` : undefined,
        state: position.stringNumber === question.targetPosition.stringNumber && position.fret === question.targetPosition.fret ? 'current' as const : 'default' as const,
      }))
    : [];
  const correctCount = sessionAttempts.filter((attempt) => attempt.result === 'correct').length;
  const showFretboard = mode === 'match-note' || phase === 'complete';
  const fretRangeSummary = fretRange[0] === 0 ? `Open–${fretRange[1]}` : `Frets ${fretRange[0]}–${fretRange[1]}`;
  const stringSummary = strings.length === 6 ? 'all strings' : `${strings.length} string${strings.length === 1 ? '' : 's'}`;
  const feedbackSummary = difficulty === 'gentle' ? 'distance hints' : 'direction hints';

  return (
    <div className="page ear-page">
      <header className="page-heading ear-page-heading">
        <div>
          <span className="eyebrow">Ear Training</span>
          <h1>Hear it. Then find it.</h1>
          <p>Listen once, then use the guitar neck to work out where the note lives.</p>
        </div>
        <div className="ear-heading-meta">
          {guidedSessionBlock ? <TimerDisplay ariaLabel="Guided ear training timer" label="Ear block remaining" secondaryLabel="Guided session remaining" secondarySeconds={guidedSessionRemaining} seconds={guidedBlockRemaining} size="compact" state={guidedTimerState} /> : null}
          {sessionAttempts.length ? <div className="ear-session-count"><strong>{correctCount}/{sessionAttempts.length}</strong><span>found this session</span></div> : null}
        </div>
      </header>
      <section className="ear-workbench surface">
        <div className="ear-toolbar">
          <div className="ear-tabs" role="group" aria-label="Ear training mode">
            <button aria-pressed={mode === 'find-note'} onClick={() => { setMode('find-note'); nextQuestion(); }} type="button">Find the note</button>
            <button aria-pressed={mode === 'match-note'} onClick={() => { setMode('match-note'); nextQuestion(); }} type="button">Match the note</button>
          </div>
          <details className="practice-options ear-options">
            <summary>
              <span>Exercise setup</span>
              <small>{fretRangeSummary} · {stringSummary} · {feedbackSummary}</small>
            </summary>
            <div className="ear-setup-row">
              <label className="field"><span>Fret range</span><select onChange={(event) => { const [start, end] = event.target.value.split('-').map(Number); setFretRange([start, end]); }} value={`${fretRange[0]}-${fretRange[1]}`}><option value="0-5">Open to fret 5</option><option value="5-9">Frets 5 to 9</option><option value="0-12">Open to fret 12</option></select></label>
              <fieldset><legend>Strings</legend><div className="ear-string-buttons">{([6, 5, 4, 3, 2, 1] as GuitarStringNumber[]).map((string) => <label key={string}><input checked={strings.includes(string)} disabled={strings.length === 1 && strings.includes(string)} onChange={(event) => setStrings((current) => event.target.checked ? [...current, string].sort((a, b) => b - a) : current.filter((value) => value !== string))} type="checkbox" /><span>{string}</span></label>)}</div></fieldset>
              <label className="field"><span>Feedback</span><select onChange={(event) => setDifficulty(event.target.value as 'gentle' | 'focused')} value={difficulty}><option value="gentle">Show semitone distance</option><option value="focused">Direction only</option></select></label>
            </div>
          </details>
        </div>
        <div className="ear-stage" data-phase={phase}>
          <div className="ear-cue">
            <span className="eyebrow">{mode === 'find-note' ? 'Find the note' : 'Match this position'}</span>
            <h2>{phase === 'complete' ? targetNote.name : mode === 'find-note' ? 'Listen without looking.' : `String ${question.targetPosition.stringNumber} · fret ${question.targetPosition.fret}`}</h2>
            <StatusBadge className="ear-feedback" live="polite" tone={lastResult === 'correct' ? 'positive' : lastResult === 'very-close' ? 'warning' : phase === 'listening' ? 'accent' : 'neutral'}>{feedback}</StatusBadge>
            {attemptsTaken ? <span className="attempt-count">Attempt {attemptsTaken}</span> : null}
            {phase === 'complete' ? (
              <button className="button ear-primary-action" onClick={nextQuestion} type="button">Next question</button>
            ) : (
              <button className="button ear-primary-action" disabled={phase === 'reference' || phase === 'settling'} onClick={() => void playReference()} type="button">{phase === 'listening' ? 'Replay reference' : 'Play reference'}</button>
            )}
          </div>
          <div className={showFretboard ? 'ear-neck-stage is-visible' : 'ear-neck-stage is-concealed'}>
            {showFretboard ? (
              <Fretboard className="ear-fretboard" endFret={fretRange[1]} positions={boardPositions} showIntervals={phase === 'complete'} showNoteNames={phase === 'complete'} startFret={fretRange[0]} />
            ) : (
              <div className="ear-silent-neck">
                <div aria-hidden="true" className="silent-strings">{Array.from({ length: 6 }, (_, index) => <span key={index} />)}</div>
                <p>The answer stays hidden until you play it or reveal it.</p>
              </div>
            )}
          </div>
        </div>
        <div className="ear-controls button-row">
          {phase !== 'complete' ? <button className="button secondary" onClick={() => void reveal()} type="button">Reveal answer</button> : null}
          {import.meta.env.DEV && phase !== 'complete' ? <button className="button tertiary compact" onClick={() => void syntheticCorrect()} type="button">Test correct note</button> : null}
        </div>
      </section>
      {sessionAttempts.length ? <section className="ear-session-summary surface"><h2>Session so far</h2><dl><div><dt>Questions</dt><dd>{sessionAttempts.length}</dd></div><div><dt>Found by playing</dt><dd>{correctCount}</dd></div><div><dt>Average attempts</dt><dd>{(sessionAttempts.reduce((sum, attempt) => sum + attempt.attemptsTaken, 0) / sessionAttempts.length).toFixed(1)}</dd></div><div><dt>Revealed</dt><dd>{sessionAttempts.filter((attempt) => attempt.result === 'revealed').length}</dd></div></dl></section> : null}
    </div>
  );
}
