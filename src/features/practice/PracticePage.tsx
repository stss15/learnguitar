import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { Exercise, JournalEntry, NoteAttempt, PracticeRound, PracticeRoundCheckpoint } from '../../domain';
import { useApp } from '../../app/AppProvider';
import { useAudioEngine } from '../../audio/useAudioEngine';
import { clarityThresholdsForConfidence } from '../../audio/types';
import { MetronomeScheduler, type ScheduledBeat } from '../../audio/metronome';
import { getOutputBus, setOutputVolume } from '../../audio/outputBus';
import { SyntheticPcmSource, type SyntheticScript } from '../../audio/synthetic';
import { AudioLevelMeter, Fretboard, OutputVolumeControl, PracticeRail, StatusBadge, TabStrip, TimerDisplay, type PracticeRailEvent } from '../../components';
import {
  db,
  discardPracticeCheckpoint,
  PRACTICE_CHECKPOINT_ID,
  PRACTICE_CHECKPOINT_SCHEMA_VERSION,
  savePracticeCheckpoint,
  savePracticeRoundAndClearCheckpoint,
} from '../../persistence/database';
import { canScoreMicrophone, classifyAttempt, summarizeAttempts, suggestTempo, timingWindowFor, type DetectedNoteEvent, type ExpectedNoteSlot } from '../../scoring/scoring';
import { describePitchMiss } from '../../scoring/pitchTolerance';
import { KEY_OPTIONS, EXERCISE_TYPE_OPTIONS, buildExercise, defaultExerciseSelection, patternOptions, triadVoicingOptions, type CatalogExerciseType, type ExerciseSelection } from '../exercises/catalog';
import { checkpointMatchesGuidedBlock, resolveGuidedRoundIdentity } from './recovery';
import './practice.css';

type RoundPhase = 'setup' | 'count-in' | 'playing' | 'paused' | 'summary' | 'set-summary';
type InputMode = 'microphone' | 'metronome-only' | 'synthetic';

interface Runtime {
  audioContext?: AudioContext;
  metronome?: MetronomeScheduler;
  eventUnsubscribe?: () => void;
  timer?: number;
  finishTimer?: number;
  checkpointTimer?: number;
  beatTimers: number[];
  ownContext?: boolean;
  startedAtIso: string;
  checkpointCreatedAt: string;
  exercise: Exercise;
  bpm: number;
  notesPerBeat: number;
  countInBeats: number;
  plannedDurationSeconds: number;
  remainingSeconds: number;
  segmentStartRemainingSeconds: number;
  roundTarget: number;
  completedRoundIds: string[];
  inputMode: InputMode;
  priorAttempts: NoteAttempt[];
  currentStepIndex: number;
  sequenceStartStepIndex: number;
  activeSessionId?: string;
  expectedBlockId?: string;
  slots: ExpectedNoteSlot[];
  attempts: Map<string, NoteAttempt>;
  detectedEvents: DetectedNoteEvent[];
  startAudioTime: number;
  finishing: boolean;
  activityStarted: boolean;
  everActivityStarted: boolean;
  scoringDisabled: boolean;
  recoveredFromCheckpoint: boolean;
}

const makeId = (prefix: string) => `${prefix}-${crypto.randomUUID()}`;

function syntheticSequence(exercise: Exercise, countInSeconds: number, spacingSeconds: number, noteCount: number, stepOffset = 0): SyntheticScript {
  const noteDurationMs = Math.min(330, spacingSeconds * 1000 * 0.38);
  return {
    sampleRate: 48_000,
    segments: [
      { type: 'silence', durationMs: countInSeconds * 1000 },
      ...Array.from({ length: noteCount }, (_, index) => [
        { type: 'tone' as const, durationMs: noteDurationMs, midi: exercise.steps[(index + stepOffset) % exercise.steps.length].midi, gain: 0.24 },
        { type: 'silence' as const, durationMs: Math.max(90, spacingSeconds * 1000 - noteDurationMs) },
      ]).flat(),
      { type: 'silence', durationMs: 350 },
    ],
  };
}

function suggestedText(suggestion: ReturnType<typeof suggestTempo>, bpm: number) {
  if (suggestion === 'increase') return `Try ${Math.min(240, bpm + 5)} BPM when you choose.`;
  if (suggestion === 'repeat') return `Repeat ${bpm} BPM to make it feel settled.`;
  if (suggestion === 'reduce') return `Try ${Math.max(30, bpm - 5)} BPM, or repeat this tempo.`;
  return 'Open Learn mode and revisit the problem section.';
}

export function PracticePage() {
  const { activeSession, addRound, beginBlockActivity, completeBlockActivity, pauseSession, settings, updateSettings } = useApp();
  const profile = useLiveQuery(() => db.instrumentProfiles.get(settings.instrumentProfileId), [settings.instrumentProfileId]);
  const [selection, setSelection] = useState<ExerciseSelection>(defaultExerciseSelection);
  const generatedExercise = useMemo(() => buildExercise(selection, settings.accidentalPreference), [selection, settings.accidentalPreference]);
  const [recoveryExercise, setRecoveryExercise] = useState<Exercise>();
  const exercise = recoveryExercise ?? generatedExercise;
  const [bpm, setBpm] = useState(settings.recentBpmByExercise[exercise.id] ?? 60);
  const [notesPerBeat, setNotesPerBeat] = useState(1);
  const [roundDuration, setRoundDuration] = useState(60);
  const [roundTarget, setRoundTarget] = useState(1);
  const [countInBeats, setCountInBeats] = useState(settings.countInBeats || 4);
  const [inputMode, setInputMode] = useState<InputMode>('microphone');
  const [phase, setPhase] = useState<RoundPhase>('setup');
  const [currentStepIndex, setCurrentStepIndex] = useState(0);
  const [remainingSeconds, setRemainingSeconds] = useState(roundDuration);
  const [countInRemaining, setCountInRemaining] = useState(countInBeats);
  const [currentAttempts, setCurrentAttempts] = useState<NoteAttempt[]>([]);
  const [completedRounds, setCompletedRounds] = useState<PracticeRound[]>([]);
  const [beat, setBeat] = useState<ScheduledBeat>();
  const [inputLevel, setInputLevel] = useState(0);
  const [confidence, setConfidence] = useState(0);
  const [status, setStatus] = useState('Ready when you are');
  const [permissionFallback, setPermissionFallback] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [roundNotice, setRoundNotice] = useState('');
  const [checkpointLoading, setCheckpointLoading] = useState(true);
  const [recoveredCheckpoint, setRecoveredCheckpoint] = useState<PracticeRoundCheckpoint>();
  const [pendingRecoveryStart, setPendingRecoveryStart] = useState<PracticeRoundCheckpoint>();
  const runtime = useRef<Runtime | undefined>(undefined);
  const cleanupOnUnmount = useRef<(() => void) | undefined>(undefined);
  const finishRoundRef = useRef<(partial?: boolean) => Promise<void>>(async () => undefined);
  const appliedGuidedActivity = useRef<string | undefined>(undefined);
  const configuredExerciseId = useRef<string | undefined>(undefined);
  const audio = useAudioEngine({ analysis: {
    a4Hz: settings.a4FrequencyHz,
    ...clarityThresholdsForConfidence(settings.pitchConfidenceThreshold),
    ...(settings.inputLevelThreshold !== undefined ? { gateDb: settings.inputLevelThreshold } : {}),
  } });
  const guidedBlock = activeSession?.completedBlocks[activeSession.activeBlockIndex];
  const guidedPractice = guidedBlock?.selectedActivity?.kind === 'practice-scale';
  const historicalRounds = useLiveQuery(
    () => db.rounds.where('exerciseId').equals(exercise.id).filter((round) => round.bpm === bpm).toArray(),
    [bpm, exercise.id],
    [],
  );

  useEffect(() => {
    let current = true;
    void db.practiceRoundCheckpoints.get(PRACTICE_CHECKPOINT_ID).then(async (checkpoint) => {
      if (!current) return;
      if (checkpoint?.schemaVersion === PRACTICE_CHECKPOINT_SCHEMA_VERSION) {
        const savedRounds = checkpoint.completedRoundIds.length
          ? (await db.rounds.bulkGet(checkpoint.completedRoundIds)).filter((round): round is PracticeRound => Boolean(round))
          : [];
        if (!current) return;
        setRecoveredCheckpoint(checkpoint);
        setRecoveryExercise(checkpoint.exercise);
        setBpm(checkpoint.bpm);
        setNotesPerBeat(checkpoint.notesPerBeat);
        setCountInBeats(checkpoint.countInBeats);
        setRoundDuration(checkpoint.plannedDurationSeconds);
        setRoundTarget(checkpoint.roundTarget);
        setRemainingSeconds(Math.ceil(checkpoint.remainingSeconds));
        setCurrentAttempts(checkpoint.attempts);
        setCurrentStepIndex(checkpoint.currentStepIndex);
        setInputMode(checkpoint.inputMode);
        setCompletedRounds(savedRounds);
        setPhase('paused');
        setStatus('Recovered round · paused');
      }
      setCheckpointLoading(false);
    }).catch(() => {
      if (!current) return;
      setRoundNotice('The saved practice checkpoint could not be read. Your other practice data is unchanged.');
      setCheckpointLoading(false);
    });
    return () => { current = false; };
  }, []);

  useEffect(() => {
    const selected = guidedBlock?.selectedActivity;
    const preset = selected?.exercisePreset;
    if (!guidedPractice || !preset || appliedGuidedActivity.current === selected.id) return;
    appliedGuidedActivity.current = selected.id;
    setSelection(preset);
    if (preset.bpm) setBpm(preset.bpm);
    if (preset.notesPerBeat) setNotesPerBeat(preset.notesPerBeat);
    setRoundDuration(60);
    setRoundTarget((guidedBlock?.plannedSeconds ?? 0) >= 300 ? 5 : 1);
  }, [guidedBlock?.plannedSeconds, guidedBlock?.selectedActivity, guidedPractice]);

  const microphoneScorable = canScoreMicrophone(bpm, notesPerBeat);
  const range = useMemo(() => {
    const frets = exercise.steps.map((step) => step.fret);
    return [Math.max(0, Math.min(...frets) - 1), Math.max(...frets) + 1] as const;
  }, [exercise.steps]);

  useEffect(() => {
    if (recoveryExercise) return;
    if (configuredExerciseId.current === exercise.id) return;
    configuredExerciseId.current = exercise.id;
    setBpm(guidedBlock?.selectedActivity?.exercisePreset?.bpm ?? settings.recentBpmByExercise[exercise.id] ?? 60);
    setCompletedRounds([]);
    setPhase('setup');
  }, [exercise.id, guidedBlock?.selectedActivity?.exercisePreset?.bpm, recoveryExercise, settings.recentBpmByExercise]);

  const remainingForRuntime = (active: Runtime) => {
    const context = active.audioContext;
    if (!active.activityStarted || !context) return active.remainingSeconds;
    const elapsed = Math.max(0, context.currentTime - active.startAudioTime);
    return Math.max(0, Math.min(active.segmentStartRemainingSeconds, active.segmentStartRemainingSeconds - elapsed));
  };

  const finalizeElapsedSlots = (active: Runtime) => {
    const context = active.audioContext;
    if (!active.activityStarted || !context) return;
    const window = timingWindowFor(active.bpm, active.notesPerBeat);
    const settledBefore = context.currentTime - window.assignmentMs / 1000;
    active.slots.forEach((slot) => {
      if (slot.expectedTime <= settledBefore && !active.attempts.has(slot.id)) {
        active.attempts.set(slot.id, classifyAttempt(
          slot,
          undefined,
          window,
          settings.latencyCompensationMs,
          settings.pitchToleranceCents,
        ));
      }
    });
  };

  const checkpointFromRuntime = (active: Runtime): PracticeRoundCheckpoint => {
    finalizeElapsedSlots(active);
    const remaining = remainingForRuntime(active);
    active.remainingSeconds = remaining;
    return {
      id: PRACTICE_CHECKPOINT_ID,
      schemaVersion: PRACTICE_CHECKPOINT_SCHEMA_VERSION,
      createdAt: active.checkpointCreatedAt,
      updatedAt: new Date().toISOString(),
      status: 'paused',
      exercise: active.exercise,
      bpm: active.bpm,
      notesPerBeat: active.notesPerBeat,
      countInBeats: active.countInBeats,
      plannedDurationSeconds: active.plannedDurationSeconds,
      remainingSeconds: remaining,
      roundTarget: active.roundTarget,
      completedRoundIds: active.completedRoundIds,
      startedAt: active.startedAtIso,
      attempts: [...active.priorAttempts, ...active.attempts.values()],
      currentStepIndex: active.currentStepIndex,
      inputMode: active.inputMode,
      activityStarted: active.everActivityStarted,
      activeSessionId: active.activeSessionId,
      expectedBlockId: active.expectedBlockId,
    };
  };

  const persistRuntimeCheckpoint = async (active: Runtime) => {
    if (active.finishing || runtime.current !== active) return;
    try {
      const checkpoint = checkpointFromRuntime(active);
      await savePracticeCheckpoint(checkpoint);
    } catch {
      setRoundNotice('This round is still running, but its latest recovery checkpoint could not be saved.');
    }
  };

  const cleanRuntime = async () => {
    const active = runtime.current;
    if (!active) return;
    if (active.timer) window.clearInterval(active.timer);
    if (active.finishTimer) window.clearTimeout(active.finishTimer);
    if (active.checkpointTimer) window.clearInterval(active.checkpointTimer);
    active.beatTimers.forEach((timer) => window.clearTimeout(timer));
    active.eventUnsubscribe?.();
    active.metronome?.dispose();
    await audio.stop();
    if (active.ownContext && active.audioContext?.state !== 'closed') await active.audioContext?.close();
    runtime.current = undefined;
  };

  useEffect(() => {
    cleanupOnUnmount.current = () => {
      const active = runtime.current;
      if (!active) return;
      void (async () => {
        if (active.everActivityStarted || active.recoveredFromCheckpoint) {
          await persistRuntimeCheckpoint(active);
        }
        if (active.activeSessionId && active.expectedBlockId) pauseSession();
        await cleanRuntime();
      })();
    };
  });

  useEffect(() => () => cleanupOnUnmount.current?.(), []);

  const saveStandaloneRound = async (round: PracticeRound, force = false) => {
    if (activeSession && !force) return;
    const completedSeconds = round.completedDurationSeconds ?? round.plannedDurationSeconds;
    const entry: JournalEntry = {
      id: makeId('journal-practice'),
      date: round.startedAt.slice(0, 10),
      startedAt: round.startedAt,
      endedAt: round.endedAt ?? new Date().toISOString(),
      totalDurationMinutes: Math.round(completedSeconds / 6) / 10,
      completedBlocks: [{ blockId: 'standalone-technique', category: 'technique', plannedSeconds: round.plannedDurationSeconds, completedSeconds, activityIds: [round.exerciseId] }],
      exerciseIds: [round.exerciseId],
      rounds: [round],
      pitchAccuracyPercent: round.pitchAccuracyPercent,
      timingAccuracyPercent: round.timingAccuracyPercent,
      bestStreak: round.bestStreak,
      riffIds: [],
      songIds: [],
      source: 'manual',
    };
    await db.journalEntries.put(entry);
  };

  const finishRound = async (partial = false) => {
    const active = runtime.current;
    if (!active || active.finishing) return;
    active.finishing = true;
    if (active.timer) window.clearInterval(active.timer);
    if (active.finishTimer) window.clearTimeout(active.finishTimer);
    if (active.checkpointTimer) window.clearInterval(active.checkpointTimer);
    active.eventUnsubscribe?.();
    active.metronome?.stop();

    const remainingAtFinish = remainingForRuntime(active);
    finalizeElapsedSlots(active);
    const microphoneWasScorable = canScoreMicrophone(active.bpm, active.notesPerBeat);
    const observedAttempts = [...active.priorAttempts, ...active.attempts.values()];
    const attempts = active.inputMode === 'metronome-only' || !microphoneWasScorable || !active.everActivityStarted
      ? []
      : partial || active.scoringDisabled
        ? observedAttempts
        : [...active.priorAttempts, ...active.slots.map((slot) => active.attempts.get(slot.id) ?? classifyAttempt(
          slot,
          undefined,
          timingWindowFor(active.bpm, active.notesPerBeat),
          settings.latencyCompensationMs,
          settings.pitchToleranceCents,
        ))];
    const summary = summarizeAttempts(attempts);
    const round: PracticeRound = {
      id: makeId('round'),
      exerciseId: active.exercise.id,
      bpm: active.bpm,
      notesPerBeat: active.notesPerBeat,
      countInBeats: active.countInBeats,
      plannedDurationSeconds: active.plannedDurationSeconds,
      completedDurationSeconds: Math.max(0, active.plannedDurationSeconds - remainingAtFinish),
      startedAt: active.startedAtIso,
      endedAt: new Date().toISOString(),
      attempts,
      pitchAccuracyPercent: summary.pitchAccuracyPercent,
      timingAccuracyPercent: summary.timingAccuracyPercent,
      combinedPercent: summary.combinedPercent,
      averageTimingOffsetMs: summary.averageTimingOffsetMs,
      bestStreak: summary.bestStreak,
    };
    const matchingGuidedSession = checkpointMatchesGuidedBlock(active, activeSession);
    try {
      await savePracticeRoundAndClearCheckpoint(round);
      if (matchingGuidedSession || (!active.activeSessionId && !activeSession)) await addRound(round);
      await saveStandaloneRound(round, !matchingGuidedSession && Boolean(activeSession));
    } catch {
      active.finishing = false;
      setRoundNotice('The round could not be saved. It remains paused and recoverable; no attempts were discarded.');
      await persistRuntimeCheckpoint(active);
      setPhase('paused');
      return;
    }
    setCurrentAttempts(attempts);
    setCompletedRounds((rounds) => [...rounds, round]);
    setRecoveredCheckpoint(undefined);
    await cleanRuntime();
    const reachedTarget = active.completedRoundIds.length + 1 >= active.roundTarget;
    if (reachedTarget && matchingGuidedSession) pauseSession();
    setPhase(reachedTarget ? 'set-summary' : 'summary');
    setStatus(reachedTarget ? 'Practice set complete' : `Round ${active.completedRoundIds.length + 1} saved`);
  };

  const registerAudioEvent = (event: import('../../audio/types').AudioAnalysisEvent) => {
    const active = runtime.current;
    if (!active) return;
    if (event.type === 'level') setInputLevel(Math.min(1, Math.max(0, (event.observation.rmsDb + 70) / 65)));
    if (event.type === 'pitch') setConfidence(event.observation.clarity);
    if (event.type !== 'note') return;
    const pitch = event.note.pitch;
    const detected: DetectedNoteEvent = {
      id: event.note.id,
      onsetTime: event.note.onsetContextTime,
      midi: pitch?.midiFloat,
      frequencyHz: pitch?.smoothedFrequency,
      confidence: pitch?.clarity ?? 0,
      inputLevel: pitch ? Math.min(1, Math.max(0, (pitch.rmsDb + 70) / 65)) : 0,
      stable: event.note.status === 'confirmed' && Boolean(pitch?.stable),
    };
    active.detectedEvents.push(detected);
    const unfilled = active.slots.filter((slot) => !active.attempts.has(slot.id));
    const window = timingWindowFor(active.bpm, active.notesPerBeat);
    const closest = unfilled
      .map((slot) => ({ slot, distance: Math.abs((detected.onsetTime - slot.expectedTime) * 1000 - settings.latencyCompensationMs) }))
      .filter(({ distance }) => distance <= window.assignmentMs)
      .sort((a, b) => a.distance - b.distance)[0]?.slot;
    if (!closest) return;
    const attempt = classifyAttempt(
      closest,
      detected,
      window,
      settings.latencyCompensationMs,
      settings.pitchToleranceCents,
    );
    active.attempts.set(closest.id, attempt);
    setCurrentAttempts([...active.priorAttempts, ...active.attempts.values()]);
    const slotIndex = active.slots.findIndex((slot) => slot.id === closest.id);
    active.currentStepIndex = (active.sequenceStartStepIndex + Math.max(1, slotIndex + 1)) % active.exercise.steps.length;
    setCurrentStepIndex(active.currentStepIndex);
    if (attempt.pitchResult === 'correct') {
      setStatus(attempt.timingResult === 'on-time' ? 'Correct · on time' : `Correct pitch · ${attempt.timingResult}`);
    } else if (attempt.pitchResult === 'out-of-tune' && attempt.detectedMidi !== undefined) {
      const cents = (attempt.detectedMidi - attempt.expectedMidi) * 100;
      setStatus(`Right note · ${describePitchMiss(cents)}`);
    } else {
      setStatus(attempt.pitchResult === 'uncertain' ? 'Not scored · uncertain input' : 'Different note detected');
    }
  };

  const beginRound = async (overrideMode?: InputMode, recovery?: PracticeRoundCheckpoint) => {
    const roundExercise = recovery?.exercise ?? exercise;
    const roundBpm = recovery?.bpm ?? bpm;
    const roundNotesPerBeat = recovery?.notesPerBeat ?? notesPerBeat;
    const roundCountInBeats = recovery?.countInBeats ?? countInBeats;
    const plannedSeconds = recovery?.plannedDurationSeconds ?? roundDuration;
    const segmentSeconds = Math.max(0, recovery?.remainingSeconds ?? roundDuration);
    const roundCount = recovery?.roundTarget ?? roundTarget;
    const stepOffset = recovery?.currentStepIndex ?? 0;
    await db.exercises.put(roundExercise);
    if (settings.lastExerciseId !== roundExercise.id || settings.recentBpmByExercise[roundExercise.id] !== roundBpm) {
      await updateSettings({
        lastExerciseId: roundExercise.id,
        recentBpmByExercise: { ...settings.recentBpmByExercise, [roundExercise.id]: roundBpm },
      });
    }
    await cleanRuntime();
    const mode = overrideMode ?? recovery?.inputMode ?? inputMode;
    setInputMode(mode);
    setPermissionFallback(false);
    setCurrentAttempts(recovery?.attempts ?? []);
    setCurrentStepIndex(stepOffset);
    setRemainingSeconds(Math.ceil(segmentSeconds));
    setCountInRemaining(roundCountInBeats);
    setStatus(mode === 'metronome-only' ? 'Metronome only · pitch is not scored' : 'Preparing audio');
    setRoundNotice('');

    const roundSpacingSeconds = 60 / roundBpm / roundNotesPerBeat;
    const noteCount = Math.max(1, Math.floor(segmentSeconds / roundSpacingSeconds));
    let context: AudioContext | undefined;
    let ownContext = false;
    let startAudioTime = roundCountInBeats * 60 / roundBpm;
    const checkpointCreatedAt = recovery?.createdAt ?? new Date().toISOString();
    const guidedAtStart = resolveGuidedRoundIdentity(
      recovery ? { activeSessionId: recovery.activeSessionId, expectedBlockId: recovery.expectedBlockId } : undefined,
      guidedPractice && guidedBlock ? { activeSessionId: activeSession?.id, expectedBlockId: guidedBlock.blockId } : undefined,
    );
    const segmentKey = `segment-${Date.now()}`;
    const activeRuntime: Runtime = {
      startedAtIso: recovery?.startedAt ?? new Date().toISOString(),
      checkpointCreatedAt,
      exercise: roundExercise,
      bpm: roundBpm,
      notesPerBeat: roundNotesPerBeat,
      countInBeats: roundCountInBeats,
      plannedDurationSeconds: plannedSeconds,
      remainingSeconds: segmentSeconds,
      segmentStartRemainingSeconds: segmentSeconds,
      roundTarget: roundCount,
      completedRoundIds: recovery?.completedRoundIds ?? completedRounds.map((round) => round.id),
      inputMode: mode,
      priorAttempts: recovery?.attempts ?? [],
      currentStepIndex: stepOffset,
      sequenceStartStepIndex: stepOffset,
      activeSessionId: guidedAtStart.activeSessionId,
      expectedBlockId: guidedAtStart.expectedBlockId,
      slots: [], attempts: new Map(), detectedEvents: [], startAudioTime, beatTimers: [], finishing: false, activityStarted: false, everActivityStarted: recovery?.activityStarted ?? false, scoringDisabled: false, recoveredFromCheckpoint: Boolean(recovery),
    };
    runtime.current = activeRuntime;
    activeRuntime.eventUnsubscribe = audio.engine.subscribeEvents(registerAudioEvent);

    try {
      if (mode === 'synthetic') {
        const source = new SyntheticPcmSource({ script: syntheticSequence(roundExercise, startAudioTime, roundSpacingSeconds, noteCount, stepOffset), chunkSize: 1024, realTime: false });
        activeRuntime.slots = Array.from({ length: noteCount }, (_, index) => ({ id: `${segmentKey}-slot-${index}`, expectedMidi: roundExercise.steps[(index + stepOffset) % roundExercise.steps.length].midi, expectedTime: startAudioTime + index * roundSpacingSeconds }));
        setPhase('playing');
        activeRuntime.activityStarted = true;
        activeRuntime.everActivityStarted = true;
        if (activeRuntime.expectedBlockId) beginBlockActivity(activeRuntime.expectedBlockId);
        setStatus('Synthetic input · accelerated development run');
        setRecoveredCheckpoint(undefined);
        await audio.engine.startSource(source, 48_000);
        await persistRuntimeCheckpoint(activeRuntime);
        activeRuntime.checkpointTimer = window.setInterval(() => { void persistRuntimeCheckpoint(activeRuntime); }, 1000);
        activeRuntime.finishTimer = window.setTimeout(() => { void finishRound(); }, Math.max(2500, noteCount * 42));
        return;
      }

      if (mode === 'microphone' && microphoneScorable) {
        await audio.startMicrophone({ deviceId: settings.microphoneDeviceId });
        context = audio.engine.getAudioContext() ?? undefined;
      } else {
        const Constructor = window.AudioContext ?? (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Constructor) throw new Error('This browser does not support Web Audio.');
        context = new Constructor({ latencyHint: 'interactive' });
        await context.resume();
        ownContext = true;
      }
      if (!context) throw new Error('The audio clock could not be started.');
      activeRuntime.audioContext = context;
      activeRuntime.ownContext = ownContext;
      const metronome = new MetronomeScheduler(
        context,
        getOutputBus(context, settings.outputVolume),
      );
      activeRuntime.metronome = metronome;
      const metronomeStart = context.currentTime + 0.18;
      startAudioTime = metronomeStart + roundCountInBeats * 60 / roundBpm;
      activeRuntime.startAudioTime = startAudioTime;
      activeRuntime.slots = Array.from({ length: noteCount }, (_, index) => ({ id: `${segmentKey}-slot-${index}`, expectedMidi: roundExercise.steps[(index + stepOffset) % roundExercise.steps.length].midi, expectedTime: startAudioTime + index * roundSpacingSeconds }));
      metronome.subscribe((scheduled) => {
        const slotIndex = scheduled.tick - roundCountInBeats * roundNotesPerBeat;
        if (slotIndex >= 0 && activeRuntime.slots[slotIndex]) {
          activeRuntime.slots[slotIndex].expectedTime = scheduled.atContextTime;
        }
        const delay = Math.max(0, (scheduled.atContextTime - context!.currentTime) * 1000);
        const timer = window.setTimeout(() => {
          setBeat(scheduled);
          setPhase(scheduled.countIn ? 'count-in' : 'playing');
          if (scheduled.countIn) setCountInRemaining(Math.max(1, roundCountInBeats - scheduled.beat));
          if (!scheduled.countIn) {
            if (!activeRuntime.activityStarted) {
              activeRuntime.activityStarted = true;
              activeRuntime.everActivityStarted = true;
              if (activeRuntime.expectedBlockId) beginBlockActivity(activeRuntime.expectedBlockId);
            }
            activeRuntime.currentStepIndex = (stepOffset + Math.max(0, scheduled.tick - roundCountInBeats * roundNotesPerBeat)) % roundExercise.steps.length;
            setCurrentStepIndex(activeRuntime.currentStepIndex);
          }
        }, delay);
        activeRuntime.beatTimers.push(timer);
      });
      metronome.start({ bpm: roundBpm, notesPerBeat: roundNotesPerBeat, countInBeats: roundCountInBeats, startAt: metronomeStart, totalTicks: roundCountInBeats * roundNotesPerBeat + noteCount });
      activeRuntime.timer = window.setInterval(() => {
        const remaining = remainingForRuntime(activeRuntime);
        activeRuntime.remainingSeconds = remaining;
        setRemainingSeconds(Math.ceil(remaining));
      }, 150);
      activeRuntime.finishTimer = window.setTimeout(() => { void finishRound(); }, Math.max(0, (startAudioTime - context.currentTime + segmentSeconds + timingWindowFor(roundBpm, roundNotesPerBeat).assignmentMs / 1000) * 1000));
      await persistRuntimeCheckpoint(activeRuntime);
      activeRuntime.checkpointTimer = window.setInterval(() => { void persistRuntimeCheckpoint(activeRuntime); }, 1000);
      setRecoveredCheckpoint(undefined);
      setPhase('count-in');
      setStatus(`Count in · ${roundCountInBeats} beats`);
    } catch (cause) {
      await cleanRuntime();
      setPhase(recovery ? 'paused' : 'setup');
      setPermissionFallback(mode === 'microphone');
      setStatus(cause instanceof Error ? cause.message : 'Audio could not be started.');
      if (recovery) setRecoveredCheckpoint(recovery);
    }
  };

  const resumeRecoveredRound = async (checkpoint: PracticeRoundCheckpoint) => {
    setPendingRecoveryStart(checkpoint);
    await beginRound(checkpoint.inputMode, checkpoint);
    setPendingRecoveryStart(undefined);
  };

  const restartRecoveredRound = async (checkpoint: PracticeRoundCheckpoint) => {
    const now = new Date().toISOString();
    const restarted: PracticeRoundCheckpoint = {
      ...checkpoint,
      createdAt: now,
      updatedAt: now,
      startedAt: now,
      remainingSeconds: checkpoint.plannedDurationSeconds,
      attempts: [],
      currentStepIndex: 0,
      activityStarted: false,
    };
    setPendingRecoveryStart(restarted);
    try {
      // Replacing the old checkpoint and its attempts is one IndexedDB write.
      await savePracticeCheckpoint(restarted);
      setRecoveredCheckpoint(restarted);
      setCurrentAttempts([]);
      setRemainingSeconds(restarted.plannedDurationSeconds);
      setCurrentStepIndex(0);
      await beginRound(restarted.inputMode, restarted);
    } finally {
      setPendingRecoveryStart(undefined);
    }
  };

  const endRecoveredRound = async (checkpoint: PracticeRoundCheckpoint) => {
    setPendingRecoveryStart(checkpoint);
    const attempts = checkpoint.attempts;
    const summary = summarizeAttempts(attempts);
    const round: PracticeRound = {
      id: makeId('round'),
      exerciseId: checkpoint.exercise.id,
      bpm: checkpoint.bpm,
      notesPerBeat: checkpoint.notesPerBeat,
      countInBeats: checkpoint.countInBeats,
      plannedDurationSeconds: checkpoint.plannedDurationSeconds,
      completedDurationSeconds: Math.max(0, checkpoint.plannedDurationSeconds - checkpoint.remainingSeconds),
      startedAt: checkpoint.startedAt,
      endedAt: new Date().toISOString(),
      attempts,
      pitchAccuracyPercent: summary.pitchAccuracyPercent,
      timingAccuracyPercent: summary.timingAccuracyPercent,
      combinedPercent: summary.combinedPercent,
      averageTimingOffsetMs: summary.averageTimingOffsetMs,
      bestStreak: summary.bestStreak,
    };
    const matchingGuidedSession = checkpointMatchesGuidedBlock(checkpoint, activeSession);
    try {
      await savePracticeRoundAndClearCheckpoint(round);
      if (matchingGuidedSession || (!checkpoint.activeSessionId && !activeSession)) await addRound(round);
      await saveStandaloneRound(round, !matchingGuidedSession && Boolean(activeSession));
      setCurrentAttempts(attempts);
      setCompletedRounds((rounds) => [...rounds, round]);
      setRecoveredCheckpoint(undefined);
      const reachedTarget = checkpoint.completedRoundIds.length + 1 >= checkpoint.roundTarget;
      if (reachedTarget && matchingGuidedSession) pauseSession();
      setPhase(reachedTarget ? 'set-summary' : 'summary');
      setStatus(reachedTarget ? 'Partial practice set saved' : 'Partial round saved');
    } catch {
      setRoundNotice('The partial round could not be saved. Its recovery checkpoint is still available.');
    } finally {
      setPendingRecoveryStart(undefined);
    }
  };

  const discardRecoveredRound = async (checkpoint: PracticeRoundCheckpoint) => {
    setPendingRecoveryStart(checkpoint);
    try {
      await discardPracticeCheckpoint(checkpoint.id);
      setRecoveredCheckpoint(undefined);
      setRecoveryExercise(undefined);
      setCurrentAttempts([]);
      setCompletedRounds([]);
      setRemainingSeconds(roundDuration);
      setCurrentStepIndex(0);
      setPhase('setup');
      setStatus('Recovered round discarded');
    } catch {
      setRoundNotice('The recovered round could not be discarded. It remains safely stored.');
    } finally {
      setPendingRecoveryStart(undefined);
    }
  };

  const pauseRound = async () => {
    const active = runtime.current;
    if (!active) return;
    if (phase === 'paused') {
      if (active.ownContext && active.audioContext?.state === 'suspended') await active.audioContext.resume();
      else await audio.resume();
      active.metronome?.resume();
      if (active.expectedBlockId) beginBlockActivity(active.expectedBlockId);
      const context = active.audioContext;
      if (context) {
        active.timer = window.setInterval(() => {
          const remaining = remainingForRuntime(active);
          active.remainingSeconds = remaining;
          setRemainingSeconds(Math.ceil(remaining));
        }, 150);
        const endAt = active.startAudioTime + active.segmentStartRemainingSeconds + timingWindowFor(active.bpm, active.notesPerBeat).assignmentMs / 1000;
        active.finishTimer = window.setTimeout(() => { void finishRound(); }, Math.max(0, (endAt - context.currentTime) * 1000));
      }
      setPhase('playing');
      setStatus('Round resumed');
    } else {
      if (active.timer) window.clearInterval(active.timer);
      if (active.finishTimer) window.clearTimeout(active.finishTimer);
      active.remainingSeconds = remainingForRuntime(active);
      setRemainingSeconds(Math.ceil(active.remainingSeconds));
      finalizeElapsedSlots(active);
      active.beatTimers.forEach((timer) => window.clearTimeout(timer));
      active.beatTimers = [];
      active.metronome?.pause();
      if (active.ownContext && active.audioContext?.state === 'running') await active.audioContext.suspend();
      else await audio.pause();
      await persistRuntimeCheckpoint(active);
      if (active.activeSessionId && active.expectedBlockId) pauseSession();
      setPhase('paused');
      setStatus('Round paused');
    }
  };

  useEffect(() => {
    finishRoundRef.current = finishRound;
  });

  useEffect(() => {
    if (!audio.fault || !runtime.current) return;
    runtime.current.scoringDisabled = true;
    setRoundNotice(`${audio.fault.message} The round was ended without scoring remaining notes.`);
    void finishRoundRef.current(true);
  }, [audio.fault]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target;
      const isFormControl = target instanceof HTMLInputElement
        || target instanceof HTMLTextAreaElement
        || target instanceof HTMLSelectElement
        || (target instanceof HTMLElement && target.isContentEditable);
      if (event.code !== 'Space' || isFormControl || phase === 'setup' || phase === 'summary' || phase === 'set-summary') return;
      event.preventDefault();
      void pauseRound();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  });

  useEffect(() => {
    const pauseWhenHidden = () => {
      if (document.hidden && (phase === 'count-in' || phase === 'playing')) void pauseRound();
    };
    document.addEventListener('visibilitychange', pauseWhenHidden);
    return () => document.removeEventListener('visibilitychange', pauseWhenHidden);
  });

  if (checkpointLoading) {
    return (
      <div className="page practice-page">
        <header className="page-heading"><div><span className="eyebrow">Practice</span><h1>Opening your practice space…</h1><p>Checking for an unfinished round.</p></div></header>
      </div>
    );
  }

  if (recoveredCheckpoint) {
    const recoveredBlockMatches = checkpointMatchesGuidedBlock(recoveredCheckpoint, activeSession);
    const hasSessionConflict = Boolean(
      recoveredCheckpoint.activeSessionId
      && (!activeSession || !recoveredBlockMatches),
    );
    const completedSeconds = Math.max(0, recoveredCheckpoint.plannedDurationSeconds - recoveredCheckpoint.remainingSeconds);
    const remainingWholeSeconds = Math.ceil(recoveredCheckpoint.remainingSeconds);
    const busy = Boolean(pendingRecoveryStart);
    return (
      <div className="page practice-page practice-recovery-page">
        <header className="page-heading">
          <div><span className="eyebrow">Practice · recovered</span><h1>Round paused</h1></div>
          <StatusBadge tone="warning">Paused</StatusBadge>
        </header>
        <section className="practice-recovery surface" aria-labelledby="recovered-round-heading">
          <div className="recovery-copy">
            <span className="eyebrow">Unfinished round</span>
            <h2 id="recovered-round-heading">{recoveredCheckpoint.exercise.title}</h2>
            <p>Resume with a fresh count-in or start this round again.</p>
            {hasSessionConflict ? <div className="inline-notice warning" role="status"><span aria-hidden="true">!</span><div><strong>This belonged to an earlier guided step.</strong><div>You can finish it, but Fretline will not advance or add time to a different guided block.</div></div></div> : null}
          </div>
          <dl className="recovery-facts">
            <div><dt>Remaining</dt><dd>{Math.floor(remainingWholeSeconds / 60)}:{String(remainingWholeSeconds % 60).padStart(2, '0')}</dd></div>
            <div><dt>Tempo</dt><dd>{recoveredCheckpoint.bpm} BPM</dd></div>
            <div><dt>Attempts saved</dt><dd>{recoveredCheckpoint.attempts.length}</dd></div>
            <div><dt>Active time saved</dt><dd>{Math.floor(completedSeconds / 60)}:{String(Math.floor(completedSeconds) % 60).padStart(2, '0')}</dd></div>
            <div><dt>Round</dt><dd>{recoveredCheckpoint.completedRoundIds.length + 1} of {recoveredCheckpoint.roundTarget}</dd></div>
            <div><dt>Notes per beat</dt><dd>{recoveredCheckpoint.notesPerBeat}</dd></div>
          </dl>
          <div className="recovery-actions">
            <button className="button" disabled={busy || recoveredCheckpoint.remainingSeconds <= 0} onClick={() => void resumeRecoveredRound(recoveredCheckpoint)} type="button">Resume remaining work <span aria-hidden="true">→</span></button>
            <button className="button secondary" disabled={busy} onClick={() => void restartRecoveredRound(recoveredCheckpoint)} type="button">Restart full round</button>
            <button className="button secondary" disabled={busy} onClick={() => void endRecoveredRound(recoveredCheckpoint)} type="button">End and save partial</button>
            <button className="button tertiary" disabled={busy} onClick={() => void discardRecoveredRound(recoveredCheckpoint)} type="button">Discard round</button>
          </div>
        </section>
      </div>
    );
  }

  const currentStep = exercise.steps[currentStepIndex];
  const nextStep = exercise.steps[(currentStepIndex + 1) % exercise.steps.length];
  const latestAttempt = currentAttempts.at(-1);
  const previousStepIndex = (currentStepIndex - 1 + exercise.steps.length) % exercise.steps.length;
  const boardPositions = exercise.steps.map((step, index) => ({
    id: `${step.id}-${index}`,
    stringIndex: step.stringNumber - 1,
    fret: step.fret,
    note: step.noteName,
    interval: step.degreeLabel,
    isRoot: step.isRoot,
    state: index === currentStepIndex
      ? 'current' as const
      : latestAttempt && index === previousStepIndex
        ? latestAttempt.pitchResult === 'correct'
          ? 'correct' as const
          : latestAttempt.pitchResult === 'uncertain' || latestAttempt.pitchResult === 'missed'
            ? 'uncertain' as const
            : 'wrong' as const
        : index === (currentStepIndex + 1) % exercise.steps.length
          ? 'next' as const
          : 'default' as const,
  }));
  const railEvents: PracticeRailEvent[] = currentAttempts.slice(-24).map((attempt, index, items) => ({
    id: attempt.id,
    position: items.length <= 1 ? 0.5 : index / (items.length - 1),
    status: attempt.timingResult === 'missed' ? 'missed' : attempt.pitchResult === 'uncertain' ? 'uncertain' : attempt.pitchResult === 'correct' ? 'correct' : 'wrong',
    ariaLabel: `${attempt.pitchResult}, ${attempt.timingResult}`,
  }));
  const currentSummary = summarizeAttempts(currentAttempts);
  const latestRound = completedRounds.at(-1);
  const suggestion = suggestTempo(completedRounds);
  const completedRoundIds = new Set(completedRounds.map((round) => round.id));
  const previousBest = historicalRounds.filter((round) => !completedRoundIds.has(round.id) && round.attempts.length).reduce<number | undefined>((best, round) => best === undefined ? round.combinedPercent : Math.max(best, round.combinedPercent), undefined);
  const sessionBest = completedRounds.filter((round) => round.attempts.length).reduce<number | undefined>((best, round) => best === undefined ? round.combinedPercent : Math.max(best, round.combinedPercent), undefined);

  if (phase === 'summary' || phase === 'set-summary') {
    return (
      <div className="page practice-summary-page">
        <header className="page-heading"><div><span className="eyebrow">Practice</span><h1>{phase === 'set-summary' ? 'Practice set complete.' : `Round ${completedRounds.length} complete.`}</h1><p>{exercise.title} · {bpm} BPM · {notesPerBeat} note{notesPerBeat === 1 ? '' : 's'} per beat</p></div></header>
        {roundNotice ? <div className="inline-notice warning" role="status"><span aria-hidden="true">!</span><div>{roundNotice}</div></div> : null}
        {phase === 'set-summary' && completedRounds.length > 1 ? (
          <section className="set-summary surface">
            <div className="set-average"><span>Session average</span><strong>{completedRounds.length && completedRounds.some((round) => round.attempts.length) ? Math.round(completedRounds.reduce((sum, round) => sum + round.combinedPercent, 0) / completedRounds.length) : '—'}<small>{completedRounds.some((round) => round.attempts.length) ? '%' : 'unscored'}</small></strong><p>Best this set: {sessionBest === undefined ? '—' : `${Math.round(sessionBest)}%`} · Previous best here: {previousBest === undefined ? 'No earlier scored round' : `${Math.round(previousBest)}%`}</p><p>{suggestedText(suggestion, bpm)}</p></div>
            <ol className="round-list">{completedRounds.map((round, index) => <li key={round.id}><span>Round {index + 1}</span><strong>{round.attempts.length ? `${Math.round(round.combinedPercent)}%` : 'Unscored'}</strong><small>Pitch {round.attempts.length ? `${Math.round(round.pitchAccuracyPercent)}%` : '—'} · Timing {round.attempts.length ? `${Math.round(round.timingAccuracyPercent)}%` : '—'} · Best streak {round.bestStreak}</small></li>)}</ol>
          </section>
        ) : latestRound ? <RoundResult previousBest={previousBest} round={latestRound} /> : null}
        <div className="summary-actions button-row">
          {phase === 'summary' ? <button className="button" onClick={() => void beginRound()} type="button">Start round {completedRounds.length + 1}</button> : guidedPractice && guidedBlock ? <button className="button" onClick={() => completeBlockActivity(guidedBlock.blockId)} type="button">Continue guided session <span aria-hidden="true">→</span></button> : <button className="button" onClick={() => { setRecoveryExercise(undefined); setCompletedRounds([]); setPhase('setup'); }} type="button">Set up another practice</button>}
          <button className="button secondary" onClick={() => { setRecoveryExercise(undefined); setPhase('setup'); setCompletedRounds([]); }} type="button">Change settings</button>
        </div>
      </div>
    );
  }

  const playing = phase !== 'setup';
  return (
    <div className={`page practice-page ${playing ? 'is-playing' : ''}`}>
      <header className="page-heading">
        <div><span className="eyebrow">Practice</span><h1>{playing ? exercise.title : 'Put the pattern against time.'}</h1><p>{playing ? `Round ${completedRounds.length + 1} of ${roundTarget}` : 'Choose a known shape, set a steady tempo, and keep pitch and timing separate.'}</p></div>
        {playing ? <StatusBadge live="polite" tone={status.includes('Correct') ? 'positive' : phase === 'paused' ? 'warning' : 'accent'}>{status}</StatusBadge> : null}
      </header>

      {!playing ? (
        <section className="practice-setup surface">
          <div className="surface-section form-grid practice-setup-grid">
            <label className="field"><span>Exercise</span><select onChange={(event) => setSelection((current) => ({ ...current, type: event.target.value as CatalogExerciseType, patternIndex: 0, voicingIndex: 0 }))} value={selection.type}>{EXERCISE_TYPE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
            <label className="field"><span>Key</span><select onChange={(event) => setSelection((current) => ({ ...current, keyPitchClass: Number(event.target.value), voicingIndex: 0 }))} value={selection.keyPitchClass}>{KEY_OPTIONS.map((key, index) => <option key={key} value={index}>{key}</option>)}</select></label>
            {(selection.type.includes('pentatonic') || selection.type === 'caged') ? <label className="field"><span>{selection.type === 'caged' ? 'Shape' : 'Position'}</span><select onChange={(event) => setSelection((current) => selection.type === 'caged' ? { ...current, cagedIndex: Number(event.target.value) } : { ...current, patternIndex: Number(event.target.value) })} value={selection.type === 'caged' ? selection.cagedIndex : selection.patternIndex}>{patternOptions(selection.type).map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label> : null}
            {selection.type.includes('triad') ? <label className="field"><span>Inversion</span><select onChange={(event) => setSelection((current) => ({ ...current, inversion: event.target.value as ExerciseSelection['inversion'], voicingIndex: 0 }))} value={selection.inversion}><option value="root">Root position</option><option value="first">First inversion</option><option value="second">Second inversion</option></select></label> : null}
            {selection.type.includes('triad') ? <label className="field"><span>String set / voicing</span><select onChange={(event) => setSelection((current) => ({ ...current, voicingIndex: Number(event.target.value) }))} value={selection.voicingIndex}>{triadVoicingOptions(selection).map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label> : null}
            <label className="field"><span>BPM</span><input max="240" min="30" onChange={(event) => setBpm(Number(event.target.value))} type="number" value={bpm} /></label>
            <label className="field"><span>Notes per beat</span><select onChange={(event) => setNotesPerBeat(Number(event.target.value))} value={notesPerBeat}><option value="1">1 · quarter notes</option><option value="2">2 · eighth notes</option><option value="3">3 · triplets</option><option value="4">4 · sixteenth notes</option></select></label>
            <label className="field"><span>Direction</span><select onChange={(event) => setSelection((current) => ({ ...current, direction: event.target.value as ExerciseSelection['direction'] }))} value={selection.direction}><option value="ascending">Ascending</option><option value="descending">Descending</option><option value="ascending-descending">Up and down</option></select></label>
          </div>
          <div className="surface-section round-presets">
            <fieldset><legend>Round duration</legend><div className="radio-group"><label className="radio-choice"><input checked={roundDuration === 60} name="round-duration" onChange={() => setRoundDuration(60)} type="radio" /><span>1 minute</span></label><label className="radio-choice"><input checked={roundDuration === 300} name="round-duration" onChange={() => setRoundDuration(300)} type="radio" /><span>5 minutes</span></label></div></fieldset>
            <fieldset><legend>Rounds</legend><div className="radio-group"><label className="radio-choice"><input checked={roundTarget === 1} name="rounds" onChange={() => setRoundTarget(1)} type="radio" /><span>One round</span></label><label className="radio-choice"><input checked={roundTarget === 5} name="rounds" onChange={() => setRoundTarget(5)} type="radio" /><span>Five rounds</span></label></div></fieldset>
            <button aria-expanded={showAdvanced} className="button tertiary compact" onClick={() => setShowAdvanced((value) => !value)} type="button">{showAdvanced ? 'Hide options' : 'More options'}</button>
          </div>
          <div className="surface-section">
            <OutputVolumeControl id="practice-output-volume" label="Click volume" onChange={(outputVolume) => { const context = audio.engine.getAudioContext(); if (context) setOutputVolume(context, outputVolume); void updateSettings({ outputVolume }); }} value={settings.outputVolume} />
          </div>
          {showAdvanced ? <div className="surface-section advanced-options"><label className="field"><span>Count-in beats</span><input max="8" min="0" onChange={(event) => setCountInBeats(Number(event.target.value))} type="number" value={countInBeats} /></label>{import.meta.env.DEV ? <label className="check-row synthetic-toggle"><input checked={inputMode === 'synthetic'} onChange={(event) => setInputMode(event.target.checked ? 'synthetic' : 'microphone')} type="checkbox" /> Synthetic input <small>Development mode only; same PCM analysis path</small></label> : null}</div> : null}
          {!microphoneScorable ? <div className="inline-notice warning"><span aria-hidden="true">!</span><div><strong>This note spacing is too fast for fair laptop-microphone scoring.</strong><div>Fretline will run the metronome and tab without a score. Slow the tempo or reduce notes per beat to assess pitch.</div></div></div> : null}
          {permissionFallback ? <div className="inline-notice danger" role="alert"><span aria-hidden="true">×</span><div><strong>Microphone could not start.</strong><div>{status}</div><button className="button secondary compact" onClick={() => void beginRound('metronome-only')} type="button">Continue metronome only</button></div></div> : null}
          <div className="surface-section practice-start-row"><div><strong>{exercise.title}</strong><span>{roundTarget} × {Math.round(roundDuration / 60)} minute{roundDuration === 60 ? '' : 's'} · {bpm} BPM</span></div><button className="button" onClick={() => void beginRound(inputMode === 'synthetic' ? 'synthetic' : microphoneScorable ? 'microphone' : 'metronome-only')} type="button">Start round <span aria-hidden="true">→</span></button></div>
        </section>
      ) : (
        <section className="practice-player surface">
          <div className="player-topline"><TimerDisplay label={phase === 'count-in' ? 'Count in' : 'Round remaining'} seconds={phase === 'count-in' ? countInRemaining : remainingSeconds} size="large" state={phase === 'paused' ? 'paused' : 'running'} /><div className="now-next"><div><span>Current</span><strong>{currentStep.noteName}<sup>{currentStep.octave}</sup></strong><small>String {currentStep.stringNumber} · fret {currentStep.fret}</small></div><div><span>Next</span><strong>{nextStep.noteName}<sup>{nextStep.octave}</sup></strong></div></div></div>
          <Fretboard endFret={range[1]} handedness={profile?.handedness ?? 'right'} positions={boardPositions} showIntervals={settings.showIntervals} showNoteNames={settings.showNoteNames} startFret={range[0]} />
          <TabStrip currentIndex={currentStepIndex} steps={exercise.steps.map((step) => ({ id: step.id, fret: step.fret, stringIndex: step.stringNumber - 1, note: step.noteName, interval: step.degreeLabel }))} />
          <PracticeRail ariaLabel="Recent pitch and timing events" beatActive={Boolean(beat)} beatPosition={beat ? (beat.tick % Math.max(1, exercise.steps.length)) / Math.max(1, exercise.steps.length - 1) : 0} events={railEvents} showLabels={false} />
          <div className="playing-stats"><div><span>Score</span><strong>{currentAttempts.length ? `${Math.round(currentSummary.combinedPercent)}%` : '—'}</strong></div><div><span>Pitch</span><strong>{currentSummary.correct} correct</strong><small>{currentSummary.wrong} wrong · {currentSummary.missed} missed · {currentSummary.uncertain} unscored</small></div><div><span>Timing</span><strong>{currentSummary.onTime} on time</strong><small>{currentSummary.early} early · {currentSummary.late} late</small></div><div><span>Current streak</span><strong>{currentSummary.currentStreak}</strong></div><AudioLevelMeter confidence={confidence} level={inputLevel} /></div>
          <div className="player-controls"><button className="button secondary" onClick={() => void pauseRound()} type="button">{phase === 'paused' ? 'Resume · Space' : 'Pause · Space'}</button><button className="button tertiary" onClick={() => void finishRound(true)} type="button">End round</button></div>
        </section>
      )}
    </div>
  );
}

function RoundResult({ previousBest, round }: { previousBest?: number; round: PracticeRound }) {
  const summary = summarizeAttempts(round.attempts);
  return (
    <section className="round-result surface">
      <div className="result-score"><span>Combined result</span><strong>{round.attempts.length ? Math.round(round.combinedPercent) : '—'}<small>{round.attempts.length ? '%' : 'unscored'}</small></strong></div>
      <dl><div><dt>Pitch accuracy</dt><dd>{round.attempts.length ? `${Math.round(round.pitchAccuracyPercent)}%` : '—'}</dd></div><div><dt>Timing accuracy</dt><dd>{round.attempts.length ? `${Math.round(round.timingAccuracyPercent)}%` : '—'}</dd></div><div><dt>Correct / wrong / missed</dt><dd>{summary.correct} / {summary.wrong} / {summary.missed}</dd></div><div><dt>Early / late / uncertain</dt><dd>{summary.early} / {summary.late} / {summary.uncertain}</dd></div><div><dt>Average timing offset</dt><dd>{round.averageTimingOffsetMs === undefined ? '—' : `${Math.round(round.averageTimingOffsetMs)} ms`}</dd></div><div><dt>Best streak</dt><dd>{round.bestStreak}</dd></div><div><dt>Previous best · same BPM</dt><dd>{previousBest === undefined ? 'No earlier scored round' : `${Math.round(previousBest)}%`}</dd></div></dl>
    </section>
  );
}
