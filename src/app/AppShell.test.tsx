import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PracticeSession } from '../domain';
import { AppShell } from './AppShell';
import { HashRouter } from './router';

const app = vi.hoisted(() => ({
  activeSession: undefined as PracticeSession | undefined,
  clearToast: vi.fn(),
  toast: undefined as string | undefined,
}));

vi.mock('./AppProvider', () => ({ useApp: () => app }));

function activeSession(status: PracticeSession['status'], phase: NonNullable<PracticeSession['completedBlocks'][number]['phase']>): PracticeSession {
  return {
    id: 'guided-session',
    instrumentProfileId: 'electric',
    status,
    startedAt: '2026-08-01T10:00:00.000Z',
    plannedDurationMinutes: 15,
    elapsedSeconds: 10,
    activeBlockIndex: 0,
    completedBlocks: [{
      blockId: 'warm',
      category: 'warm-up',
      role: 'warm-up',
      title: 'Warm-up',
      phase,
      plannedSeconds: 120,
      completedSeconds: 10,
      activityIds: [],
    }],
    rounds: [],
    riffIds: [],
    songIds: [],
  };
}

beforeEach(() => {
  window.location.hash = '/practice';
  app.activeSession = undefined;
  app.toast = undefined;
  app.clearToast.mockClear();
});

afterEach(() => cleanup());

describe('session strip hand-off', () => {
  it('returns to the guide when a playing activity advances to the next choice', async () => {
    app.activeSession = activeSession('active', 'active');
    const { rerender } = render(<HashRouter><AppShell><p>Activity page</p></AppShell></HashRouter>);
    expect(window.location.hash).toBe('#/practice');

    app.activeSession = {
      ...activeSession('planning', 'choosing'),
      activeBlockIndex: 0,
    };
    rerender(<HashRouter><AppShell><p>Activity page</p></AppShell></HashRouter>);

    await waitFor(() => expect(window.location.hash).toBe('#/session/guided-session'));
  });

  it('does not redirect while the player is simply setting up a ready activity', async () => {
    app.activeSession = activeSession('planning', 'ready');
    const { rerender } = render(<HashRouter><AppShell><p>Activity page</p></AppShell></HashRouter>);
    rerender(<HashRouter><AppShell><p>Activity page</p></AppShell></HashRouter>);

    await new Promise((resolve) => window.setTimeout(resolve, 20));
    expect(window.location.hash).toBe('#/practice');
    expect(document.body.textContent).toContain('Ready');
  });
});
