import { useEffect, useRef, useState } from 'react';
import { Link } from '../../app/router';
import { useApp } from '../../app/AppProvider';
import { useAudioEngine } from '../../audio/useAudioEngine';
import { clarityThresholdsForConfidence } from '../../audio/types';
import { MetronomeScheduler } from '../../audio/metronome';
import { getOutputBus, setOutputVolume } from '../../audio/outputBus';
import { OutputVolumeControl, PracticeRail, StatusBadge, TimerDisplay, type PracticeRailEvent } from '../../components';
import { db } from '../../persistence/database';
import { timingWindowFor } from '../../scoring/scoring';
import './rhythm.css';

interface StrumAttempt { id: string; expectedTime: number; deltaMs?: number; result: 'on-time' | 'early' | 'late' | 'missed' }

export function RhythmWarmupPage() {
  const { activeSession, beginBlockActivity, completeBlockActivity, pauseSession, settings, updateSettings } = useApp();
  const audio = useAudioEngine({ analysis: {
    a4Hz: settings.a4FrequencyHz,
    ...clarityThresholdsForConfidence(settings.pitchConfidenceThreshold),
    ...(settings.inputLevelThreshold !== undefined ? { gateDb: settings.inputLevelThreshold } : {}),
  } });
  const [bpm, setBpm] = useState(70);
  const [duration, setDuration] = useState(30);
  const [running, setRunning] = useState(false);
  const [remaining, setRemaining] = useState(duration);
  const [attempts, setAttempts] = useState<StrumAttempt[]>([]);
  const [message, setMessage] = useState('Chord identity is not judged');
  const [beatActive, setBeatActive] = useState(false);
  const [beatPosition, setBeatPosition] = useState(0);
  const expectedRef = useRef<Array<{ id: string; time: number }>>([]);
  const attemptsRef = useRef(new Map<string, StrumAttempt>());
  const metronomeRef = useRef<MetronomeScheduler | undefined>(undefined);
  const timersRef = useRef<number[]>([]);
  const unsubscribeRef = useRef<(() => void) | undefined>(undefined);
  const activityStartedAtRef = useRef<number | undefined>(undefined);
  const stopRef = useRef<(save?: boolean) => Promise<void>>(async () => undefined);
  const guidedBlock = activeSession?.completedBlocks[activeSession.activeBlockIndex];
  const guidedRhythm = guidedBlock?.selectedActivity?.kind === 'rhythm';

  const stop = async (save = true) => {
    timersRef.current.forEach((timer) => window.clearTimeout(timer));
    timersRef.current = [];
    unsubscribeRef.current?.();
    metronomeRef.current?.dispose();
    const contextTime = audio.engine.getAudioContext()?.currentTime ?? Number.POSITIVE_INFINITY;
    const eligible = expectedRef.current.filter((slot) => slot.time <= contextTime + timingWindowFor(bpm, 1).assignmentMs / 1000);
    const completed = eligible.map((slot) => attemptsRef.current.get(slot.id) ?? { id: slot.id, expectedTime: slot.time, result: 'missed' as const });
    setAttempts(completed);
    setRunning(false);
    await audio.stop();
    if (save && completed.length && !activeSession) {
      const now = new Date();
      const activeSeconds = activityStartedAtRef.current === undefined ? 0 : Math.max(0, Math.round((performance.now() - activityStartedAtRef.current) / 1000));
      await db.journalEntries.put({
        id: `journal-rhythm-${crypto.randomUUID()}`,
        date: now.toISOString().slice(0, 10),
        startedAt: new Date(now.getTime() - activeSeconds * 1000).toISOString(),
        endedAt: now.toISOString(),
        totalDurationMinutes: Math.round(activeSeconds / 6) / 10,
        completedBlocks: [{ blockId: 'rhythm-warm-up', category: 'warm-up', plannedSeconds: duration, completedSeconds: activeSeconds, activityIds: ['rhythm-warm-up'] }],
        exerciseIds: ['rhythm-warm-up'], rounds: [], riffIds: [], songIds: [], source: 'manual',
      });
      setMessage('Warm-up saved to your journal');
    }
    if (save && guidedRhythm && guidedBlock && activityStartedAtRef.current !== undefined) completeBlockActivity(guidedBlock.blockId);
    activityStartedAtRef.current = undefined;
  };

  useEffect(() => {
    stopRef.current = stop;
  });

  useEffect(() => () => { void stopRef.current(false); }, []);

  const start = async () => {
    setAttempts([]);
    setRemaining(duration);
    attemptsRef.current = new Map();
    try {
      await audio.startMicrophone({ deviceId: settings.microphoneDeviceId });
      const context = audio.engine.getAudioContext();
      if (!context) throw new Error('The audio clock could not start.');
      const metronome = new MetronomeScheduler(
        context,
        getOutputBus(context, settings.outputVolume),
      );
      metronomeRef.current = metronome;
      const startAt = context.currentTime + 0.2;
      const interval = 60 / bpm;
      const beatCount = Math.floor(duration / interval);
      expectedRef.current = Array.from({ length: beatCount }, (_, index) => ({ id: `strum-${index}`, time: startAt + 4 * interval + index * interval }));
      unsubscribeRef.current = audio.engine.subscribeEvents((event) => {
        if (event.type === 'fault') {
          setMessage(`${event.fault.message} Warm-up paused; no future beats were marked missed.`);
          if (guidedRhythm) pauseSession();
          void stop(false);
          return;
        }
        if (event.type !== 'envelope' || event.observation.type !== 'onset') return;
        const window = timingWindowFor(bpm, 1);
        const slot = expectedRef.current
          .filter(({ id }) => !attemptsRef.current.has(id))
          .map((item) => ({ item, delta: (event.observation.atContextTime - item.time) * 1000 - settings.latencyCompensationMs }))
          .filter(({ delta }) => Math.abs(delta) <= window.assignmentMs)
          .sort((a, b) => Math.abs(a.delta) - Math.abs(b.delta))[0];
        if (!slot) return;
        const result = Math.abs(slot.delta) <= window.onTimeMs ? 'on-time' : slot.delta < 0 ? 'early' : 'late';
        const attempt = { id: slot.item.id, expectedTime: slot.item.time, deltaMs: slot.delta, result } as StrumAttempt;
        attemptsRef.current.set(slot.item.id, attempt);
        setAttempts(Array.from(attemptsRef.current.values()));
        setMessage(result === 'on-time' ? 'On time' : `${Math.abs(Math.round(slot.delta))} ms ${result}`);
      });
      metronome.subscribe((beat) => {
        const delay = Math.max(0, (beat.atContextTime - context.currentTime) * 1000);
        timersRef.current.push(window.setTimeout(() => {
          setBeatActive(true);
          setBeatPosition(beat.beat % 4);
          if (!beat.countIn && activityStartedAtRef.current === undefined) {
            activityStartedAtRef.current = performance.now();
            if (guidedRhythm && guidedBlock) beginBlockActivity(guidedBlock.blockId);
          }
          window.setTimeout(() => setBeatActive(false), 120);
        }, delay));
      });
      metronome.start({ bpm, countInBeats: 4, startAt, totalTicks: beatCount + 4 });
      setRunning(true);
      setMessage('Four-beat count in');
      const startWall = performance.now() + (4 * interval + 0.2) * 1000;
      const tick = window.setInterval(() => setRemaining(Math.max(0, Math.ceil(duration - (performance.now() - startWall) / 1000))), 200);
      timersRef.current.push(tick);
      timersRef.current.push(window.setTimeout(() => void stop(), (4 * interval + duration + 0.35) * 1000));
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : 'Microphone could not start.');
      await stop(false);
    }
  };

  useEffect(() => {
    const stopWhenHidden = () => {
      if (!document.hidden || !running) return;
      setMessage('Warm-up paused because this tab lost focus; future beats were not scored.');
      if (guidedRhythm) pauseSession();
      void stop(false);
    };
    document.addEventListener('visibilitychange', stopWhenHidden);
    return () => document.removeEventListener('visibilitychange', stopWhenHidden);
  });

  const onTime = attempts.filter((attempt) => attempt.result === 'on-time').length;
  const early = attempts.filter((attempt) => attempt.result === 'early').length;
  const late = attempts.filter((attempt) => attempt.result === 'late').length;
  const offsets = attempts.flatMap((attempt) => attempt.deltaMs === undefined ? [] : [attempt.deltaMs]);
  const consistency = offsets.length > 1 ? Math.sqrt(offsets.reduce((sum, value) => sum + (value - offsets.reduce((a, b) => a + b, 0) / offsets.length) ** 2, 0) / offsets.length) : undefined;
  const railEvents: PracticeRailEvent[] = attempts.slice(-24).map((attempt, index, items) => ({ id: attempt.id, position: items.length < 2 ? 0.5 : index / (items.length - 1), status: attempt.result === 'on-time' ? 'correct' : 'wrong', ariaLabel: attempt.result }));

  return (
    <div className="page rhythm-page">
      <header className="page-heading"><div><span className="eyebrow">Warm-up · Rhythm</span><h1>Meet the beat cleanly.</h1><p>Strum any comfortable chord. Fretline assesses the start of each strum only—not whether the chord is voiced correctly.</p></div><Link className="button secondary" to="/practice">Back to Practice</Link></header>
      <section className="rhythm-bench surface">
        {!running ? <div className="rhythm-setup"><div className="form-grid"><label className="field"><span>BPM</span><input max="180" min="30" onChange={(event) => setBpm(Number(event.target.value))} type="number" value={bpm} /></label><label className="field"><span>Warm-up length</span><select onChange={(event) => setDuration(Number(event.target.value))} value={duration}><option value="30">30 seconds</option><option value="60">1 minute</option><option value="120">2 minutes</option></select></label></div><OutputVolumeControl id="rhythm-output-volume" label="Click volume" onChange={(outputVolume) => { const context = audio.engine.getAudioContext(); if (context) setOutputVolume(context, outputVolume); void updateSettings({ outputVolume }); }} value={settings.outputVolume} /><div className="inline-notice"><span aria-hidden="true">i</span><div><strong>Only strum onset timing is assessed.</strong><div>Chord name, voicing, tone, buzz and technique are not scored.</div></div></div><div className="button-row"><button className="button" onClick={() => void start()} type="button">Start rhythm warm-up</button><span className="quiet">Headphones help prevent metronome bleed.</span></div></div> : <div className="rhythm-player"><TimerDisplay label="Warm-up remaining" seconds={remaining} size="large" state="running" /><div className="beat-pulse" aria-label={`Beat ${beatPosition + 1} of 4`}>{[0, 1, 2, 3].map((position) => <span className={beatActive && beatPosition === position ? 'active' : ''} key={position} />)}</div><StatusBadge live="polite" tone={message === 'On time' ? 'positive' : 'accent'}>{message}</StatusBadge><PracticeRail ariaLabel="Recent strum timing" beatActive={beatActive} beatPosition={0.5} events={railEvents} showLabels={false} /><div className="rhythm-live-summary"><span>On time <strong>{onTime}</strong></span><span>Early <strong>{early}</strong></span><span>Late <strong>{late}</strong></span><span>Consistency <strong>{consistency === undefined ? '—' : `${Math.round(consistency)} ms spread`}</strong></span></div><button className="button secondary" onClick={() => void stop()} type="button">End warm-up</button></div>}
      </section>
      {!running && attempts.length ? <section className="rhythm-result surface"><h2>Timing summary</h2><dl><div><dt>On time</dt><dd>{onTime}</dd></div><div><dt>Early</dt><dd>{early}</dd></div><div><dt>Late</dt><dd>{late}</dd></div><div><dt>Missed</dt><dd>{attempts.filter((attempt) => attempt.result === 'missed').length}</dd></div><div><dt>Timing consistency</dt><dd>{consistency === undefined ? 'Not enough strums' : `${Math.round(consistency)} ms spread`}</dd></div></dl></section> : null}
    </div>
  );
}
