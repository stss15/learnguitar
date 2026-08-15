import type {
  AccidentalPreference,
  GuitarStringNumber,
  SessionActivitySelection,
} from '../../domain';
import type { FretboardPosition } from '../../components';
import {
  fretToMidi,
  midiToOctave,
  normalizePitchClass,
  pitchClassName,
  STANDARD_TUNING,
} from '../../music';
import { buildExercise, type ExerciseSelection } from '../exercises/catalog';

export interface ActivityDiagram {
  positions: FretboardPosition[];
  startFret: number;
  endFret: number;
  /** One line naming what the shape is, shown under the neck. */
  caption: string;
  ariaLabel: string;
  showIntervals: boolean;
}

/** The `Fretboard` draws high E first, but strings are numbered from low E. */
const visualStringIndex = (stringNumber: GuitarStringNumber) => stringNumber - 1;

const SPIDER_START_FRET = 5;
const SPIDER_FRETS = [5, 6, 7, 8];

/**
 * The 1–2–3–4 warm-up has no stored exercise — it is one finger per fret across
 * every string — so its shape is generated rather than looked up.
 */
function spiderDiagram(accidentalPreference: AccidentalPreference): ActivityDiagram {
  const spelling: AccidentalPreference = accidentalPreference === 'contextual'
    ? 'sharps'
    : accidentalPreference;
  const positions: FretboardPosition[] = [];
  for (const stringNumber of [6, 5, 4, 3, 2, 1] as GuitarStringNumber[]) {
    for (const [fingerIndex, fret] of SPIDER_FRETS.entries()) {
      const midi = fretToMidi(STANDARD_TUNING, stringNumber, fret);
      const name = pitchClassName(normalizePitchClass(midi), spelling);
      positions.push({
        id: `spider-${stringNumber}-${fret}`,
        stringIndex: visualStringIndex(stringNumber),
        fret,
        note: name,
        interval: String(fingerIndex + 1),
        state: 'default',
        ariaLabel: `Finger ${fingerIndex + 1}: ${name}${midiToOctave(midi)}, string ${stringNumber}, fret ${fret}`,
      });
    }
  }
  return {
    positions,
    startFret: SPIDER_START_FRET - 1,
    endFret: SPIDER_FRETS[SPIDER_FRETS.length - 1] + 1,
    caption: 'One finger per fret · low E up to high E, then back down',
    ariaLabel: 'Fretboard showing the 1–2–3–4 spider warm-up, frets 5 to 8 on every string',
    showIntervals: true,
  };
}

function presetDiagram(
  selection: SessionActivitySelection,
  accidentalPreference: AccidentalPreference,
): ActivityDiagram | undefined {
  if (!selection.exercisePreset) return undefined;
  const exercise = buildExercise(
    selection.exercisePreset as ExerciseSelection,
    accidentalPreference,
  );
  if (!exercise.steps.length) return undefined;

  const frets = exercise.steps.map((step) => step.fret);
  const seen = new Set<string>();
  const positions: FretboardPosition[] = [];
  for (const step of exercise.steps) {
    // Ascending-descending patterns revisit positions; draw each shape once.
    const key = `${step.stringNumber}-${step.fret}`;
    if (seen.has(key)) continue;
    seen.add(key);
    positions.push({
      id: key,
      stringIndex: visualStringIndex(step.stringNumber),
      fret: step.fret,
      note: step.noteName,
      interval: step.degreeLabel,
      isRoot: step.isRoot,
      state: step.isRoot ? 'current' : 'default',
      ariaLabel: `${step.noteName}${step.octave}, string ${step.stringNumber}, fret ${step.fret}`,
    });
  }

  return {
    positions,
    startFret: Math.max(0, Math.min(...frets) - 1),
    endFret: Math.max(...frets) + 1,
    caption: `${exercise.title} · roots highlighted`,
    ariaLabel: `Fretboard showing ${exercise.title}`,
    showIntervals: true,
  };
}

/**
 * The shape to put on screen while an activity is set up and running. Returns
 * nothing for activities with no single fixed shape — songs, riffs, the tuner —
 * where a diagram would be an invention rather than a guide.
 */
export function sessionActivityDiagram(
  selection: SessionActivitySelection | undefined,
  accidentalPreference: AccidentalPreference = 'sharps',
): ActivityDiagram | undefined {
  if (!selection) return undefined;
  if (selection.kind === 'spider') return spiderDiagram(accidentalPreference);
  if (selection.kind === 'learn-scale' || selection.kind === 'practice-scale') {
    return presetDiagram(selection, accidentalPreference);
  }
  return undefined;
}
