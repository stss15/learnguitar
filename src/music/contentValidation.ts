import type { ExerciseStep, GuitarStringNumber, LibraryItem, TriadInversion } from "../domain";
import {
  CAGED_DEFINITIONS,
  MAJOR_SCALE,
  MINOR_PENTATONIC,
  MINOR_PENTATONIC_PATTERNS,
  NATURAL_MINOR_SCALE,
  SCALE_DEFINITIONS,
  STANDARD_TUNING,
  TRIAD_DEFINITIONS,
  librarySeedItems,
} from "../data";
import { generateCagedExercise } from "./caged";
import { fretToMidi } from "./fretboard";
import { normalizePitchClass } from "./notes";
import { assertValidScaleDefinition, generatePatternAscendingSteps, generateScaleBoxAscendingSteps } from "./scales";
import { ADJACENT_TRIAD_STRING_SETS, generateTriadVoicings } from "./triads";

export interface ContentValidationIssue {
  scope: "scale" | "pattern" | "triad" | "caged" | "library";
  id: string;
  message: string;
}

export interface ContentValidationReport {
  valid: boolean;
  checks: number;
  issues: ContentValidationIssue[];
}

const GOLDEN_A_MINOR_P1: Array<[GuitarStringNumber, number, number]> = [
  [6, 5, 45],
  [6, 8, 48],
  [5, 5, 50],
  [5, 7, 52],
  [4, 5, 55],
  [4, 7, 57],
  [3, 5, 60],
  [3, 7, 62],
  [2, 5, 64],
  [2, 8, 67],
  [1, 5, 69],
  [1, 8, 72],
];

function pushIssue(
  issues: ContentValidationIssue[],
  scope: ContentValidationIssue["scope"],
  id: string,
  message: string,
): void {
  issues.push({ scope, id, message });
}

function validateSteps(
  issues: ContentValidationIssue[],
  scope: ContentValidationIssue["scope"],
  id: string,
  steps: readonly ExerciseStep[],
  keyPitchClass: number,
  allowedIntervals: readonly number[],
): number {
  let checks = 0;
  const allowed = new Set(allowedIntervals);
  for (const step of steps) {
    checks += 3;
    if (step.midi !== fretToMidi(STANDARD_TUNING, step.stringNumber, step.fret)) {
      pushIssue(issues, scope, id, `String ${step.stringNumber} fret ${step.fret} has incorrect MIDI ${step.midi}.`);
    }
    const actualInterval = normalizePitchClass(step.midi - keyPitchClass);
    if (step.intervalSemitones !== actualInterval || !allowed.has(actualInterval)) {
      pushIssue(issues, scope, id, `Step ${step.index} has invalid interval ${step.intervalSemitones}.`);
    }
    if (step.pitchClass !== normalizePitchClass(step.midi)) {
      pushIssue(issues, scope, id, `Step ${step.index} has an incorrect pitch class.`);
    }
  }
  return checks;
}

function validateScaleAndPatternContent(issues: ContentValidationIssue[]): number {
  let checks = 0;
  for (const definition of SCALE_DEFINITIONS) {
    checks += 1;
    try {
      assertValidScaleDefinition(definition);
    } catch (error) {
      pushIssue(issues, "scale", definition.id, error instanceof Error ? error.message : "Invalid scale definition.");
    }
  }

  for (let key = 0; key < 12; key += 1) {
    for (const pattern of MINOR_PENTATONIC_PATTERNS) {
      const steps = generatePatternAscendingSteps({
        definition: MINOR_PENTATONIC,
        pattern,
        keyPitchClass: key,
        tuning: STANDARD_TUNING,
      });
      checks += validateSteps(issues, "pattern", `${pattern.id}-key-${key}`, steps, key, MINOR_PENTATONIC.intervalSemitones);
      checks += 2;
      if (steps.length !== 12) pushIssue(issues, "pattern", pattern.id, `Expected 12 notes; found ${steps.length}.`);
      if (steps.some((step, index) => index > 0 && step.midi <= steps[index - 1].midi)) {
        pushIssue(issues, "pattern", `${pattern.id}-key-${key}`, "Ascending sequence is not strictly increasing in pitch.");
      }
      const represented = new Set(steps.map(({ intervalSemitones }) => intervalSemitones));
      if (MINOR_PENTATONIC.intervalSemitones.some((interval) => !represented.has(interval))) {
        pushIssue(issues, "pattern", `${pattern.id}-key-${key}`, "Not every scale degree is represented.");
      }
      if (steps.some(({ fret }) => fret < 0 || fret > 24)) {
        pushIssue(issues, "pattern", `${pattern.id}-key-${key}`, "Transposition falls outside the 24-fret profile.");
      }
    }

    for (const definition of [MAJOR_SCALE, NATURAL_MINOR_SCALE]) {
      const steps = generateScaleBoxAscendingSteps({ definition, keyPitchClass: key, tuning: STANDARD_TUNING });
      checks += validateSteps(issues, "scale", `${definition.id}-key-${key}`, steps, key, definition.intervalSemitones);
      checks += 1;
      const represented = new Set(steps.map(({ intervalSemitones }) => intervalSemitones));
      if (definition.intervalSemitones.some((interval) => !represented.has(interval))) {
        pushIssue(issues, "scale", `${definition.id}-key-${key}`, "Root-position box omits a scale degree.");
      }
    }
  }

  const p1 = generatePatternAscendingSteps({
    definition: MINOR_PENTATONIC,
    pattern: MINOR_PENTATONIC_PATTERNS[0],
    keyPitchClass: 9,
    tuning: STANDARD_TUNING,
  });
  GOLDEN_A_MINOR_P1.forEach(([stringNumber, fret, midi], index) => {
    checks += 1;
    const actual = p1[index];
    if (!actual || actual.stringNumber !== stringNumber || actual.fret !== fret || actual.midi !== midi) {
      pushIssue(issues, "pattern", MINOR_PENTATONIC_PATTERNS[0].id, `Golden step ${index + 1} is incorrect.`);
    }
  });
  return checks;
}

function validateTriadContent(issues: ContentValidationIssue[]): number {
  let checks = 0;
  const inversions: TriadInversion[] = ["root", "first", "second"];
  for (const definition of TRIAD_DEFINITIONS) {
    for (let key = 0; key < 12; key += 1) {
      for (const inversion of inversions) {
        const requiredBass = definition.intervalSemitones[inversion === "root" ? 0 : inversion === "first" ? 1 : 2];
        for (const stringSet of ADJACENT_TRIAD_STRING_SETS) {
          const voicings = generateTriadVoicings(definition, key, inversion, STANDARD_TUNING, {
            fretRange: [0, 15],
            stringSets: [stringSet],
          });
          checks += 1;
          if (voicings.length === 0) {
            pushIssue(issues, "triad", `${definition.id}-${key}-${inversion}-${stringSet.join("")}`, "No playable voicing was generated.");
            continue;
          }
          for (const voicing of voicings) {
            checks += 4;
            const intervals = voicing.positions.map(({ note }) => normalizePitchClass(note.midi - key));
            if (new Set(intervals).size !== 3 || definition.intervalSemitones.some((value) => !intervals.includes(value))) {
              pushIssue(issues, "triad", voicing.id, "Voicing does not contain exactly root, third and fifth.");
            }
            if (intervals[0] !== requiredBass) pushIssue(issues, "triad", voicing.id, "Bass note does not match the inversion.");
            const midis = voicing.positions.map(({ note }) => note.midi);
            if (!(midis[0] < midis[1] && midis[1] < midis[2])) pushIssue(issues, "triad", voicing.id, "Voicing pitches are not ascending.");
            const frets = voicing.positions.map(({ fret }) => fret);
            if (Math.max(...frets) - Math.min(...frets) > 5) pushIssue(issues, "triad", voicing.id, "Voicing exceeds the five-fret span.");
          }
        }
      }
    }
  }
  return checks;
}

function validateCagedContent(issues: ContentValidationIssue[]): number {
  let checks = 0;
  for (const definition of CAGED_DEFINITIONS) {
    for (let key = 0; key < 12; key += 1) {
      const exercise = generateCagedExercise(definition, key, STANDARD_TUNING);
      checks += validateSteps(issues, "caged", `${definition.id}-key-${key}`, exercise.steps, key, [0, 4, 7]);
      checks += 2;
      if (!exercise.steps.some(({ isRoot }) => isRoot)) {
        pushIssue(issues, "caged", `${definition.id}-key-${key}`, "Chord-tone map has no root.");
      }
      if (exercise.steps.some((step, index) => index > 0 && step.midi <= exercise.steps[index - 1].midi)) {
        pushIssue(issues, "caged", `${definition.id}-key-${key}`, "Chord-tone map is not ordered low to high.");
      }
    }
  }
  const expectedCShifts: Record<string, number> = {
    "caged-c-form": 0,
    "caged-a-form": 3,
    "caged-g-form": 5,
    "caged-e-form": 8,
    "caged-d-form": 10,
  };
  for (const definition of CAGED_DEFINITIONS) {
    checks += 1;
    const firstFret = generateCagedExercise(definition, 0, STANDARD_TUNING).steps[0]?.fret;
    const sourceFirstFret = definition.openFrets.find((fret): fret is number => fret !== null);
    if (sourceFirstFret === undefined || firstFret !== sourceFirstFret + expectedCShifts[definition.id]) {
      pushIssue(issues, "caged", definition.id, "Known C-key transposition is incorrect.");
    }
  }
  return checks;
}

function validateLibraryItem(item: LibraryItem, issues: ContentValidationIssue[]): number {
  const checks = 7;
  if (!item.id || !item.title || !item.artist) pushIssue(issues, "library", item.id || "missing-id", "Identity fields are required.");
  if (!item.summary || item.summary.length < 20) pushIssue(issues, "library", item.id, "Original skills summary is missing.");
  if (!item.tutorial.creator) pushIssue(issues, "library", item.id, "Tutorial creator is missing.");
  if (!/^[\w-]{11}$/.test(item.tutorial.videoId)) pushIssue(issues, "library", item.id, "YouTube video ID is invalid.");
  if (item.tutorial.url !== `https://www.youtube.com/watch?v=${item.tutorial.videoId}`) pushIssue(issues, "library", item.id, "Tutorial URL and video ID disagree.");
  if (item.tutorial.verifiedAt !== "2026-08-03" || item.tutorial.verificationMethod !== "youtube-oembed") {
    pushIssue(issues, "library", item.id, "Tutorial verification metadata is missing or stale.");
  }
  if (item.sections.length === 0) pushIssue(issues, "library", item.id, "At least one editable practice section is required.");
  return checks;
}

export function validateBuiltInContent(): ContentValidationReport {
  const issues: ContentValidationIssue[] = [];
  let checks = validateScaleAndPatternContent(issues) + validateTriadContent(issues) + validateCagedContent(issues);
  checks += 2;
  if (librarySeedItems.length !== 66) pushIssue(issues, "library", "seed-count", `Expected 66 items; found ${librarySeedItems.length}.`);
  if (new Set(librarySeedItems.map(({ id }) => id)).size !== librarySeedItems.length) pushIssue(issues, "library", "seed-ids", "Library IDs are not unique.");
  if (new Set(librarySeedItems.map(({ tutorial }) => tutorial.videoId)).size !== librarySeedItems.length) pushIssue(issues, "library", "video-ids", "Tutorial video IDs are not unique.");
  for (const item of librarySeedItems) checks += validateLibraryItem(item, issues);
  return { valid: issues.length === 0, checks, issues };
}

export function assertBuiltInContentValid(): void {
  const report = validateBuiltInContent();
  if (!report.valid) {
    throw new Error(report.issues.map((issue) => `[${issue.scope}:${issue.id}] ${issue.message}`).join("\n"));
  }
}
