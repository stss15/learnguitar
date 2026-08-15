import { describe, expect, it } from 'vitest';
import type { NoteAttempt, PracticeRound } from '../domain';
import {
  assignEventsToSlots,
  canScoreMicrophone,
  classifyAttempt,
  suggestTempo,
  summarizeAttempts,
  timingWindowFor,
  type DetectedNoteEvent,
} from './scoring';

const slot = { id: 'slot', expectedMidi: 69, expectedTime: 10 };
const window = { onTimeMs: 75, assignmentMs: 250 };

function detected(overrides: Partial<DetectedNoteEvent> = {}): DetectedNoteEvent {
  return {
    id: 'event',
    onsetTime: 10,
    midi: 69,
    confidence: 0.98,
    inputLevel: 0.4,
    stable: true,
    ...overrides,
  };
}

function attempt(overrides: Partial<NoteAttempt> = {}): NoteAttempt {
  return {
    id: 'attempt',
    expectedMidi: 69,
    detectedMidi: 69,
    pitchResult: 'correct',
    timingResult: 'on-time',
    timingDeltaMs: 0,
    confidence: 0.98,
    inputLevel: 0.4,
    occurredAtAudioTime: 10,
    ...overrides,
  };
}

function suggestionRound(
  pitchAccuracyPercent: number,
  timingAccuracyPercent: number,
  uncertain = 0,
  attemptCount = 10,
): Pick<PracticeRound, 'pitchAccuracyPercent' | 'timingAccuracyPercent' | 'attempts'> {
  return {
    pitchAccuracyPercent,
    timingAccuracyPercent,
    attempts: Array.from({ length: attemptCount }, (_, index) => attempt({
      id: `attempt-${index}`,
      pitchResult: index < uncertain ? 'uncertain' : 'correct',
      timingResult: index < uncertain ? 'unscored' : 'on-time',
    })),
  };
}

describe('practice scoring', () => {
  it('clamps timing windows and disables implausibly fast microphone scoring', () => {
    expect(timingWindowFor(60, 1)).toEqual({ onTimeMs: 100, assignmentMs: 250 });
    expect(timingWindowFor(240, 4)).toEqual({ onTimeMs: 50, assignmentMs: 31.25 });
    expect(canScoreMicrophone(60, 1)).toBe(true);
    expect(canScoreMicrophone(120, 4)).toBe(false);
  });

  it('treats the exact microphone-scoring spacing limit as scoreable', () => {
    expect(canScoreMicrophone(240, 1)).toBe(true);
    expect(canScoreMicrophone(240.001, 1)).toBe(false);
  });

  it.each([
    { onsetTime: 9.925, expected: 'on-time' },
    { onsetTime: 9.924, expected: 'early' },
    { onsetTime: 10.075, expected: 'on-time' },
    { onsetTime: 10.076, expected: 'late' },
  ] as const)('classifies the timing boundary at $onsetTime as $expected', ({ onsetTime, expected }) => {
    expect(classifyAttempt(slot, detected({ onsetTime }), window).timingResult).toBe(expected);
  });

  it('applies measured input latency before timing classification', () => {
    const result = classifyAttempt(slot, detected({ onsetTime: 10.115 }), window, 40);
    expect(result.timingDeltaMs).toBeCloseTo(75, 6);
    expect(result.timingResult).toBe('on-time');
  });

  // The default band runs 30 cents flat to 40 cents sharp: fretting pressure
  // pushes a correctly played note sharp, so sharp gets the extra room.
  it.each([
    { midi: 69.399, expected: 'correct' },
    { midi: 69.401, expected: 'out-of-tune' },
    { midi: 68.701, expected: 'correct' },
    { midi: 68.699, expected: 'out-of-tune' },
    { midi: 69.51, expected: 'wrong' },
    { midi: 81, expected: 'wrong' },
  ] as const)('classifies MIDI $midi as $expected for an A4 target', ({ midi, expected }) => {
    expect(classifyAttempt(slot, detected({ midi }), window).pitchResult).toBe(expected);
  });

  it('honours a calibrated tolerance without accepting an adjacent semitone', () => {
    expect(classifyAttempt(slot, detected({ midi: 69.44 }), window, 0, 45).pitchResult).toBe('correct');
    expect(classifyAttempt(slot, detected({ midi: 68.56 }), window, 0, 45).pitchResult).toBe('correct');
    // The band stops short of the semitone boundary however wide the tolerance.
    expect(classifyAttempt(slot, detected({ midi: 69.47 }), window, 0, 45).pitchResult).toBe('out-of-tune');
    expect(classifyAttempt(slot, detected({ midi: 68.54 }), window, 0, 45).pitchResult).toBe('out-of-tune');
    expect(classifyAttempt(slot, detected({ midi: 70 }), window, 0, 45).pitchResult).toBe('wrong');
  });

  it('passes the selected tolerance through bulk slot assignment', () => {
    const slots = [{ id: 'calibrated', expectedMidi: 69, expectedTime: 1 }];
    const events = [{ id: 'played', onsetTime: 1, midi: 69.44, confidence: 1, inputLevel: 1, stable: true }];

    expect(assignEventsToSlots(slots, events, 60, 1)[0].pitchResult).toBe('out-of-tune');
    expect(assignEventsToSlots(slots, events, 60, 1, 0, 45)[0].pitchResult).toBe('correct');
  });

  it('marks silence and unreliable detections as non-scoring attempts', () => {
    expect(classifyAttempt(slot, undefined, window)).toMatchObject({
      pitchResult: 'missed',
      timingResult: 'missed',
      uncertainReason: 'silence',
    });
    expect(classifyAttempt(slot, detected({ stable: false, confidence: 0 }), window)).toMatchObject({
      pitchResult: 'uncertain',
      timingResult: 'unscored',
      uncertainReason: 'below-noise-floor',
    });
    expect(classifyAttempt(slot, detected({ midi: undefined, confidence: 0.4 }), window)).toMatchObject({
      pitchResult: 'uncertain',
      timingResult: 'unscored',
      uncertainReason: 'low-confidence',
    });
  });

  it('scores pitch and timing independently and excludes uncertain pitch', () => {
    const attempts = assignEventsToSlots(
      [
        { id: 'a', expectedMidi: 69, expectedTime: 1 },
        { id: 'b', expectedMidi: 71, expectedTime: 2 },
        { id: 'c', expectedMidi: 72, expectedTime: 3 },
      ],
      [
        { id: 'e1', onsetTime: 1.02, midi: 69.1, confidence: 0.96, inputLevel: 0.4, stable: true },
        { id: 'e2', onsetTime: 1.88, midi: 70, confidence: 0.96, inputLevel: 0.4, stable: true },
        { id: 'e3', onsetTime: 3.02, confidence: 0.4, inputLevel: 0.2, stable: false },
      ],
      60,
      1,
    );
    expect(attempts.map(({ pitchResult, timingResult }) => [pitchResult, timingResult])).toEqual([
      ['correct', 'on-time'],
      ['wrong', 'early'],
      ['uncertain', 'unscored'],
    ]);
    const summary = summarizeAttempts(attempts);
    expect(summary.pitchAccuracyPercent).toBe(50);
    expect(summary.timingAccuracyPercent).toBe(50);
    expect(summary.combinedPercent).toBe(50);
    expect(summary.uncertain).toBe(1);
  });

  it('does not assign a single note event twice', () => {
    const attempts = assignEventsToSlots(
      [
        { id: 'a', expectedMidi: 69, expectedTime: 1 },
        { id: 'b', expectedMidi: 69, expectedTime: 1.2 },
      ],
      [{ id: 'one', onsetTime: 1.08, midi: 69, confidence: 1, inputLevel: 1, stable: true }],
      120,
      1,
    );
    expect(attempts.filter((attempt) => attempt.timingResult !== 'missed')).toHaveLength(1);
  });

  it('returns attempts in slot order while assigning unsorted events once each', () => {
    const attempts = assignEventsToSlots(
      [
        { id: 'first', expectedMidi: 69, expectedTime: 1 },
        { id: 'second', expectedMidi: 71, expectedTime: 1.5 },
        { id: 'third', expectedMidi: 72, expectedTime: 2 },
      ],
      [
        { id: 'third-event', onsetTime: 2.05, midi: 72, confidence: 1, inputLevel: 1, stable: true },
        { id: 'first-event', onsetTime: 1.05, midi: 69, confidence: 1, inputLevel: 1, stable: true },
        { id: 'second-event', onsetTime: 1.55, midi: 71, confidence: 1, inputLevel: 1, stable: true },
      ],
      60,
      2,
      50,
    );

    expect(attempts.map((item) => item.id)).toEqual([
      'attempt-first-first-event',
      'attempt-second-second-event',
      'attempt-third-third-event',
    ]);
    expect(attempts.every((item) => item.timingResult === 'on-time')).toBe(true);
  });

  it('ignores events outside the assignment window and reports the slot as missed', () => {
    const [result] = assignEventsToSlots(
      [{ id: 'only', expectedMidi: 69, expectedTime: 1 }],
      [{ id: 'too-late', onsetTime: 1.251, midi: 69, confidence: 1, inputLevel: 1, stable: true }],
      60,
      1,
    );
    expect(result).toMatchObject({ pitchResult: 'missed', timingResult: 'missed' });
  });

  it('uses the earlier slot deterministically when an event is exactly equidistant', () => {
    const attempts = assignEventsToSlots(
      [
        { id: 'earlier', expectedMidi: 69, expectedTime: 1 },
        { id: 'later', expectedMidi: 69, expectedTime: 1.5 },
      ],
      [{ id: 'midpoint', onsetTime: 1.25, midi: 69, confidence: 1, inputLevel: 1, stable: true }],
      60,
      2,
    );
    expect(attempts.map((item) => item.timingResult)).toEqual(['late', 'missed']);
  });

  it('summarises pitch and timing independently without punishing uncertain input', () => {
    const summary = summarizeAttempts([
      attempt({ id: 'one', timingDeltaMs: 10 }),
      attempt({ id: 'uncertain', pitchResult: 'uncertain', timingResult: 'unscored', timingDeltaMs: 20 }),
      attempt({ id: 'two', timingDeltaMs: -10 }),
      attempt({ id: 'wrong', pitchResult: 'wrong', timingResult: 'late', timingDeltaMs: 120 }),
      attempt({ id: 'early', timingResult: 'early', timingDeltaMs: -100 }),
      attempt({ id: 'missed', pitchResult: 'missed', timingResult: 'missed', timingDeltaMs: undefined }),
    ]);

    expect(summary).toMatchObject({
      pitchAccuracyPercent: 75,
      timingAccuracyPercent: 40,
      correct: 3,
      wrong: 1,
      missed: 1,
      uncertain: 1,
      early: 1,
      late: 1,
      onTime: 2,
      averageTimingOffsetMs: 5,
      bestStreak: 2,
    });
    expect(summary.combinedPercent).toBeCloseTo(Math.sqrt(75 * 40), 8);
  });

  it('returns a neutral summary when no attempts can be scored', () => {
    expect(summarizeAttempts([])).toEqual({
      pitchAccuracyPercent: 0,
      timingAccuracyPercent: 0,
      combinedPercent: 0,
      correct: 0,
      wrong: 0,
      missed: 0,
      uncertain: 0,
      early: 0,
      late: 0,
      onTime: 0,
      averageTimingOffsetMs: undefined,
      bestStreak: 0,
      currentStreak: 0,
    });
  });

  it('only suggests increasing after two recent, reliable strong rounds', () => {
    expect(suggestTempo([])).toBe('learn');
    expect(suggestTempo([suggestionRound(95, 90)])).toBe('repeat');
    expect(suggestTempo([suggestionRound(95, 90), suggestionRound(90, 80)])).toBe('increase');
    expect(suggestTempo([
      suggestionRound(40, 40),
      suggestionRound(95, 90),
      suggestionRound(90, 80),
    ])).toBe('increase');
    expect(suggestTempo([suggestionRound(95, 90, 2), suggestionRound(95, 90)])).toBe('repeat');
  });

  it.each([
    { pitch: 80, timing: 70, expected: 'repeat' },
    { pitch: 79.99, timing: 100, expected: 'reduce' },
    { pitch: 65, timing: 0, expected: 'reduce' },
    { pitch: 64.99, timing: 100, expected: 'learn' },
  ] as const)('suggests $expected at $pitch% pitch and $timing% timing', ({ pitch, timing, expected }) => {
    expect(suggestTempo([suggestionRound(pitch, timing)])).toBe(expected);
  });
});
