import { describe, expect, it } from 'vitest';
import type { SessionActivitySelection } from '../../domain';
import { sessionActivityDiagram } from './activityDiagram';

const selection = (
  overrides: Partial<SessionActivitySelection>,
): SessionActivitySelection => ({
  id: 'activity',
  kind: 'spider',
  title: 'Activity',
  description: '',
  setupInstruction: '',
  activeInstruction: '',
  ...overrides,
});

describe('session activity diagram', () => {
  it('lays the spider warm-up across every string, one finger per fret', () => {
    const diagram = sessionActivityDiagram(selection({ kind: 'spider' }));

    expect(diagram).toBeDefined();
    expect(diagram!.positions).toHaveLength(24);
    expect(new Set(diagram!.positions.map((position) => position.fret)))
      .toEqual(new Set([5, 6, 7, 8]));
    expect(new Set(diagram!.positions.map((position) => position.stringIndex)))
      .toEqual(new Set([0, 1, 2, 3, 4, 5]));
    // Fingers are numbered 1–4 across the four frets.
    expect(diagram!.positions.filter((position) => position.interval === '1'))
      .toHaveLength(6);
  });

  it('names the spider notes correctly on the low E string', () => {
    const diagram = sessionActivityDiagram(selection({ kind: 'spider' }))!;
    // Low E is the last visual row; fret 5 on the low E string is A.
    const lowEFifth = diagram.positions.find(
      (position) => position.stringIndex === 5 && position.fret === 5,
    );
    expect(lowEFifth?.note).toBe('A');
  });

  it('draws a scale preset once per position with roots marked', () => {
    const diagram = sessionActivityDiagram(selection({
      kind: 'learn-scale',
      exercisePreset: {
        type: 'minor-pentatonic',
        keyPitchClass: 9,
        direction: 'ascending-descending',
        patternIndex: 0,
        inversion: 'root',
        voicingIndex: 0,
        cagedIndex: 0,
      },
    }));

    expect(diagram).toBeDefined();
    // Ascending-descending revisits positions; each shape is drawn once.
    const keys = diagram!.positions.map((p) => `${p.stringIndex}-${p.fret}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(diagram!.positions.some((position) => position.isRoot)).toBe(true);
    expect(diagram!.startFret).toBeLessThan(diagram!.endFret);
  });

  it('keeps the drawn window around the shape', () => {
    const diagram = sessionActivityDiagram(selection({
      kind: 'practice-scale',
      exercisePreset: {
        type: 'minor-pentatonic',
        keyPitchClass: 9,
        direction: 'ascending',
        patternIndex: 0,
        inversion: 'root',
        voicingIndex: 0,
        cagedIndex: 0,
      },
    }))!;
    const frets = diagram.positions.map((position) => position.fret);

    expect(diagram.startFret).toBeLessThanOrEqual(Math.min(...frets));
    expect(diagram.endFret).toBeGreaterThanOrEqual(Math.max(...frets));
    expect(diagram.startFret).toBeGreaterThanOrEqual(0);
  });

  it('offers no diagram where there is no single fixed shape', () => {
    expect(sessionActivityDiagram(undefined)).toBeUndefined();
    expect(sessionActivityDiagram(selection({ kind: 'song' }))).toBeUndefined();
    expect(sessionActivityDiagram(selection({ kind: 'riff' }))).toBeUndefined();
    expect(sessionActivityDiagram(selection({ kind: 'tuner' }))).toBeUndefined();
    expect(sessionActivityDiagram(selection({ kind: 'ear-find' }))).toBeUndefined();
    // A scale activity with no preset has nothing to draw either.
    expect(sessionActivityDiagram(selection({ kind: 'learn-scale' }))).toBeUndefined();
  });
});
