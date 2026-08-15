export const DEFAULT_PITCH_TOLERANCE_CENTS = 30;
export const MIN_PITCH_TOLERANCE_CENTS = 20;
export const MAX_PITCH_TOLERANCE_CENTS = 45;
export const MIN_CALIBRATION_TARGETS = 4;
export const MIN_READINGS_PER_TARGET = 4;

/**
 * Fretting a string pushes it slightly sharp: the finger adds tension behind
 * the fret, and typical intonation error runs sharp up the neck. Sharp is
 * therefore the normal direction for an otherwise correct note, so the accept
 * band is wider above pitch than below it.
 */
export const FRETTING_SHARP_ALLOWANCE_CENTS = 10;

/**
 * The accept band always stops short of the semitone boundary, so widening
 * tolerance can never make a note ambiguous with its neighbour.
 */
export const SEMITONE_GUARD_CENTS = 46;

export interface PitchMatch {
  centsDelta: number;
  nearestMidi: number;
  kind: "within-tolerance" | "same-note-out-of-tune" | "different-note";
}

export interface PitchAcceptanceBand {
  /** Most the note may sit below pitch, in cents (negative). */
  flatLimitCents: number;
  /** Most the note may sit above pitch, in cents (positive). */
  sharpLimitCents: number;
}

export function pitchAcceptanceBand(
  toleranceCents = DEFAULT_PITCH_TOLERANCE_CENTS,
): PitchAcceptanceBand {
  const tolerance = normalizePitchToleranceCents(toleranceCents);
  return {
    flatLimitCents: -tolerance,
    sharpLimitCents: Math.min(
      SEMITONE_GUARD_CENTS,
      tolerance + FRETTING_SHARP_ALLOWANCE_CENTS,
    ),
  };
}

export interface PitchResponseReading {
  targetMidi: number;
  detectedMidi: number;
}

export interface PitchToleranceRecommendation {
  medianAbsoluteCents: number;
  variationCents: number;
  maximumAbsoluteCents: number;
  recommendedToleranceCents: number;
  targetCount: number;
  readingCount: number;
}

/**
 * Turns a near miss into the correction that actually fixes it. Sharp and flat
 * have different physical causes on a guitar, so they get different advice.
 */
export function describePitchMiss(centsDelta: number): string {
  const cents = Math.round(Math.abs(centsDelta));
  return centsDelta > 0
    ? `${cents}¢ sharp · ease off the fretting pressure, or check your tuning`
    : `${cents}¢ flat · fret just behind the wire, or check your tuning`;
}

/**
 * Match pitch in two stages: nearest-semitone identity first, then intonation.
 * A wider tolerance can never turn an adjacent semitone into the target note.
 */
export function classifyPitchAgainstTarget(
  detectedMidi: number,
  targetMidi: number,
  toleranceCents = DEFAULT_PITCH_TOLERANCE_CENTS,
): PitchMatch {
  const centsDelta = (detectedMidi - targetMidi) * 100;
  const nearestMidi = Math.round(detectedMidi);
  if (nearestMidi !== targetMidi) {
    return { centsDelta, nearestMidi, kind: "different-note" };
  }
  const { flatLimitCents, sharpLimitCents } =
    pitchAcceptanceBand(toleranceCents);
  const epsilon = 0.000001;
  return {
    centsDelta,
    nearestMidi,
    kind:
      centsDelta >= flatLimitCents - epsilon &&
      centsDelta <= sharpLimitCents + epsilon
        ? "within-tolerance"
        : "same-note-out-of-tune",
  };
}

export function normalizePitchToleranceCents(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_PITCH_TOLERANCE_CENTS;
  return Math.round(
    Math.min(
      MAX_PITCH_TOLERANCE_CENTS,
      Math.max(MIN_PITCH_TOLERANCE_CENTS, value),
    ),
  );
}

/**
 * Recommend a tolerance from representative fretted notes without applying a
 * tuning offset. Medians reject transient pitch-detector wobble; the upper
 * observed response plus variation provides headroom, capped below 50 cents.
 */
export function derivePitchToleranceRecommendation(
  readings: PitchResponseReading[],
): PitchToleranceRecommendation {
  const usable = readings.filter(
    ({ detectedMidi, targetMidi }) =>
      Number.isFinite(detectedMidi) &&
      Number.isInteger(targetMidi) &&
      Math.round(detectedMidi) === targetMidi,
  );
  const groups = new Map<number, number[]>();
  for (const reading of usable) {
    const values = groups.get(reading.targetMidi) ?? [];
    values.push((reading.detectedMidi - reading.targetMidi) * 100);
    groups.set(reading.targetMidi, values);
  }
  const completeGroups = [...groups.entries()].filter(
    ([, values]) => values.length >= MIN_READINGS_PER_TARGET,
  );
  if (completeGroups.length < MIN_CALIBRATION_TARGETS) {
    throw new Error(
      `Play ${MIN_CALIBRATION_TARGETS} fretted notes with at least ${MIN_READINGS_PER_TARGET} steady readings each.`,
    );
  }

  const centres = completeGroups.map(([, values]) => median(values));
  const perTargetVariation = completeGroups.map(([, values], index) =>
    percentile(
      values.map((value) => Math.abs(value - centres[index])),
      0.75,
    ),
  );
  const absoluteCentres = centres.map(Math.abs);
  const medianAbsoluteCents = median(absoluteCentres);
  const variationCents = Math.max(...perTargetVariation);
  const maximumAbsoluteCents = Math.max(...absoluteCentres);
  const observedUpperCents = percentile(absoluteCentres, 0.8);
  const rawRecommendation =
    observedUpperCents + Math.max(5, variationCents * 2);
  const recommendedToleranceCents = normalizePitchToleranceCents(
    Math.max(
      DEFAULT_PITCH_TOLERANCE_CENTS,
      Math.ceil(rawRecommendation / 5) * 5,
    ),
  );

  return {
    medianAbsoluteCents,
    variationCents,
    maximumAbsoluteCents,
    recommendedToleranceCents,
    targetCount: completeGroups.length,
    readingCount: completeGroups.reduce(
      (total, [, values]) => total + values.length,
      0,
    ),
  };
}

function median(values: number[]): number {
  return percentile(values, 0.5);
}

function percentile(values: number[], quantile: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  const position = (sorted.length - 1) * quantile;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  const fraction = position - lower;
  return sorted[lower] + (sorted[upper] - sorted[lower]) * fraction;
}
