import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PracticeRound, PracticeSession, Routine, SessionActivitySelection } from '../domain';
import { db, initializeDatabase } from '../persistence/database';
import { AppProvider, normalizeRecoveredSession, useApp } from './AppProvider';

const routine: Routine = {
  id: 'two-block-routine',
  name: 'Two calm blocks',
  isDefault: false,
  createdAt: '2026-08-01T10:00:00.000Z',
  updatedAt: '2026-08-01T10:00:00.000Z',
  blocks: [
    { id: 'warm', title: 'Warm-up', category: 'warm-up', percentage: 50 },
    { id: 'technique', title: 'Technique', category: 'technique', percentage: 50 },
  ],
};

function scoredRound(
  id: string,
  pitchAccuracyPercent: number,
  timingAccuracyPercent: number,
  bestStreak: number,
): PracticeRound {
  return {
    id,
    exerciseId: 'exercise-a-minor',
    bpm: 80,
    notesPerBeat: 1,
    countInBeats: 4,
    plannedDurationSeconds: 60,
    startedAt: '2026-08-01T10:00:00.000Z',
    endedAt: '2026-08-01T10:01:00.000Z',
    attempts: [{
      id: `${id}-attempt`,
      expectedMidi: 57,
      detectedMidi: 57,
      pitchResult: 'correct',
      timingResult: 'on-time',
      timingDeltaMs: 0,
      confidence: 1,
      inputLevel: 0.5,
      occurredAtAudioTime: 1,
    }],
    pitchAccuracyPercent,
    timingAccuracyPercent,
    combinedPercent: Math.sqrt(pitchAccuracyPercent * timingAccuracyPercent),
    averageTimingOffsetMs: 0,
    bestStreak,
  };
}

beforeEach(async () => {
  await db.delete();
});

afterEach(async () => {
  vi.useRealTimers();
  Object.defineProperty(document, 'hidden', { configurable: true, value: false });
  cleanup();
  await db.delete();
});

describe('practice session totals', () => {
  it('migrates an interrupted five-bucket session into a usable four-step choice', () => {
    const legacy: PracticeSession = {
      id: 'legacy-active',
      instrumentProfileId: 'electric-standard',
      status: 'paused',
      startedAt: '2026-08-01T10:00:00.000Z',
      plannedDurationMinutes: 30,
      elapsedSeconds: 18,
      activeBlockIndex: 0,
      completedBlocks: [
        { blockId: 'warm', category: 'warm-up', plannedSeconds: 300, completedSeconds: 18, activityIds: [], role: 'warm-up', phase: 'active' },
        { blockId: 'technique', category: 'technique', plannedSeconds: 540, completedSeconds: 0, activityIds: [], role: 'technique', phase: 'choosing' },
        { blockId: 'ear', category: 'ear-training', plannedSeconds: 270, completedSeconds: 0, activityIds: [], role: 'closing', phase: 'choosing' },
        { blockId: 'riff', category: 'riff', plannedSeconds: 270, completedSeconds: 0, activityIds: [], role: 'music', phase: 'choosing' },
        { blockId: 'song', category: 'song', plannedSeconds: 420, completedSeconds: 0, activityIds: [], role: 'music', phase: 'choosing' },
      ],
      rounds: [],
      riffIds: [],
      songIds: [],
    };

    const recovered = normalizeRecoveredSession(legacy);

    expect(recovered.status).toBe('planning');
    expect(recovered.completedBlocks).toHaveLength(4);
    expect(recovered.completedBlocks.map((block) => block.role)).toEqual(['warm-up', 'technique', 'music', 'closing']);
    expect(recovered.completedBlocks[0]).toMatchObject({ completedSeconds: 18, phase: 'choosing' });
    expect(recovered.completedBlocks[2].plannedSeconds).toBe(690);
    expect(recovered.elapsedSeconds).toBe(18);
  });

  it('returns a recovered active block without a selection to a non-timed choice', () => {
    const recovered = normalizeRecoveredSession({
      id: 'missing-selection',
      instrumentProfileId: 'electric-standard',
      status: 'paused',
      startedAt: '2026-08-01T10:00:00.000Z',
      plannedDurationMinutes: 10,
      elapsedSeconds: 5,
      activeBlockIndex: 0,
      completedBlocks: [{ blockId: 'warm', category: 'warm-up', role: 'warm-up', title: 'Warm-up', phase: 'active', plannedSeconds: 120, completedSeconds: 5, activityIds: [] }],
      rounds: [],
      riffIds: [],
      songIds: [],
    });

    expect(recovered.status).toBe('planning');
    expect(recovered.completedBlocks[0].phase).toBe('choosing');
  });

  it('keeps unassessed riff time running while its tutorial tab is open', async () => {
    const riffRoutine: Routine = {
      ...routine,
      id: 'riff-only',
      blocks: [{ id: 'music', title: 'Music', category: 'riff', percentage: 100 }],
    };
    const riff: SessionActivitySelection = {
      id: 'riff-smoke',
      kind: 'riff',
      sourceId: 'riff-smoke',
      title: 'Smoke on the Water',
      description: 'Main riff',
      setupInstruction: 'Open the tutorial.',
      activeInstruction: 'Work on one small section.',
      tutorialUrl: 'https://www.youtube.com/watch?v=tCQ0r7vqkFQ',
    };
    const { result } = renderHook(() => useApp(), { wrapper: AppProvider });
    await waitFor(() => expect(result.current.ready).toBe(true));
    await act(async () => { await result.current.startSession(riffRoutine, 1); });
    act(() => { result.current.selectSessionActivity(riff); });
    vi.useFakeTimers();
    act(() => { result.current.beginBlockActivity(); });

    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(result.current.activeSession?.status).toBe('active');
    act(() => { vi.advanceTimersByTime(2_100); });
    expect(result.current.activeSession?.elapsedSeconds).toBe(2);

    act(() => { result.current.pauseSession(); });
    expect(result.current.activeSession?.status).toBe('paused');
  });

  it('never counts choosing or setup time and advances only after real activity time', async () => {
    const activity: SessionActivitySelection = {
      id: 'warm-spider',
      kind: 'spider',
      title: 'Spider reset',
      description: 'Simple warm-up',
      setupInstruction: 'Get ready.',
      activeInstruction: 'Play slowly.',
    };
    const { result } = renderHook(() => useApp(), { wrapper: AppProvider });
    await waitFor(() => expect(result.current.ready).toBe(true));

    await act(async () => {
      await result.current.startSession(routine, 2);
    });
    expect(result.current.activeSession).toMatchObject({ status: 'planning', elapsedSeconds: 0, activeBlockIndex: 0 });
    expect(result.current.activeSession?.completedBlocks[0]).toMatchObject({ phase: 'choosing', completedSeconds: 0 });

    vi.useFakeTimers();
    act(() => { vi.advanceTimersByTime(5_000); });
    expect(result.current.activeSession?.elapsedSeconds).toBe(0);

    act(() => { result.current.selectSessionActivity(activity); });
    expect(result.current.activeSession?.completedBlocks[0]).toMatchObject({ phase: 'ready', selectedActivity: { id: activity.id } });
    act(() => { vi.advanceTimersByTime(5_000); });
    expect(result.current.activeSession?.elapsedSeconds).toBe(0);

    act(() => { result.current.beginBlockActivity('a-stale-block'); });
    expect(result.current.activeSession).toMatchObject({ status: 'planning', elapsedSeconds: 0 });
    act(() => { result.current.beginBlockActivity(); });
    act(() => { vi.advanceTimersByTime(3_100); });
    expect(result.current.activeSession).toMatchObject({ status: 'active', elapsedSeconds: 3 });
    expect(result.current.activeSession?.completedBlocks[0].completedSeconds).toBe(3);

    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(result.current.activeSession?.status).toBe('paused');
    act(() => { vi.advanceTimersByTime(4_000); });
    expect(result.current.activeSession?.elapsedSeconds).toBe(3);

    act(() => { result.current.completeBlockActivity('a-stale-block'); });
    expect(result.current.activeSession).toMatchObject({ status: 'paused', activeBlockIndex: 0 });
    act(() => { result.current.completeBlockActivity(); });
    expect(result.current.activeSession).toMatchObject({ status: 'planning', activeBlockIndex: 1, elapsedSeconds: 3 });
    expect(result.current.activeSession?.completedBlocks[0].phase).toBe('complete');
    expect(result.current.activeSession?.completedBlocks[1].phase).toBe('choosing');
  });

  it('keeps elapsed time, completed blocks, persisted rounds, and journal totals consistent', async () => {
    const recovered: PracticeSession = {
      id: 'recovered-session',
      routineId: routine.id,
      instrumentProfileId: 'instrument-electric-standard',
      status: 'active',
      startedAt: '2026-08-01T10:00:00.000Z',
      plannedDurationMinutes: 2,
      elapsedSeconds: 90,
      activeBlockIndex: 1,
      completedBlocks: [
        { blockId: 'warm', category: 'warm-up', plannedSeconds: 60, completedSeconds: 60, activityIds: [] },
        { blockId: 'technique', category: 'technique', plannedSeconds: 60, completedSeconds: 30, activityIds: ['exercise-a-minor'] },
      ],
      rounds: [
        scoredRound('round-one', 100, 80, 5),
        scoredRound('round-two', 60, 60, 3),
        { ...scoredRound('round-unscored', 0, 0, 0), attempts: [] },
      ],
      riffIds: [],
      songIds: [],
    };
    await initializeDatabase(db);
    await db.activeSessions.put(recovered);
    const { result } = renderHook(() => useApp(), { wrapper: AppProvider });
    await waitFor(() => expect(result.current).toMatchObject({ ready: true, activeSession: { id: recovered.id, status: 'planning' } }));
    expect(result.current.activeSession?.completedBlocks[1]).toMatchObject({ phase: 'choosing', completedSeconds: 30 });
    await act(async () => {
      await result.current.endSession('Comfortable pace.');
    });

    const savedSession = await db.sessions.toCollection().first();
    const journal = await db.journalEntries.toCollection().first();
    expect(savedSession).toMatchObject({
      status: 'ended-early',
      plannedDurationMinutes: 2,
      elapsedSeconds: 90,
      note: 'Comfortable pace.',
    });
    expect(savedSession?.completedBlocks.map((block) => block.completedSeconds)).toEqual([60, 30]);
    expect(savedSession?.completedBlocks.reduce((total, block) => total + block.completedSeconds, 0)).toBe(
      savedSession?.elapsedSeconds,
    );
    expect(savedSession?.rounds.map((round) => round.id)).toEqual(['round-one', 'round-two', 'round-unscored']);
    expect(await db.rounds.count()).toBe(3);

    expect(journal).toMatchObject({
      sessionId: savedSession?.id,
      totalDurationMinutes: 1.5,
      plannedDurationMinutes: 2,
      pitchAccuracyPercent: 80,
      timingAccuracyPercent: 70,
      bestStreak: 5,
      exerciseIds: ['exercise-a-minor'],
      note: 'Comfortable pace.',
    });
    expect(journal?.completedBlocks.map((block) => block.completedSeconds)).toEqual([60, 30]);
    expect(await db.activeSessions.count()).toBe(0);
  });

  it('does not count unplayed blocks in the journal when a session ends immediately', async () => {
    const { result } = renderHook(() => useApp(), { wrapper: AppProvider });
    await waitFor(() => expect(result.current.ready).toBe(true));

    await act(async () => {
      await result.current.startSession(routine, 2);
    });
    await act(async () => {
      await result.current.endSession();
    });

    const journal = await db.journalEntries.toCollection().first();
    expect(journal?.completedBlocks).toEqual([]);
    expect(journal?.totalDurationMinutes).toBe(0);
    expect(journal?.pitchAccuracyPercent).toBeUndefined();
    expect(journal?.timingAccuracyPercent).toBeUndefined();
    expect(journal?.bestStreak).toBeUndefined();
  });

  it('saves the three required reflection ratings and optional comment', async () => {
    const { result } = renderHook(() => useApp(), { wrapper: AppProvider });
    await waitFor(() => expect(result.current.ready).toBe(true));
    await act(async () => {
      await result.current.startSession(routine, 2);
    });
    await waitFor(() => expect(result.current.activeSession).toBeDefined());
    await act(async () => {
      await result.current.endSession({
        focusRating: 4,
        enjoymentRating: 5,
        progressRating: 3,
        comment: 'The slow pass felt settled.',
      });
    });

    expect(await db.journalEntries.toCollection().first()).toMatchObject({
      focusRating: 4,
      enjoymentRating: 5,
      progressRating: 3,
      note: 'The slow pass felt settled.',
    });
  });
});
