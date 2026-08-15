import type { PracticeRoundCheckpoint, PracticeSession } from '../../domain';

export interface GuidedRoundIdentity {
  activeSessionId?: string;
  expectedBlockId?: string;
}

/** Recovery identity always wins so an old round cannot attach to a newer block. */
export function resolveGuidedRoundIdentity(
  recovery: GuidedRoundIdentity | undefined,
  current: GuidedRoundIdentity | undefined,
): GuidedRoundIdentity {
  return recovery ? { ...recovery } : current ? { ...current } : {};
}

export function checkpointMatchesGuidedBlock(
  checkpoint: Pick<PracticeRoundCheckpoint, 'activeSessionId' | 'expectedBlockId'> | GuidedRoundIdentity,
  session: PracticeSession | undefined,
): boolean {
  if (!checkpoint.activeSessionId || !checkpoint.expectedBlockId || !session) return false;
  return session.id === checkpoint.activeSessionId
    && session.completedBlocks[session.activeBlockIndex]?.blockId === checkpoint.expectedBlockId;
}
