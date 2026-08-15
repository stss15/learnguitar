import { describe, expect, it } from 'vitest';
import type { PracticeSession } from '../../domain';
import { checkpointMatchesGuidedBlock, resolveGuidedRoundIdentity } from './recovery';

const currentSession: PracticeSession = {
  id: 'current-session',
  instrumentProfileId: 'guitar',
  status: 'paused',
  startedAt: '2026-08-01T10:00:00.000Z',
  plannedDurationMinutes: 15,
  elapsedSeconds: 20,
  activeBlockIndex: 1,
  completedBlocks: [
    { blockId: 'warm-up', category: 'warm-up', plannedSeconds: 120, completedSeconds: 20, activityIds: [], phase: 'complete' },
    { blockId: 'current-technique', category: 'technique', plannedSeconds: 300, completedSeconds: 0, activityIds: [], phase: 'ready' },
  ],
  rounds: [],
  riffIds: [],
  songIds: [],
};

describe('Practice-round guided identity', () => {
  it('never rebinds a recovered round to a newer directed block', () => {
    expect(resolveGuidedRoundIdentity(
      { activeSessionId: 'old-session', expectedBlockId: 'old-technique' },
      { activeSessionId: currentSession.id, expectedBlockId: 'current-technique' },
    )).toEqual({ activeSessionId: 'old-session', expectedBlockId: 'old-technique' });
  });

  it('matches only the same session and active block', () => {
    expect(checkpointMatchesGuidedBlock({ activeSessionId: currentSession.id, expectedBlockId: 'current-technique' }, currentSession)).toBe(true);
    expect(checkpointMatchesGuidedBlock({ activeSessionId: currentSession.id, expectedBlockId: 'warm-up' }, currentSession)).toBe(false);
    expect(checkpointMatchesGuidedBlock({ activeSessionId: 'old-session', expectedBlockId: 'current-technique' }, currentSession)).toBe(false);
  });
});
