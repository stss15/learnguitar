import type {
  CagedDefinition,
  GuitarTuning,
  InstrumentProfile,
  ScaleDefinition,
  ScalePatternDefinition,
  TriadDefinition,
} from "../domain";

export const STANDARD_TUNING: GuitarTuning = {
  id: "standard-guitar",
  name: "Standard E A D G B E",
  strings: [
    { stringNumber: 6, openMidi: 40 },
    { stringNumber: 5, openMidi: 45 },
    { stringNumber: 4, openMidi: 50 },
    { stringNumber: 3, openMidi: 55 },
    { stringNumber: 2, openMidi: 59 },
    { stringNumber: 1, openMidi: 64 },
  ],
};

export const DEFAULT_INSTRUMENT_PROFILE: InstrumentProfile = {
  id: "instrument-electric-standard",
  name: "Electric guitar",
  kind: "electric-guitar",
  tuningId: STANDARD_TUNING.id,
  fretCount: 24,
  handedness: "right",
  isActive: true,
};

export const MINOR_PENTATONIC: ScaleDefinition = {
  id: "scale-minor-pentatonic",
  name: "Minor pentatonic",
  intervalSemitones: [0, 3, 5, 7, 10],
  degreeLabels: ["1", "b3", "4", "5", "b7"],
  family: "pentatonic",
};

export const MAJOR_PENTATONIC: ScaleDefinition = {
  id: "scale-major-pentatonic",
  name: "Major pentatonic",
  intervalSemitones: [0, 2, 4, 7, 9],
  degreeLabels: ["1", "2", "3", "5", "6"],
  family: "pentatonic",
};

export const MAJOR_SCALE: ScaleDefinition = {
  id: "scale-major",
  name: "Major scale",
  intervalSemitones: [0, 2, 4, 5, 7, 9, 11],
  degreeLabels: ["1", "2", "3", "4", "5", "6", "7"],
  family: "heptatonic",
};

export const NATURAL_MINOR_SCALE: ScaleDefinition = {
  id: "scale-natural-minor",
  name: "Natural minor scale",
  intervalSemitones: [0, 2, 3, 5, 7, 8, 10],
  degreeLabels: ["1", "2", "b3", "4", "5", "b6", "b7"],
  family: "heptatonic",
};

export const SCALE_DEFINITIONS: ScaleDefinition[] = [
  MINOR_PENTATONIC,
  MAJOR_PENTATONIC,
  MAJOR_SCALE,
  NATURAL_MINOR_SCALE,
];

const positionConvention = "Five connected minor-pentatonic positions; Position 1 has its root on string 6.";

export const MINOR_PENTATONIC_PATTERNS: ScalePatternDefinition[] = [
  {
    id: "minor-pentatonic-position-1",
    name: "Position 1 · root on low E",
    scaleId: MINOR_PENTATONIC.id,
    referenceKeyPitchClass: 9,
    referenceRootFret: 5,
    fretsByString: { 6: [5, 8], 5: [5, 7], 4: [5, 7], 3: [5, 7], 2: [5, 8], 1: [5, 8] },
    positionConvention,
  },
  {
    id: "minor-pentatonic-position-2",
    name: "Position 2",
    scaleId: MINOR_PENTATONIC.id,
    referenceKeyPitchClass: 9,
    referenceRootFret: 5,
    fretsByString: { 6: [8, 10], 5: [7, 10], 4: [7, 10], 3: [7, 9], 2: [8, 10], 1: [8, 10] },
    positionConvention,
  },
  {
    id: "minor-pentatonic-position-3",
    name: "Position 3",
    scaleId: MINOR_PENTATONIC.id,
    referenceKeyPitchClass: 9,
    referenceRootFret: 5,
    fretsByString: { 6: [10, 12], 5: [10, 12], 4: [10, 12], 3: [9, 12], 2: [10, 13], 1: [10, 12] },
    positionConvention,
  },
  {
    id: "minor-pentatonic-position-4",
    name: "Position 4",
    scaleId: MINOR_PENTATONIC.id,
    referenceKeyPitchClass: 9,
    referenceRootFret: 5,
    fretsByString: { 6: [12, 15], 5: [12, 15], 4: [12, 14], 3: [12, 14], 2: [13, 15], 1: [12, 15] },
    positionConvention,
  },
  {
    id: "minor-pentatonic-position-5",
    name: "Position 5",
    scaleId: MINOR_PENTATONIC.id,
    referenceKeyPitchClass: 9,
    referenceRootFret: 5,
    fretsByString: { 6: [15, 17], 5: [15, 17], 4: [14, 17], 3: [14, 17], 2: [15, 17], 1: [15, 17] },
    positionConvention,
  },
];

export const MAJOR_TRIAD: TriadDefinition = {
  id: "triad-major",
  name: "Major triad",
  quality: "major",
  intervalSemitones: [0, 4, 7],
  degreeLabels: ["1", "3", "5"],
};

export const MINOR_TRIAD: TriadDefinition = {
  id: "triad-minor",
  name: "Minor triad",
  quality: "minor",
  intervalSemitones: [0, 3, 7],
  degreeLabels: ["1", "b3", "5"],
};

export const TRIAD_DEFINITIONS: TriadDefinition[] = [MAJOR_TRIAD, MINOR_TRIAD];

export const CAGED_DEFINITIONS: CagedDefinition[] = [
  { id: "caged-c-form", name: "C-form chord tones", form: "C", baseRootPitchClass: 0, openFrets: [null, 3, 2, 0, 1, 0] },
  { id: "caged-a-form", name: "A-form chord tones", form: "A", baseRootPitchClass: 9, openFrets: [null, 0, 2, 2, 2, 0] },
  { id: "caged-g-form", name: "G-form chord tones", form: "G", baseRootPitchClass: 7, openFrets: [3, 2, 0, 0, 0, 3] },
  { id: "caged-e-form", name: "E-form chord tones", form: "E", baseRootPitchClass: 4, openFrets: [0, 2, 2, 1, 0, 0] },
  { id: "caged-d-form", name: "D-form chord tones", form: "D", baseRootPitchClass: 2, openFrets: [null, null, 0, 2, 3, 2] },
];
