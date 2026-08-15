import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PropsWithChildren,
} from 'react';
import type {
  AppSettings,
  JournalEntry,
  PracticeRound,
  PracticeSession,
  Routine,
  RoutineCategory,
  SessionActivitySelection,
  SessionBlockRole,
  SessionReflection,
} from '../domain';
import { db, getSettings, initializeDatabase, saveSettings } from '../persistence/database';
import { defaultSettings } from '../persistence/defaults';
import { allocateRoutineMinutes } from '../session/allocation';
import { buildDirectedSessionBlocks, DIRECTED_ROLE_COPY } from '../features/session/sessionPlan';

interface AppContextValue {
  activeSession?: PracticeSession;
  addRound: (round: PracticeRound) => Promise<void>;
  endSession: (reflection?: SessionReflection | string) => Promise<PracticeSession | undefined>;
  error?: string;
  lastCompletedSession?: PracticeSession;
  loading: boolean;
  pauseSession: () => void;
  ready: boolean;
  beginBlockActivity: (expectedBlockId?: string) => void;
  completeBlockActivity: (expectedBlockId?: string) => void;
  recordActivity: (category: RoutineCategory, activityId: string) => void;
  resetBlockChoice: () => void;
  resumeSession: () => void;
  selectSessionActivity: (activity: SessionActivitySelection) => void;
  settings: AppSettings;
  skipBlock: () => void;
  startSession: (routine: Routine, durationMinutes: number) => Promise<PracticeSession>;
  toast?: string;
  updateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  clearToast: () => void;
}

const AppContext = createContext<AppContextValue | undefined>(undefined);

const createId = (prefix: string) => `${prefix}-${globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2)}`;

function journalFromSession(session: PracticeSession, reflection?: SessionReflection): JournalEntry {
  const endedAt = session.endedAt ?? new Date().toISOString();
  const startedAt = session.firstActiveAt ?? session.startedAt;
  const scoredRounds = session.rounds.filter((round) => round.attempts.length > 0);
  const average = (key: 'pitchAccuracyPercent' | 'timingAccuracyPercent') => scoredRounds.length
    ? scoredRounds.reduce((total, round) => total + round[key], 0) / scoredRounds.length
    : undefined;
  return {
    id: createId('journal'),
    date: startedAt.slice(0, 10),
    startedAt,
    endedAt,
    totalDurationMinutes: Math.round(session.elapsedSeconds / 6) / 10,
    plannedDurationMinutes: session.plannedDurationMinutes,
    sessionId: session.id,
    completedBlocks: session.completedBlocks.filter((block) => block.completedSeconds > 0),
    exerciseIds: [...new Set(session.rounds.map((round) => round.exerciseId))],
    rounds: session.rounds,
    pitchAccuracyPercent: average('pitchAccuracyPercent'),
    timingAccuracyPercent: average('timingAccuracyPercent'),
    bestStreak: scoredRounds.length ? Math.max(...scoredRounds.map((round) => round.bestStreak)) : undefined,
    riffIds: session.riffIds,
    songIds: session.songIds,
    focusRating: reflection?.focusRating,
    enjoymentRating: reflection?.enjoymentRating,
    progressRating: reflection?.progressRating,
    note: session.note,
    source: 'session',
  };
}

function roleForCategory(category: RoutineCategory): SessionBlockRole {
  if (category === 'warm-up') return 'warm-up';
  if (category === 'technique') return 'technique';
  if (category === 'ear-training') return 'closing';
  if (category === 'riff' || category === 'song') return 'music';
  return 'warm-up';
}

/** Add safe directed-flow defaults while preserving every second from older sessions. */
export function normalizeRecoveredSession(session: PracticeSession): PracticeSession {
  const hasSeparateRiffAndSong = session.completedBlocks.some((block) => block.category === 'riff')
    && session.completedBlocks.some((block) => block.category === 'song');
  const needsDirectedMigration = session.completedBlocks.every((block) => !block.role && !block.phase)
    || (session.completedBlocks.length >= 5 && hasSeparateRiffAndSong);

  if (needsDirectedMigration) {
    const totalSeconds = Math.max(1, session.completedBlocks.reduce((total, block) => total + block.plannedSeconds, 0));
    const allocation = session.completedBlocks.map((block) => ({
      id: block.blockId,
      title: block.title ?? block.category,
      category: block.category,
      percentage: block.plannedSeconds / totalSeconds * 100,
      minutes: block.plannedSeconds / 60,
      seconds: block.plannedSeconds,
    }));
    const directed = buildDirectedSessionBlocks(allocation).map((block) => {
      const sourceBlocks = session.completedBlocks.filter((source) => roleForCategory(source.category) === block.role);
      return {
        ...block,
        completedSeconds: sourceBlocks.reduce((total, source) => total + source.completedSeconds, 0),
        activityIds: [...new Set(sourceBlocks.flatMap((source) => source.activityIds))],
      };
    });
    const firstIncompleteIndex = directed.findIndex((block) => block.completedSeconds < block.plannedSeconds);
    const allComplete = firstIncompleteIndex < 0;
    const activeBlockIndex = allComplete ? Math.max(0, directed.length - 1) : firstIncompleteIndex;
    const completedBlocks = directed.map((block, index) => ({
      ...block,
      phase: allComplete || index < activeBlockIndex ? 'complete' as const : 'choosing' as const,
    }));
    return {
      ...session,
      status: allComplete || session.status === 'reflecting' ? 'reflecting' : 'planning',
      activeBlockIndex,
      completedBlocks,
    };
  }

  let recoveredStatus = session.status === 'active' ? 'paused' as const : session.status;
  const completedBlocks = session.completedBlocks.map((block, index) => {
    const role = block.role ?? roleForCategory(block.category);
    const inferredPhase = index < session.activeBlockIndex
      ? 'complete' as const
      : index === session.activeBlockIndex && (session.status === 'active' || session.status === 'paused')
        ? 'active' as const
        : 'choosing' as const;
    const candidatePhase = block.phase ?? inferredPhase;
    const phase = index === session.activeBlockIndex
      && !block.selectedActivity
      && (candidatePhase === 'active' || candidatePhase === 'ready')
      ? 'choosing' as const
      : candidatePhase;
    if (index === session.activeBlockIndex && (phase === 'choosing' || phase === 'ready')) recoveredStatus = 'planning';
    return {
      ...block,
      role,
      title: block.title ?? DIRECTED_ROLE_COPY[role].title,
      phase,
    };
  });
  return {
    ...session,
    status: recoveredStatus,
    completedBlocks,
  };
}

export function AppProvider({ children }: PropsWithChildren) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const [settings, setSettings] = useState<AppSettings>(defaultSettings);
  const [activeSession, setActiveSession] = useState<PracticeSession>();
  const [lastCompletedSession, setLastCompletedSession] = useState<PracticeSession>();
  const [toast, setToast] = useState<string>();
  const completingSessionId = useRef<string | undefined>(undefined);
  const sessionRef = useRef(activeSession);
  sessionRef.current = activeSession;

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        await initializeDatabase();
        const [storedSettings, recovered] = await Promise.all([
          getSettings(),
          db.activeSessions.toCollection().first(),
        ]);
        if (cancelled) return;
        setSettings(storedSettings);
        if (recovered) {
          const normalized = normalizeRecoveredSession(recovered);
          setActiveSession(normalized);
          await db.activeSessions.put(normalized);
          setToast(normalized.status === 'paused' ? 'Paused session recovered.' : 'Session recovered.');
        }
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Local storage could not be opened.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (settings.appearance === 'system') root.removeAttribute('data-theme');
    else root.dataset.theme = settings.appearance;
  }, [settings.appearance]);

  useEffect(() => {
    const root = document.documentElement;
    if (settings.reducedMotion === 'system') root.removeAttribute('data-motion');
    else root.dataset.motion = settings.reducedMotion;
  }, [settings.reducedMotion]);

  useEffect(() => {
    if (!activeSession) return;
    const timeout = window.setTimeout(() => {
      void db.activeSessions.put(activeSession).catch(() => {
        setError('The session is still open, but its latest checkpoint could not be saved. Export your data before closing Fretline.');
      });
    }, 400);
    return () => window.clearTimeout(timeout);
  }, [activeSession]);

  useEffect(() => {
    if (activeSession?.status !== 'active') return;
    let lastTickAt = Date.now();
    const interval = window.setInterval(() => {
      const nowMs = Date.now();
      const elapsedWholeSeconds = Math.floor(Math.max(0, nowMs - lastTickAt) / 1000);
      if (elapsedWholeSeconds < 1) return;
      lastTickAt += elapsedWholeSeconds * 1000;
      setActiveSession((current) => {
        if (!current || current.status !== 'active') return current;
        const now = new Date().toISOString();
        const activeBlock = current.completedBlocks[current.activeBlockIndex];
        if (!activeBlock) return current;
        const appliedSeconds = Math.min(elapsedWholeSeconds, Math.max(0, activeBlock.plannedSeconds - activeBlock.completedSeconds));
        const nextBlocks = current.completedBlocks.map((block, index) => index === current.activeBlockIndex
          ? { ...block, completedSeconds: Math.min(block.plannedSeconds, block.completedSeconds + appliedSeconds) }
          : block);
        const currentBlockDone = nextBlocks[current.activeBlockIndex]?.completedSeconds >= nextBlocks[current.activeBlockIndex]?.plannedSeconds;
        const isFinal = current.activeBlockIndex >= nextBlocks.length - 1;
        if (currentBlockDone) {
          nextBlocks[current.activeBlockIndex] = {
            ...nextBlocks[current.activeBlockIndex],
            phase: 'complete',
            activeEndedAt: now,
          };
        }
        return {
          ...current,
          elapsedSeconds: current.elapsedSeconds + appliedSeconds,
          completedBlocks: nextBlocks,
          activeBlockIndex: currentBlockDone && !isFinal ? current.activeBlockIndex + 1 : current.activeBlockIndex,
          status: currentBlockDone ? (isFinal ? 'reflecting' : 'planning') : current.status,
        };
      });
    }, 1000);
    return () => window.clearInterval(interval);
  }, [activeSession?.status]);

  useEffect(() => {
    if (activeSession?.status !== 'completed') return;
    if (completingSessionId.current === activeSession.id) return;
    completingSessionId.current = activeSession.id;
    void (async () => {
      const completed = { ...activeSession, endedAt: new Date().toISOString() };
      const journal = journalFromSession(completed);
      try {
        await db.transaction('rw', [db.sessions, db.rounds, db.journalEntries, db.activeSessions], async () => {
          await db.sessions.put(completed);
          if (completed.rounds.length) await db.rounds.bulkPut(completed.rounds);
          await db.journalEntries.put(journal);
          await db.activeSessions.delete(completed.id);
        });
        setLastCompletedSession(completed);
        setActiveSession(undefined);
        setToast('Session complete and saved to your journal.');
      } catch {
        completingSessionId.current = undefined;
        setError('The completed session could not be saved. It remains open so no practice data is lost.');
      }
    })();
  }, [activeSession]);

  useEffect(() => {
    const pauseWhenHidden = () => {
      if (document.hidden) {
        setActiveSession((current) => {
          if (current?.status !== 'active') return current;
          const activityKind = current.completedBlocks[current.activeBlockIndex]?.selectedActivity?.kind;
          return activityKind === 'riff' || activityKind === 'solo' || activityKind === 'song'
            ? current
            : { ...current, status: 'paused' };
        });
      }
    };
    document.addEventListener('visibilitychange', pauseWhenHidden);
    return () => document.removeEventListener('visibilitychange', pauseWhenHidden);
  }, []);

  const updateSettings = useCallback(async (patch: Partial<AppSettings>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    try {
      await saveSettings(next);
    } catch {
      setError('Settings could not be saved to this browser.');
    }
  }, [settings]);

  const startSession = useCallback(async (routine: Routine, durationMinutes: number) => {
    const allocation = allocateRoutineMinutes(routine.blocks, durationMinutes);
    const preparedAt = new Date().toISOString();
    const session: PracticeSession = {
      id: createId('session'),
      routineId: routine.id,
      instrumentProfileId: settings.instrumentProfileId,
      status: 'planning',
      preparedAt,
      startedAt: preparedAt,
      plannedDurationMinutes: durationMinutes,
      elapsedSeconds: 0,
      activeBlockIndex: 0,
      completedBlocks: buildDirectedSessionBlocks(allocation),
      rounds: [],
      riffIds: [],
      songIds: [],
    };
    await db.activeSessions.put(session);
    setActiveSession(session);
    setLastCompletedSession(undefined);
    return session;
  }, [settings.instrumentProfileId]);

  const selectSessionActivity = useCallback((activity: SessionActivitySelection) => {
    setActiveSession((current) => {
      if (!current || current.status === 'reflecting') return current;
      const completedBlocks = current.completedBlocks.map((block, index) => index === current.activeBlockIndex
        ? { ...block, selectedActivity: activity, phase: 'ready' as const }
        : block);
      return { ...current, status: 'planning', completedBlocks };
    });
  }, []);

  const resetBlockChoice = useCallback(() => {
    setActiveSession((current) => {
      if (!current || current.status === 'reflecting') return current;
      const completedBlocks = current.completedBlocks.map((block, index) => index === current.activeBlockIndex && block.phase !== 'active'
        ? { ...block, selectedActivity: undefined, phase: 'choosing' as const }
        : block);
      return { ...current, status: 'planning', completedBlocks };
    });
  }, []);

  const beginBlockActivity = useCallback((expectedBlockId?: string) => {
    setActiveSession((current) => {
      if (!current || current.status === 'reflecting') return current;
      const block = current.completedBlocks[current.activeBlockIndex];
      if (expectedBlockId && block?.blockId !== expectedBlockId) return current;
      if (!block?.selectedActivity || (block.phase !== 'ready' && block.phase !== 'active')) return current;
      const now = new Date().toISOString();
      const activityId = block.selectedActivity.sourceId ?? block.selectedActivity.id;
      const completedBlocks = current.completedBlocks.map((item, index) => index === current.activeBlockIndex
        ? {
            ...item,
            phase: 'active' as const,
            activeStartedAt: item.activeStartedAt ?? now,
            activityIds: item.activityIds.includes(activityId) ? item.activityIds : [...item.activityIds, activityId],
          }
        : item);
      // `riffIds` predates first-class solos. Keep that durable field as the
      // non-song music bucket so existing sessions and backups remain valid.
      const isRiff = block.selectedActivity.kind === 'riff' || block.selectedActivity.kind === 'solo';
      const isSong = block.selectedActivity.kind === 'song';
      return {
        ...current,
        status: 'active',
        firstActiveAt: current.firstActiveAt ?? now,
        completedBlocks,
        riffIds: isRiff && !current.riffIds.includes(activityId) ? [...current.riffIds, activityId] : current.riffIds,
        songIds: isSong && !current.songIds.includes(activityId) ? [...current.songIds, activityId] : current.songIds,
      };
    });
  }, []);

  const pauseSession = useCallback(() => setActiveSession((current) => current?.status === 'active' ? { ...current, status: 'paused' } : current), []);
  const resumeSession = useCallback(() => setActiveSession((current) => {
    if (!current || current.status !== 'paused') return current;
    const block = current.completedBlocks[current.activeBlockIndex];
    return block?.phase === 'active' ? { ...current, status: 'active' } : current;
  }), []);

  const advanceFromCurrentBlock = useCallback((phase: 'complete' | 'skipped', expectedBlockId?: string) => {
    setActiveSession((current) => {
      if (!current) return current;
      const block = current.completedBlocks[current.activeBlockIndex];
      if (expectedBlockId && block?.blockId !== expectedBlockId) return current;
      const isFinal = current.activeBlockIndex >= current.completedBlocks.length - 1;
      const now = new Date().toISOString();
      const completedBlocks = current.completedBlocks.map((block, index) => index === current.activeBlockIndex
        ? { ...block, phase, activeEndedAt: block.phase === 'active' ? now : block.activeEndedAt }
        : block);
      return {
        ...current,
        completedBlocks,
        activeBlockIndex: isFinal ? current.activeBlockIndex : current.activeBlockIndex + 1,
        status: isFinal ? 'reflecting' : 'planning',
      };
    });
  }, []);

  const completeBlockActivity = useCallback((expectedBlockId?: string) => advanceFromCurrentBlock('complete', expectedBlockId), [advanceFromCurrentBlock]);

  const skipBlock = useCallback(() => {
    advanceFromCurrentBlock('skipped');
  }, [advanceFromCurrentBlock]);

  const recordActivity = useCallback((category: RoutineCategory, activityId: string) => {
    setActiveSession((current) => {
      if (!current) return current;
      const completedBlocks = current.completedBlocks.map((block, index) => index === current.activeBlockIndex
        && (block.category === category || block.role === 'music') && !block.activityIds.includes(activityId)
        ? { ...block, activityIds: [...block.activityIds, activityId] }
        : block);
      return {
        ...current,
        completedBlocks,
        riffIds: category === 'riff' && !current.riffIds.includes(activityId) ? [...current.riffIds, activityId] : current.riffIds,
        songIds: category === 'song' && !current.songIds.includes(activityId) ? [...current.songIds, activityId] : current.songIds,
      };
    });
  }, []);

  const addRound = useCallback(async (round: PracticeRound) => {
    await db.rounds.put(round);
    setActiveSession((current) => current ? { ...current, rounds: [...current.rounds, round] } : current);
  }, []);

  const endSession = useCallback(async (reflectionOrNote?: SessionReflection | string) => {
    const current = sessionRef.current;
    if (!current) return undefined;
    const reflection = typeof reflectionOrNote === 'string'
      ? undefined
      : reflectionOrNote;
    const note = typeof reflectionOrNote === 'string'
      ? reflectionOrNote
      : reflection?.comment;
    const ended: PracticeSession = {
      ...current,
      status: current.status === 'reflecting' || current.completedBlocks.every((block) => block.phase === 'complete' || block.phase === 'skipped')
        ? 'completed'
        : 'ended-early',
      endedAt: new Date().toISOString(),
      note,
    };
    const journal = journalFromSession(ended, reflection);
    try {
      await db.transaction('rw', [db.sessions, db.rounds, db.journalEntries, db.activeSessions], async () => {
        await db.sessions.put(ended);
        if (ended.rounds.length) await db.rounds.bulkPut(ended.rounds);
        await db.journalEntries.put(journal);
        await db.activeSessions.delete(ended.id);
      });
      setLastCompletedSession(ended);
      setActiveSession(undefined);
      setToast(ended.status === 'completed' ? 'Session complete and saved to your journal.' : 'Partial session saved to your journal.');
      return ended;
    } catch {
      setError('The session could not be saved. It remains open so no practice data is lost.');
      return undefined;
    }
  }, []);

  const value = useMemo<AppContextValue>(() => ({
    activeSession,
    addRound,
    beginBlockActivity,
    completeBlockActivity,
    endSession,
    error,
    lastCompletedSession,
    loading,
    pauseSession,
    ready: !loading && !error,
    recordActivity,
    resetBlockChoice,
    resumeSession,
    selectSessionActivity,
    settings,
    skipBlock,
    startSession,
    toast,
    updateSettings,
    clearToast: () => setToast(undefined),
  }), [activeSession, addRound, beginBlockActivity, completeBlockActivity, endSession, error, lastCompletedSession, loading, pauseSession, recordActivity, resetBlockChoice, resumeSession, selectSessionActivity, settings, skipBlock, startSession, toast, updateSettings]);

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const context = useContext(AppContext);
  if (!context) throw new Error('useApp must be used inside AppProvider.');
  return context;
}
