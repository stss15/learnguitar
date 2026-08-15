import type { NoteAttempt, PracticeRound } from '../domain';
import {
  classifyPitchAgainstTarget,
  DEFAULT_PITCH_TOLERANCE_CENTS,
} from './pitchTolerance';

export interface ExpectedNoteSlot {
  id: string;
  expectedMidi: number;
  expectedTime: number;
}

export interface DetectedNoteEvent {
  id: string;
  onsetTime: number;
  midi?: number;
  frequencyHz?: number;
  confidence: number;
  inputLevel: number;
  stable: boolean;
}

export interface TimingWindow {
  onTimeMs: number;
  assignmentMs: number;
}

export interface RoundSummary {
  pitchAccuracyPercent: number;
  timingAccuracyPercent: number;
  combinedPercent: number;
  correct: number;
  wrong: number;
  missed: number;
  uncertain: number;
  early: number;
  late: number;
  onTime: number;
  averageTimingOffsetMs?: number;
  bestStreak: number;
  currentStreak: number;
}

export function timingWindowFor(bpm: number, notesPerBeat: number): TimingWindow {
  const spacingMs = 60_000 / bpm / notesPerBeat;
  return {
    onTimeMs: Math.max(50, Math.min(100, spacingMs * 0.15)),
    assignmentMs: Math.min(250, spacingMs / 2),
  };
}

export function canScoreMicrophone(bpm: number, notesPerBeat: number): boolean {
  return 60_000 / bpm / notesPerBeat >= 250;
}

export function classifyAttempt(
  slot: ExpectedNoteSlot,
  event: DetectedNoteEvent | undefined,
  window: TimingWindow,
  latencyCorrectionMs = 0,
  pitchToleranceCents = DEFAULT_PITCH_TOLERANCE_CENTS,
): NoteAttempt {
  if (!event) {
    return {
      id: `attempt-${slot.id}`,
      expectedMidi: slot.expectedMidi,
      pitchResult: 'missed',
      timingResult: 'missed',
      confidence: 0,
      inputLevel: 0,
      occurredAtAudioTime: slot.expectedTime,
      uncertainReason: 'silence',
    };
  }

  const deltaMs = (event.onsetTime - slot.expectedTime) * 1000 - latencyCorrectionMs;
  if (!event.stable || event.midi === undefined) {
    return {
      id: `attempt-${slot.id}-${event.id}`,
      expectedMidi: slot.expectedMidi,
      pitchResult: 'uncertain',
      timingResult: 'unscored',
      timingDeltaMs: deltaMs,
      confidence: event.confidence,
      inputLevel: event.inputLevel,
      occurredAtAudioTime: event.onsetTime,
      uncertainReason: event.confidence <= 0 ? 'below-noise-floor' : 'low-confidence',
    };
  }

  const pitchMatch = classifyPitchAgainstTarget(
    event.midi,
    slot.expectedMidi,
    pitchToleranceCents,
  );
  const timingResult = Math.abs(deltaMs) <= window.onTimeMs + 0.000001 ? 'on-time' : deltaMs < 0 ? 'early' : 'late';
  return {
    id: `attempt-${slot.id}-${event.id}`,
    expectedMidi: slot.expectedMidi,
    detectedMidi: event.midi,
    detectedFrequencyHz: event.frequencyHz,
    pitchResult: pitchMatch.kind === 'within-tolerance'
      ? 'correct'
      : pitchMatch.kind === 'same-note-out-of-tune'
        ? 'out-of-tune'
        : 'wrong',
    timingResult,
    timingDeltaMs: deltaMs,
    confidence: event.confidence,
    inputLevel: event.inputLevel,
    occurredAtAudioTime: event.onsetTime,
  };
}

export function assignEventsToSlots(
  slots: ExpectedNoteSlot[],
  events: DetectedNoteEvent[],
  bpm: number,
  notesPerBeat: number,
  latencyCorrectionMs = 0,
  pitchToleranceCents = DEFAULT_PITCH_TOLERANCE_CENTS,
): NoteAttempt[] {
  const window = timingWindowFor(bpm, notesPerBeat);
  const assigned = new Map<string, DetectedNoteEvent>();
  const usedEvents = new Set<string>();
  const pairs = slots.flatMap((slot) => events.map((event) => ({
    slot,
    event,
    distance: Math.abs((event.onsetTime - slot.expectedTime) * 1000 - latencyCorrectionMs),
  }))).filter(({ distance }) => distance <= window.assignmentMs)
    .sort((a, b) => a.distance - b.distance || a.slot.expectedTime - b.slot.expectedTime);
  for (const pair of pairs) {
    if (assigned.has(pair.slot.id) || usedEvents.has(pair.event.id)) continue;
    assigned.set(pair.slot.id, pair.event);
    usedEvents.add(pair.event.id);
  }
  return slots.map((slot) => classifyAttempt(
    slot,
    assigned.get(slot.id),
    window,
    latencyCorrectionMs,
    pitchToleranceCents,
  ));
}

export function summarizeAttempts(attempts: NoteAttempt[]): RoundSummary {
  const pitchScored = attempts.filter((attempt) => !['uncertain', 'missed'].includes(attempt.pitchResult));
  const timingScored = attempts.filter((attempt) => attempt.timingResult !== 'unscored');
  const correct = attempts.filter((attempt) => attempt.pitchResult === 'correct').length;
  const wrong = attempts.filter((attempt) => attempt.pitchResult === 'wrong' || attempt.pitchResult === 'out-of-tune').length;
  const missed = attempts.filter((attempt) => attempt.timingResult === 'missed').length;
  const uncertain = attempts.filter((attempt) => attempt.pitchResult === 'uncertain').length;
  const onTime = attempts.filter((attempt) => attempt.timingResult === 'on-time').length;
  const early = attempts.filter((attempt) => attempt.timingResult === 'early').length;
  const late = attempts.filter((attempt) => attempt.timingResult === 'late').length;
  const pitchAccuracyPercent = pitchScored.length ? correct / pitchScored.length * 100 : 0;
  const timingAccuracyPercent = timingScored.length ? onTime / timingScored.length * 100 : 0;
  const offsets = attempts.flatMap((attempt) => attempt.timingDeltaMs === undefined || attempt.timingResult === 'missed' || attempt.timingResult === 'unscored' ? [] : [attempt.timingDeltaMs]);
  let currentStreak = 0;
  let bestStreak = 0;
  attempts.forEach((attempt) => {
    if (attempt.pitchResult === 'correct' && attempt.timingResult === 'on-time') {
      currentStreak += 1;
      bestStreak = Math.max(bestStreak, currentStreak);
    } else if (attempt.pitchResult !== 'uncertain') {
      currentStreak = 0;
    }
  });

  return {
    pitchAccuracyPercent,
    timingAccuracyPercent,
    combinedPercent: Math.sqrt(pitchAccuracyPercent * timingAccuracyPercent),
    correct,
    wrong,
    missed,
    uncertain,
    early,
    late,
    onTime,
    averageTimingOffsetMs: offsets.length ? offsets.reduce((sum, value) => sum + value, 0) / offsets.length : undefined,
    bestStreak,
    currentStreak,
  };
}

export type TempoSuggestion = 'increase' | 'repeat' | 'reduce' | 'learn';

export function suggestTempo(rounds: Pick<PracticeRound, 'pitchAccuracyPercent' | 'timingAccuracyPercent' | 'attempts'>[]): TempoSuggestion {
  if (!rounds.length) return 'learn';
  const recent = rounds.slice(-2);
  const uncertainRatio = (round: typeof recent[number]) => round.attempts.length
    ? round.attempts.filter((attempt) => attempt.pitchResult === 'uncertain').length / round.attempts.length
    : 1;
  if (recent.length === 2 && recent.every((round) => round.pitchAccuracyPercent >= 90 && round.timingAccuracyPercent >= 80 && uncertainRatio(round) <= 0.1)) return 'increase';
  const last = recent.at(-1)!;
  if (last.pitchAccuracyPercent >= 80 && last.timingAccuracyPercent >= 70) return 'repeat';
  if (last.pitchAccuracyPercent >= 65) return 'reduce';
  return 'learn';
}
