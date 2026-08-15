# Fretline architecture

Fretline is a static React application with no backend. Its design keeps music theory, real-time audio, scoring, session state, and local persistence separate so each can be tested without rendering the whole interface or using a physical guitar.

## Architectural rules

- Domain objects contain no React, Web Audio, or IndexedDB implementation details.
- Exercise content is data plus deterministic generators, never fret positions embedded in UI components.
- Audio frames are observations; only the note-event state machine creates assessable note events.
- Pitch and timing are measured and stored independently.
- `AudioContext.currentTime` is the musical clock. UI timers never schedule audible beats.
- Uncertain input is recorded as uncertain or left unscored, not converted into a wrong answer.
- Raw microphone PCM is transient. Only derived calibration, note-attempt, score, and session data is persisted.
- User-owned state is local and versioned. Export and refresh recovery are architectural requirements.

## Module map

| Area | Location | Responsibility |
|---|---|---|
| Domain | `src/domain/` | Serializable types for instruments, tuning, exercises, routines, attempts, sessions, library, journal, and settings |
| Music theory | `src/music/` | Notes/frequency, tuning/fretboard generation, scales, triads, inversions, CAGED chord tones, and exercise-step ordering |
| Seed data | `src/data/` | Checked theory definitions and editable tutorial-library seeds |
| Audio | `src/audio/` | Microphone capture, AudioWorklet/Worker pipeline, pitch and onset analysis, note events, calibration, metronome, reference tones, and synthetic input |
| Scoring | `src/scoring/` | Expected-note slots, event assignment, pitch/timing classification, summaries, and advisory tempo suggestions |
| Sessions | `src/session/` | Percentage validation and exact whole-minute routine allocation |
| Persistence | `src/persistence/` | Dexie schemas/migrations, seeding, guided-session and Practice-round checkpoints, settings, deletion tombstones, JSON backup/import, and reset operations |
| Shared UI | `src/components/` | Accessible fretboard, tab strip, routine bar, timer, practice rail, status, branding, and input level primitives |
| Features | `src/features/` | Today, focused sessions, tuner/rhythm, Learn, Practice, ear training, library, journal, and settings workflows |
| App shell | `src/app/` | Local hash routing, route-level loading, application context, session lifecycle, global navigation, theme, recovery messages, and error surface |

Dependencies point inward: feature pages may use domain, music, audio, scoring, session, persistence, and shared UI modules; those lower-level modules do not import feature pages. Audio and scoring communicate through small data objects rather than React state.

## Routing and static delivery

`src/app/router.tsx` is a deliberately small hash router; Fretline does not depend on React Router. `HashRouter` treats `#/path` as the route, listens for `hashchange`, and exposes accessible native anchors through `Link` and `NavLink`. Hash routing means every application URL can be served by an ordinary static host without server rewrite rules.

`App.tsx` keeps the shell, provider and router in the entry chunk, then loads each feature page with `React.lazy` and `Suspense`. The shell remains visible while a route chunk loads and exposes an `aria-busy` status; focused-session loading uses a standalone `<main>`. This boundary reduced the production entry chunk while preserving direct hash navigation and the no-backend deployment model.

## Domain and instrument model

`src/domain/models.ts` is the interchange contract. Dates are ISO strings and every stored object is JSON-serializable.

An `InstrumentProfile` selects an `InstrumentKind`, tuning, fret count, and handedness. `GuitarTuning` stores six open-string MIDI values. Every fret note is derived as `openMidi + fret`; frequency is derived from MIDI and the configured A4 reference. The active MVP profile is electric guitar in standard tuning.

The `InstrumentKind` union already includes `acoustic-guitar`. Adding acoustic later does not require changing exercises, fretboard generation, scoring, sessions, or journal records. It requires a new profile/default selection, acoustic-appropriate content and setup guidance, and likely separate input calibrations. Acoustic mode should not be exposed until those paths are functional.

## Exercise schema and generation

Definitions describe musical relationships; generated exercises describe a playable ordered sequence.

- `ScaleDefinition` stores semitone intervals and degree labels.
- `ScalePatternDefinition` stores checked fret coordinates in a reference key plus the convention used to name the position.
- `TriadDefinition` stores major/minor intervals; `TriadVoicing` contains a generated inversion on an adjacent three-string set.
- `CagedDefinition` stores canonical open-form frets, with `null` for muted strings.
- `Exercise` identifies kind, definition, key, optional pattern, direction, source, and ordered `ExerciseStep[]`.
- Each `ExerciseStep` materializes string, fret, MIDI, pitch class, octave, frequency, interval, degree label, and root status.

Generators transpose definitions against the selected tuning, validate degree membership, and then apply ascending, descending, or ascending–descending order. The up/down transform does not duplicate the apex. Learn, Practice, fretboard, tab, reference playback, and scoring all consume the same generated steps.

Custom scale creation produces the same `Exercise` shape and saves it to IndexedDB; UI components do not special-case its notes. To add another exercise family:

1. Add a serializable definition and deterministic generator.
2. Return ordinary `ExerciseStep` objects with expected MIDI values.
3. Add catalog and selection UI metadata.
4. Add golden examples and all-key semantic validation.
5. Reuse Learn and Practice unless the activity needs a genuinely different event model.

Interval recognition can later use the existing ear-training boundary and `interval-preparation` kind without changing the pitch pipeline.

## Audio pipeline

Audio starts only from a user gesture. No microphone monitor is connected to the speakers.

```mermaid
flowchart LR
    UI["User starts audio"] --> Engine["AudioEngine"]
    Engine --> Media["getUserMedia source"]
    Media --> Filters["55 Hz high-pass<br/>3.5 kHz low-pass"]
    Filters --> Worklet["AudioWorklet PCM capture"]
    Worklet -->|"Float32 batch + sample-clock frame"| Worker["Analysis worker"]
    Worker --> Level["RMS / peak"]
    Worker --> Pitch["MPM pitch + smoothing"]
    Worker --> Envelope["Onset / release"]
    Pitch --> Tracker["Note-event state machine"]
    Envelope --> Tracker
    Tracker --> Events["Confirmed, uncertain, release events"]
    Events --> Feature["Tuner / Learn / Practice / Ear training"]
```

### Capture boundary

`MicrophonePcmSource` requests mono capture and asks the browser to disable echo cancellation, noise suppression, and automatic gain control. These are preferences, not guarantees. It uses the actual `AudioContext` sample rate and reports device settings back to the UI.

The capture `AudioWorkletProcessor` does only real-time-safe work: mix to mono, batch samples, attach `currentFrame` and `sampleRate`, and transfer the buffer. It performs no pitch detection and allocates a replacement buffer only after a completed batch. The main thread forwards transferable buffers to a dedicated module Worker.

The engine exposes `idle`, `requesting-permission`, `running`, `paused`, and `faulted` states. It maps permission, device, constraint, mute, disconnect, and processing errors to recoverable faults. A hidden tab pauses the engine; resume resets analysis so stale buffered sound is not scored.

### Pitch observations

Pitch detection is behind a `PitchDetector` interface. The current adapter uses Pitchy's McLeod Pitch Method. At common 44.1/48 kHz rates it uses a 4096-sample frame; higher rates choose a larger power-of-two frame so low E still contains enough periods. Analysis uses overlapping hops.

Frames below the calibrated level gate are ignored. Accepted estimates are converted to fractional MIDI, filtered with a rolling median, lightly smoothed, and marked stable only after enough high-clarity observations agree within a cents spread. Raw and smoothed values remain available to the development debug panel. Octaves are not silently corrected.

Pitch confirmation arrives later than the attack for low notes. Consequently, pitch uses the stable observation while timing always uses the earlier sample-clock onset timestamp.

### Note-event state machine

The envelope detector updates more frequently than pitch analysis and observes energy over a rolling window. The tracker has three conceptual states:

```text
idle --onset--> candidate --stable pitch--> active --release--> idle
                     |                         |
                     +--deadline--> uncertain  +--reattack--> new candidate
```

An onset opens one candidate. It has a short deadline to acquire stable, sufficiently confident pitch. Failure produces one uncertain event. An active note ignores subsequent pitch frames, so a sustained note is counted once. A real release or renewed attack closes the active note and permits another event, including the same pitch played twice.

## Reference sound, ear-training isolation, and calibration

`ReferenceTonePlayer` schedules a short additive tone from exact MIDI frequency. It is intentionally a clear guide sound, not a sampled guitar or a claim about tone quality. Demonstrations schedule whole note sequences against the audio clock and animate the visual position separately.

Ear training must stop its reference tone and leave a settling interval before arming microphone assessment. Headphones prevent the reference or click from becoming the user's detected answer.

Input calibration derives a quiet-room noise floor, a gate, a representative playing level, signal-to-noise, and clipping/quiet/noisy guidance. Calibration records are keyed by input device and sample rate because a value should not be assumed valid for another interface or room.

Latency helpers schedule repeated probes, derive a robust median round-trip correction, reject excessive jitter, and can fall back to browser-reported estimates or a manual value. The correction is applied to onset time, never to pitch identity. Browser estimates are lower confidence than a measured setup; see `RESEARCH.md` for the acceptance limits.

## Metronome clock

The metronome uses two clocks for different jobs:

- A JavaScript timeout wakes every 25 ms only to refill a short queue.
- Click buffers are scheduled about 100 ms ahead with `AudioBufferSourceNode.start(when)` against `AudioContext.currentTime`.

Each scheduled beat contains its exact audio time, tick, beat, subdivision, accent, and count-in flag. Expected-note slots use those same audio-clock times. UI beat pulses may be delayed by rendering load, but that does not move the audible click or the scoring target.

Pause stops scheduled future sources and rewinds to the first cancelled tick. Resume establishes a new future schedule boundary. BPM, subdivision, count-in, and total ticks are validated before scheduling.

## Scoring and progression

The audio event is adapted at the feature boundary into a scoring event containing onset time, fractional MIDI, frequency, confidence, input level, and stability. The scoring module has no Web Audio dependency.

For every expected slot:

1. Select the closest unused event inside the assignment window.
2. Apply saved latency correction to the onset delta.
3. Classify pitch and timing independently.
4. Emit one serializable `NoteAttempt`.

The on-time window is 15% of note spacing, clamped to 50–100 ms. The assignment window is the smaller of 250 ms or half the note spacing. A detected event is never assigned twice. Microphone assessment is disabled below 250 ms note spacing.

Pitch outcomes are `correct`, `wrong`, `out-of-tune`, `missed`, or `uncertain`; timing outcomes are `on-time`, `early`, `late`, `missed`, or `unscored`. Unstable or low-confidence input is uncertain and excluded from both unfair failure and streak reset. Pitch accuracy, timing accuracy, average offset, and best correct/on-time run remain separate. The combined display uses their geometric mean, so one strong dimension cannot hide a weak one.

Tempo suggestions use recent round thresholds to recommend increase by 5 BPM, repeat, reduce, or return to Learn. They never change BPM without the user choosing.

## Session lifecycle and recovery

`AppProvider` owns the active guided session. Session start validates a positive whole-minute duration, requires routine percentages to total 100, and uses constrained largest-remainder allocation so whole minutes sum exactly to the selected duration. The default five percentage buckets become four directed roles: warm-up, scale work, a combined musical focus chosen from riffs, solos and songs, and ear recall to finish. The original allocated total is preserved.

Each persisted block moves through `choosing → ready → active → complete` (or `skipped`). Choosing and setup are deliberately untimed. The provider increments active and block time only after the player chooses an activity and presses its begin action. Learn and Practice receive a persisted activity preset; their completion callback includes the expected block ID so a stale activity page cannot complete a later block. When a linked activity finishes, the shell returns to the guide and presents the next bounded choice.

The provider checkpoints the current session to the `activeSessions` table after state changes, debounced by 400 ms. Leaving the tab pauses an active activity. On reload, active work is restored paused while choosing/ready state remains untimed, and the player is told that the plan was recovered. Finishing the final block enters a short reflection state before saving.

Completion and early ending use a Dexie transaction to save the session, its rounds, and a derived journal entry before deleting the active checkpoint. If the transaction fails, the checkpoint remains open and an error is shown rather than discarding practice data.

Riff, solo and song choices record time and selected item IDs without starting microphone assessment. The durable `riffIds` field remains the backwards-compatible non-song bucket for riffs, licks and solos. Standalone practice rounds create journal data even when no timed routine is active.

Scored Practice owns a separate durable round checkpoint. It writes the chosen exercise and tempo, remaining active seconds, completed attempts, current step, input mode, and optional guided-session/block identity when a round starts, once per second while it runs, on pause, and before the page unmounts. Setup and count-in time are not stored as completed practice. Recovery always opens paused and offers four explicit choices: continue the remaining time after a fresh count-in, restart the full round, save the completed portion, or discard it. Saving a completed or partial round and clearing its checkpoint is one IndexedDB transaction; a checkpoint tied to a stale guided block cannot advance or credit a different block.

## Persistence, versions, and migrations

Dexie wraps IndexedDB. The current database is `fretline`, schema version 2, with tables for:

- metadata, instrument profiles, tunings, settings, and audio calibrations;
- routines, generated/custom exercises, and library items;
- sessions, rounds, resumable Practice-round checkpoints, ear-training attempts, journal entries, and active guided-session checkpoints;
- seed tombstones that prevent a deliberately deleted seeded library item from silently returning.

Initialization is idempotent. It inserts missing defaults, adds missing seed items unless tombstoned, and requests persistent browser storage when available.

Future database changes must append a Dexie version rather than rewrite earlier schemas:

1. Update domain types and defaults.
2. Add `version(n).stores(...)` with a deterministic `upgrade` transform.
3. Preserve active sessions and deletion tombstones.
4. Increment the application/backup schema version.
5. Add migration fixtures proving old data opens without loss.

Version 2 adds the `practiceRoundCheckpoints` table while leaving all version-1 tables intact, so opening an existing database preserves prior user data. A future version must follow the same additive pattern and include a deterministic `upgrade` transform whenever stored records themselves need reshaping.

## Export, import, and reset

Backups use a versioned JSON envelope with format marker, schema version, export timestamp, and persisted data. Zod validates nested domain records before any write. Imports reject corrupt, wrong-format, and newer-schema files, then replace the covered dataset in one IndexedDB transaction.

At logical export schema version 3, the envelope covers profiles, tunings, exercises, routines, completed and active sessions, standalone round rows, interrupted Practice-round checkpoints, ear-training attempts, library items, journal entries, settings, device calibrations, metadata, and seed tombstones. Version 3 adds the first-class `solo` library and guided-activity value without changing the IndexedDB stores. Import restores the dataset atomically; validation or transaction failure leaves the existing database unchanged. Calibration data is portable but remains meaningful only for the original device, sample rate, room, and signal path.

Resetting sample data restores the 30 editable seeds and clears their deletion tombstones while preserving user-created library items. A full clear removes all tables, then reruns initialization to restore required defaults. Browser storage remains the source of truth; JSON export is the portability and disaster-recovery boundary.

## Synthetic test path

`SyntheticPcmSource` implements the same `PcmSource` interface as the microphone. It renders deterministic PCM for sine/harmonic notes, sequences, early/late notes, wrong notes, silence, seeded noise, sustained notes, and repeated notes. The engine sends these buffers through the same Worker analyser and note-event tracker used for real capture.

Development UI exposes synthetic controls only behind `import.meta.env.DEV`. Production flows never substitute synthetic pitch for microphone input. Unit tests also inject fake detectors where a precise state transition matters, and `fake-indexeddb` gives persistence tests an isolated database.

Synthetic tests prove conversions, DSP plumbing, event deduplication, scoring, and deterministic workflows. They cannot prove performance with a physical guitar, pickup, effects chain, amp, room, MacBook microphone, or external interface.

## Test boundaries

- Music tests verify MIDI/frequency conversion, fretboard generation, scale patterns, triads/inversions, CAGED shapes, and thousands of generated note/interval invariants.
- Audio tests cover guitar-range MPM detection, gate behaviour, smoothing, onset/release/repeated notes, and calibration math.
- Scoring tests cover timing windows, uncertainty, independent pitch/timing outcomes, and one-event-per-slot assignment.
- Session tests cover 100% validation, exact duration allocation, and adjacent percentage changes.
- Persistence tests use isolated IndexedDB databases for initialization, corrupt-import rejection, and backup round trips.
- Component tests cover keyboard/pointer primitives and accessible states.
- The Chromium Playwright suite covers the 15 acceptance workflows plus guided cross-route hand-off, Practice-round recovery, viewport containment, permission failure, keyboard-only navigation, backup restore, browser console failures, and automated WCAG A/AA checks. Scored audio paths use explicit development-only synthetic PCM through the production analyser; no production flow substitutes fake pitch data.
- A smaller Playwright WebKit project checks primary hash routes, synthetic tuner analysis, user-gesture reference audio and IndexedDB settings persistence. It is a smoke boundary, not physical-microphone Safari acceptance.

Research evidence, dependency licences, tutorial verification, and the distinction between synthetic and hardware claims are maintained in `RESEARCH.md`.
