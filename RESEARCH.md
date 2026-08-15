# Fretline research and technical decisions

Last reviewed: 2026-08-03

This document records the evidence behind Fretline’s audio, scoring, music-theory and seed-content decisions. It also records where testing is synthetic or browser-based rather than presenting unverified microphone accuracy as fact.

## Decision summary

- Capture mono microphone PCM with `getUserMedia`, an `AudioWorklet`, and Web Audio sample-clock timestamps.
- Run analysis away from the audio rendering thread in a dedicated module worker.
- Detect monophonic pitch with the McLeod Pitch Method (MPM) through the exact installed release `pitchy@4.1.0`.
- Treat pitch frames as observations and use an onset/release state machine to create discrete note events. A sustained note is one event, not hundreds of frames.
- Schedule metronome and reference tones against `AudioContext.currentTime`; ordinary JavaScript timers only keep a short scheduling queue filled.
- Calibrate room noise and playing level. Store pitch and timing results separately and exclude genuinely uncertain input from scored denominators.
- Keep all music content generative and validate it acoustically from tuning + fret, rather than trusting copied diagrams.
- Open tutorial links externally. Fretline stores metadata and URLs, not copyrighted tabs, videos or lesson text.

The system is a monophonic practice aid. It does not identify full chords, infer the played string when two fret positions have the same pitch, or grade tone, buzz, fingering or musical expression.

## Browser audio research

### Capture and permission model

`MediaDevices.getUserMedia()` is permission-gated and available only in a secure context. `http://localhost` is treated as trustworthy for local development; a deployed build must use HTTPS. Browser permission and macOS microphone permission can each block input. The implementation maps denied, missing, busy, disconnected and over-constrained devices to separate user-facing faults.

Sources:

- [MDN: `getUserMedia`](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia)
- [W3C Media Capture and Streams](https://www.w3.org/TR/mediacapture-streams/)
- [Apple: requesting media-capture authorization on macOS](https://developer.apple.com/documentation/bundleresources/requesting-authorization-for-media-capture-on-macos)

Microphone enumeration is also permission-sensitive. Browsers may expose only a default device, or omit useful labels, before permission has been granted. Device selection therefore happens after the initial permission path and uses the returned `deviceId`.

- [MDN: `enumerateDevices`](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/enumerateDevices)

Fretline requests:

- one channel;
- the selected `deviceId` as an exact constraint only when the user selected one;
- echo cancellation, noise suppression and automatic gain control disabled;
- the lowest preferred capture latency;
- no forced sample rate.

These are constraints, not promises. The Media Capture specification permits different device capabilities and user-agent choices. Fretline reads `MediaStreamTrack.getSettings()` and adapts to the actual sample rate. Disabling speech processing is important for instrument analysis because automatic gain and voice-oriented suppression can reshape an electric-guitar signal, but Chrome, Safari, macOS and an external interface may not honour every preference identically.

- [W3C constrainable audio properties](https://www.w3.org/TR/mediacapture-streams/#constrainable-properties)
- [MDN: capabilities, constraints and settings](https://developer.mozilla.org/en-US/docs/Web/API/Media_Capture_and_Streams_API/Constraints)

### Capture pipeline

The implemented pipeline is:

1. `AudioContext({ latencyHint: "interactive" })`, resumed from an explicit user action.
2. Mono `MediaStreamAudioSourceNode`.
3. 55 Hz high-pass filter to remove sub-guitar rumble and DC-like movement.
4. 3.5 kHz low-pass filter to reduce irrelevant high-frequency room noise while retaining guitar fundamentals and useful harmonics.
5. `AudioWorkletProcessor`, which batches PCM and timestamps it from `currentFrame`.
6. Transfer of the PCM buffer to a module worker.
7. Level, pitch, envelope and note-event analysis in the worker.

There is deliberately no microphone-monitor connection to the speakers. Pitch analysis and allocations do not run inside the audio rendering callback.

`AudioWorkletNode` is a secure-context API. WebKit added unprefixed Web Audio and AudioWorklet support in Safari 14.1. The target is current desktop Chrome and current desktop Safari; current hardware acceptance testing remains necessary because old Safari releases had sample-rate/worklet defects and browsers differ around autoplay and context resumption.

- [W3C Web Audio API 1.1](https://www.w3.org/TR/webaudio-1.1/)
- [MDN: `AudioWorkletNode`](https://developer.mozilla.org/en-US/docs/Web/API/AudioWorkletNode)
- [WebKit: Safari 14.1 Web Audio changes](https://webkit.org/blog/11648/new-webkit-features-in-safari-14-1/)
- [WebKit: autoplay policy and user gestures](https://webkit.org/blog/7734/auto-play-policy-changes-for-macos/)
- [WebKit sample-rate regression used as a compatibility caution](https://bugs.webkit.org/show_bug.cgi?id=274507)

The engine pauses when its tab becomes hidden. On return it resumes from explicit app state and resets the audio analyser rather than scoring a burst of stale buffered input.

## Pitch-detection approaches compared

| Approach | Strengths | Weaknesses for this app | Decision |
|---|---|---|---|
| Plain autocorrelation | Small implementation; easy to explain; adequate for clean sine waves | Guitar harmonics and background noise can create half/double-period peaks; confidence and peak selection need substantial additional work | Useful baseline, not selected |
| YIN | Strong published approach; difference function and cumulative normalization reduce common autocorrelation errors | A careful implementation and test burden would remain ours; the commonly encountered browser package `pitchfinder` is GPL-3.0 | Valid future adapter, not selected for MVP |
| McLeod Pitch Method | Normalized square-difference function, key-peak selection and a natural clarity measure; suitable for monophonic instruments | Still susceptible to octave errors and noise; low notes require a long enough frame | Selected through Pitchy |
| Aubio/WASM | Mature native audio analysis and multiple algorithms | More build/runtime complexity than needed; Aubio is GPL-3.0-or-later | Rejected for this local web MVP |
| CREPE/neural inference | Can be robust across varied timbres | Model download, inference cost and dependency weight are disproportionate for one monophonic guitar | Rejected for MVP |

Primary algorithm sources:

- McLeod and Wyvill, [“A Smarter Way to Find Pitch”](https://quod.lib.umich.edu/i/icmc/bbp2372.2005.107/1/--smarter-way-to-find-pitch?page=root;size=75;view=text), ICMC 2005.
- de Cheveigné and Kawahara, [“YIN, a fundamental frequency estimator for speech and music”](https://pubmed.ncbi.nlm.nih.gov/12002874/), JASA 2002, DOI `10.1121/1.1458024`.
- [Pitchy 4.1.0 source tag](https://github.com/ianprime0509/pitchy/tree/v4.1.0) and [its MIT licence](https://raw.githubusercontent.com/ianprime0509/pitchy/v4.1.0/LICENSE).
- [Aubio licence and repository](https://github.com/aubio/aubio).
- [`pitchfinder@2.3.4` package metadata](https://app.unpkg.com/pitchfinder%402.3.4/files/package.json).

### Why Pitchy/MPM was selected

Pitchy is small, ESM-native, typed, returns both frequency and a 0–1 clarity value, and hides its FFT-accelerated MPM implementation behind one call. Fretline wraps it behind its own `PitchDetector` interface, so a YIN implementation can be compared later without changing capture, UI or scoring.

The installed and locked version is `pitchy@4.1.0`, licensed MIT, with `fft.js@4.0.4`, also MIT. The project’s current unreleased branch may carry different metadata; this licence assessment applies specifically to the installed 4.1.0 release.

## Pitch-analysis strategy

### Range and frame size

The playable assessment range is E2–E6, MIDI 40–88, approximately 82.41–1318.51 Hz. Detection is permitted from 75–1450 Hz to avoid clipping estimates exactly at the boundary.

At 44.1 or 48 kHz, Fretline uses 4096-sample frames and a 1024-sample hop. A 4096-sample frame is about 85 ms at 48 kHz and contains enough periods of low E for MPM. This creates an unavoidable pitch-confirmation delay, which is why timing is taken from the separate onset timestamp rather than the later pitch confirmation.

Committed synthetic tests exercise clean harmonic tones across E2–E6 and require less than 0.5 cent error and clarity above 0.98. An exploratory noisy E2 probe produced about 3.7 cents error and 0.938 clarity at 10 dB signal-to-noise; at 5 dB signal-to-noise clarity fell to roughly 0.83 and would be excluded from assessment by the default 0.90 threshold. These synthetic numbers demonstrate deterministic pipeline behaviour, not real MacBook microphone accuracy.

### Confidence, gate and smoothing

Current defaults:

| Measure | Default |
|---|---:|
| Pitchy key-peak threshold | 0.93 |
| Minimum clarity for tuner display | 0.85 |
| Minimum clarity for assessment | 0.90 |
| Median history | 5 observations |
| Exponential smoothing alpha | 0.35 |
| Stability requirement | 3 of the latest 4 qualifying observations |
| Maximum stable spread | 20 cents |
| Accepted assessed pitch variation | ±35 cents |
| Analysis gate before calibration | −50 dBFS |

The analyser first rejects frames below the level gate. It converts accepted pitch estimates to fractional MIDI, takes a rolling median to suppress isolated octave jumps, then applies light exponential smoothing. A note is assessed only after enough high-clarity estimates lie within the stability spread. Raw frequency, smoothed frequency, clarity, RMS and spread remain available for the development debug panel.

The app does not silently “correct” an octave. Restricting analysis to guitar range, stability filtering and median smoothing reduce octave errors, but scoring compares the detected MIDI note with the expected MIDI note. Ear training explicitly distinguishes the same pitch class in the wrong octave.

### Ambient calibration

Calibration uses quiet-room observations and representative guitar plucks:

- noise floor: quiet-room 95th percentile RMS;
- gate: `noise floor + 10 dB`, clamped to −60…−24 dBFS;
- playing level: median of plucked-note RMS;
- clipping warning: any peak above −1 dBFS;
- too quiet: median playing level less than 8 dB above the gate;
- too noisy: ambient floor above −34 dBFS or signal-to-noise below 15 dB.

A practical UI collection window is about 2.5 seconds of quiet followed by 3.5 seconds containing three normal plucks. Calibration should be repeated after changing microphones, interfaces, amp position or room.

Background conversation can produce a stable monophonic pitch. Level, filtering and clarity can reject much of it, but a laptop microphone cannot prove that a detected note came from a guitar. Unreliable input should be shown as uncertain or moved to manual progression, not assigned an unfair wrong note.

## Onset, release and repeated-note strategy

Pitch frames alone are not note events. Fretline uses a separate envelope detector with 128-sample updates over a rolling 1024-sample energy window:

- onset requires crossing the calibrated gate and a rise of at least 6 dB;
- minimum inter-onset period is 80 ms;
- release requires remaining below a 3 dB hysteresis boundary for 80 ms;
- a new attack during an active sound must have a renewed positive slope and sufficient rise;
- a candidate has 250 ms to obtain a stable, high-confidence pitch.

The note-event state machine is `idle → candidate → active → release`. A sustained note remains active and is emitted once. The same note can be accepted again only after a release or a genuine reattack. An audible attack that never becomes stable is emitted as uncertain rather than guessed. This separation is also what allows rhythm warm-up to assess strum onset without claiming to identify the chord.

## Latency and metronome strategy

JavaScript timers are not used as the musical clock. The scheduler wakes every 25 ms, schedules audio 100 ms ahead, and calls `AudioBufferSourceNode.start(when)` using `AudioContext.currentTime`. This is the established Web Audio “look ahead with a precise audio clock” pattern.

- [Web.dev: “A tale of two clocks”](https://web.dev/articles/audio-scheduling)
- [Web Audio scheduled-source timing](https://www.w3.org/TR/webaudio-1.1/#AudioScheduledSourceNode)

Each onset carries the sample-clock time from the worklet. Pitch confirmation may happen several frames later, but the score retains the onset time. The implemented calibration supports:

1. Eight short scheduled probes.
2. Microphone detection of their arrivals.
3. Median round-trip offset as the correction.
4. Median absolute deviation as jitter; calibration is rejected above 15 ms jitter.

If acoustic loopback cannot be measured, the fallback estimates latency from browser-reported `baseLatency`, optional `outputLatency` and input track settings, or uses a manual correction. `outputLatency` only became broadly available in newer browsers and reported input latency can be absent, so this fallback is explicitly lower confidence.

- [MDN: `AudioContext.baseLatency`](https://developer.mozilla.org/en-US/docs/Web/API/AudioContext/baseLatency)
- [MDN: `AudioContext.outputLatency`](https://developer.mozilla.org/en-US/docs/Web/API/AudioContext/outputLatency)

Headphones are the recommended setup for scored metronome work and ear training. The MVP does **not** implement an automatic metronome-bleed preflight or claim that it can distinguish a speaker click from a played attack. If bleed reaches the microphone, the player must switch to headphones or use an unscored/manual fallback. Ear-training reference tones do finish before a short settling gap and only then arm the microphone.

## Scoring model

Pitch and timing are independent fields on every `NoteAttempt`.

### Event assignment

- Each detected event can be assigned to at most one expected slot.
- Assignment uses the nearest unconsumed event within `min(250 ms, half the note spacing)`.
- The on-time window is 15% of note spacing, clamped to 50–100 ms.
- Latency correction is applied before early/on-time/late classification.
- Microphone scoring is disabled when note spacing is below 250 ms because event separation would be misleading.

### Outcomes

- Stable pitch within ±35 cents and inside the timing window: correct + on time.
- Correct pitch outside the window: correct + early or late.
- Stable different pitch: wrong pitch, while timing remains independently classified.
- No event: missed timing slot.
- Attack with inadequate level, stability or confidence: uncertain and unscored, not wrong.

Pitch accuracy uses stable, non-missed pitch attempts. Timing accuracy includes scheduled slots and therefore reflects misses. The combined score is the geometric mean `sqrt(pitchAccuracy × timingAccuracy)`, preventing a very high result in one dimension from hiding a very low result in the other. Average timing offset and best consecutive correct/on-time run are retained separately.

Tempo suggestions are advisory:

- increase by 5 BPM only when each of the last two rounds has pitch ≥90%, timing ≥80% and uncertain input ≤10%;
- repeat when the latest round has pitch ≥80% and timing ≥70%;
- reduce slightly when pitch is at least 65% but the repeat threshold is not met;
- return to Learn mode below that.

Fretline never changes tempo automatically.

## Synthetic-input verification

The development source generates deterministic:

- clean or detuned harmonic notes;
- note sequences;
- early and late attacks;
- wrong notes;
- silence;
- seeded noise;
- sustained notes;
- released and repeated versions of the same note.

It feeds the same PCM/analysis interfaces as microphone capture, which permits automated pitch, state-machine and scoring tests without a guitar. It does not model every pickup, amp, speaker, room, browser DSP path or MacBook microphone.

## MacBook and browser acceptance still required

Before claiming physical microphone accuracy, the current app must be exercised on the target MacBook in current Chrome and Safari with:

- clean E2–E6 notes, including the low E and high-range boundary;
- soft and hard attacks;
- sustained notes and repeated notes at the same pitch;
- an amp at realistic room volume;
- background speech;
- speakers and headphones;
- the built-in microphone and an external audio interface;
- permission denial, device removal and tab switching;
- scored metronome playback after latency calibration.

The built-in MacBook microphone is designed principally for general capture and speech. Room placement, amp loudness and browser processing materially affect results. It cannot distinguish equivalent fretboard locations or reject every voice reliably. The app therefore preserves manual progression and uncertainty fallbacks.

### Automated WebKit result

On 2026-08-01, Playwright 1.62.1 with its WebKit 26.5 build passed three committed desktop smoke workflows: all primary hash routes loaded through the application shell; synthetic A2 PCM reached the Worker analyser and stable in-tune tuner state; and a user-gesture reference tone completed before dark/reduced-motion settings survived an IndexedDB reload.

This is useful engine-level compatibility evidence, not a claim that Safari microphone assessment has been accepted. Playwright WebKit is not the Safari application and the smoke run did not exercise macOS permission UI, a physical microphone, `getUserMedia`/AudioWorklet capture, an external interface, or measured round-trip latency. Those items remain part of the hardware acceptance list above.

## Music-theory verification

### Pitch and tuning

Standard tuning is stored low-to-high as E2 A2 D3 G3 B3 E4, MIDI 40, 45, 50, 55, 59 and 64. A4 defaults to 440 Hz, and frequency is calculated as:

`f(m) = 440 × 2^((m − 69) / 12)`

Sources:

- [Fender: standard EADGBE tuning](https://www.fender.com/articles/setup/standard-tuning-how-eadgbe-came-to-be)
- [HyperPhysics: guitar string pitches and frequencies](https://hyperphysics.phy-astr.gsu.edu/hbase/Music/guita.html)
- [ISO 16 standard tuning frequency](https://www.iso.org/standard/3601.html)
- [McGill: MIDI/frequency conversion](https://caml.music.mcgill.ca/~gary/307/week1/node11.html)

### Scale and triad formulae

Checked interval sets:

- major pentatonic: `0, 2, 4, 7, 9`;
- minor pentatonic: `0, 3, 5, 7, 10`;
- major scale: `0, 2, 4, 5, 7, 9, 11`;
- natural minor: `0, 2, 3, 5, 7, 8, 10`;
- major triad: `0, 4, 7`;
- minor triad: `0, 3, 7`.

- [Open Music Theory: scales](https://open-musictheory.github.io/docs/fundamentals/scales/)
- [Open Music Theory: triads and inversions](https://open-musictheory.github.io/docs/fundamentals/triads/)

The five A-minor-pentatonic positions were checked against the connected five-pattern convention. Pattern numbering is not universal, so the UI pairs stable IDs with descriptive labels such as “Position 1 · root on low E.”

- [Justin Guitar: the five minor-pentatonic patterns](https://www.justinguitar.com/guitar-lessons/minor-pentatonic-the-5-patterns-sc-304)

Triad diagrams are generated rather than copied: adjacent three-string locations must contain exactly root, third and fifth, rise in actual MIDI pitch, fit within a five-fret span, and place the requested degree in the bass.

### CAGED

Canonical open-form fret seeds, strings 6→1, are:

- C: `x 3 2 0 1 0`
- A: `x 0 2 2 2 0`
- G: `3 2 0 0 0 3`
- E: `0 2 2 1 0 0`
- D: `x x 0 2 3 2`

Each form is transposed and its pitch classes are recomputed from tuning. The app teaches individual chord tones and does not imply that every moved full C/G fingering is comfortable.

- [D’Addario: guitarist’s guide to CAGED](https://www.daddario.com/blogs/guitar/guitarists-guide-to-the-caged-system)

### Level and ear-training scope

Justin Guitar’s Grade 3 scope includes effective practice, basic transcription/ear use, triads, neck melodies, legato and introductory barre-chord work. Fretline therefore defaults to A-minor pentatonic Position 1 and compact content; all five boxes and complete CAGED maps are progressive end-of-beginner/stretch material rather than assumed prior knowledge.

- [Justin Guitar Beginner Grade 3](https://www.justinguitar.com/classes/beginner-guitar-course-grade-three)
- [Justin Guitar: effective practice](https://www.justinguitar.com/modules/effective-practice)

The repertoire labels use practical grade bands rather than claiming that every original recording is an exam arrangement. “Grade 3–4” targets movable barre and power chords, alternate picking, damping with both hands, syncopation, chord-to-single-note movement and controlled expressive techniques. “Grade 4 stretch” keeps the same learning zone but narrows a harder recording to a clearly named riff, rhythm part or first solo. This matches RSL’s Grade 4 free-choice guidance and current technique outline. It also aligns the catalogue with recognised repertoire: Trinity places “Smells Like Teen Spirit” and “Day Tripper” at Grade 4 and “You Shook Me All Night Long” at Grade 3; RSL lists “Slow Dancing in a Burning Room” and “Reptilia” at Grade 4.

- [RSL Electric Guitar syllabus: Grade 4 free-choice guidelines](https://www.rslawards.com/download/9613/)
- [RSL Electric Guitar grades and Grade 4 repertoire](https://www.rslawards.com/learn-electric-guitar/)
- [Trinity Rock & Pop Guitar syllabus](https://www.trinitycollege.com/resource/?id=7899)
- [Trinity Rock & Pop Guitar Grade 3 contents](https://shop.trinitycollege.com/products/trinity-rock-pop-2018-guitar-grade-3)

Ear training starts with a constrained single pitch and guitar-neck search rather than abstract interval exams. Exact MIDI is correct; the same pitch class at another octave is a wrong-octave result; one semitone is “very close”; otherwise feedback is higher/lower with optional semitone distance. In Match Note, microphone pitch cannot prove that the displayed string/fret was used.

- [Justin Guitar: Find a Note](https://www.justinguitar.com/guitar-lessons/the-find-a-note-exercise-mt-434)
- [Berklee: Performance Ear Training for Guitar](https://college.berklee.edu/courses/pfet-367)
- [Berklee Online: Ear Training Fundamentals](https://online.berklee.edu/courses/ear-training-fundamentals)

### Automated semantic checks

`npm run validate:content` currently performs more than 6,000 checks, including:

- `midi = openMidi + fret`, octave, pitch class and frequency conversion;
- the exact A-minor Position 1 golden sequence;
- all five checked A-minor fret patterns;
- all 12 transpositions and degree membership;
- direction ordering and a single apex in up/down sequences;
- both triad qualities, all inversions and adjacent string sets in all keys;
- every CAGED form in every key;
- tutorial seed identity, URL and verification metadata.

This catches data-entry and transposition mistakes; it is not a substitute for pedagogical review or playing the shapes on a guitar.

## Tutorial-link verification

The seed list contains no embedded tabs or copied lesson descriptions. Summaries are original descriptions of the skills practised. Difficulty refers to the linked arrangement and selected scope, not an advanced note-for-note performance.

On 2026-08-03, `npm run verify:links` queried YouTube’s public oEmbed endpoint for every stored watch URL. All 66 returned HTTP 200, non-empty title/creator metadata, provider `YouTube`, and the expected creator name. The original 30-item verification ledger remains below as a baseline; the expanded catalogue and its exact URLs are maintained in `src/data/librarySeeds.ts` and checked exhaustively by the verifier.

| # | Material | Expected creator | Verified URL |
|---:|---|---|---|
| 1 | Smoke on the Water | Marty Music | https://www.youtube.com/watch?v=tCQ0r7vqkFQ |
| 2 | Sunshine of Your Love | JustinGuitar Songs | https://www.youtube.com/watch?v=Li4urYsFbHQ |
| 3 | Iron Man | Marty Music | https://www.youtube.com/watch?v=q8jrm91bqog |
| 4 | (I Can’t Get No) Satisfaction | Marty Music | https://www.youtube.com/watch?v=r4B-s3QFzFA |
| 5 | Day Tripper | Marty Music | https://www.youtube.com/watch?v=aEop5yAw1wU |
| 6 | Enter Sandman | Marty Music | https://www.youtube.com/watch?v=aUGc0-Poun8 |
| 7 | Are You Gonna Be My Girl | Marty Music | https://www.youtube.com/watch?v=zErAQiuVmcc |
| 8 | Beat It main riff | Marty Music | https://www.youtube.com/watch?v=jJfwgrDcH3A |
| 9 | Whole Lotta Love | Marty Music | https://www.youtube.com/watch?v=1wjKPFWzSak |
| 10 | Rebel Rebel | GuitarLessons365Song | https://www.youtube.com/watch?v=uQNR9Cw86nQ |
| 11 | Song 2 | Marty Music | https://www.youtube.com/watch?v=LUrS91PjK0s |
| 12 | Zombie | The Stellar Guitarist | https://www.youtube.com/watch?v=45Edp2LnZtI |
| 13 | Smells Like Teen Spirit | JustinGuitar Songs | https://www.youtube.com/watch?v=2GlvsdC9Czk |
| 14 | Blitzkrieg Bop | GuitarLessons365Song | https://www.youtube.com/watch?v=Sz8u47QAbZM |
| 15 | Should I Stay or Should I Go | Marty Music | https://www.youtube.com/watch?v=p_gNS2Ncu5s |
| 16 | Come as You Are | Marty Music | https://www.youtube.com/watch?v=S94bXBwrUhI |
| 17 | Seven Nation Army | JustinGuitar Songs | https://www.youtube.com/watch?v=iXHsxYim35Y |
| 18 | Creep | JustinGuitar Songs | https://www.youtube.com/watch?v=hGDjGLdywSk |
| 19 | Californication | JustinGuitar Songs | https://www.youtube.com/watch?v=yX0W0UCv7z0 |
| 20 | Knockin’ on Heaven’s Door | JustinGuitar Songs | https://www.youtube.com/watch?v=zoPj5Z80AxA |
| 21 | About a Girl solo | GuitarLessons365Song | https://www.youtube.com/watch?v=ooKdy0-8D6w |
| 22 | Holiday solo | GuitarLessons365Song | https://www.youtube.com/watch?v=6y638BSOSmM |
| 23 | I Love Rock ’N Roll solo | GuitarLessons365Song | https://www.youtube.com/watch?v=zkKwpZJfuf4 |
| 24 | We’re Not Gonna Take It solo | GuitarLessons365Song | https://www.youtube.com/watch?v=0YetPrOTYaw |
| 25 | Where Is My Mind? solo | GuitarLessons365Song | https://www.youtube.com/watch?v=Ll6OHrkCKSA |
| 26 | Can’t Stop solo | GuitarLessons365Song | https://www.youtube.com/watch?v=mp1aepnPHK4 |
| 27 | High and Dry first solo | GuitarLessons365Song | https://www.youtube.com/watch?v=k7j7ccUVghM |
| 28 | Wonderful Tonight opening solo | GuitarLessons365Song | https://www.youtube.com/watch?v=xVFMSPlj3Nc |
| 29 | Don’t Look Back in Anger solo | GuitarLessons365Song | https://www.youtube.com/watch?v=e829Hvx3D7U |
| 30 | Wish You Were Here intro solo | GuitarLessons365Song | https://www.youtube.com/watch?v=wgPCdjhu3cE |

The solo sequence deliberately begins with compact, memorable parts and moves toward two clearly labelled stretch pieces. Independent beginner-solo roundups also include several of the selected pieces: [Fender lists “Holiday”](https://www.fender.com/articles/songs/easy-guitar-solos), [Guitar Pro includes “Where Is My Mind?” and “Don’t Look Back in Anger”](https://www.guitar-pro.com/blog/p/37874-10-easy-and-fun-guitar-solos-for-beginners), and [Guitar Gear Finder includes “Can’t Stop” and “Wish You Were Here”](https://guitargearfinder.com/lessons/easy-guitar-solos/). The app links out to lessons only; it does not store copyrighted tablature, recordings or backing tracks.

The verifier is intentionally a maintenance command, not a network-dependent unit test. oEmbed confirms that a video is currently available and identifies its owner/title; it cannot guarantee that the teacher will never replace, restrict or remove it, or that lesson content has not changed. Runtime failure should leave the editable item intact and offer its URL for copying rather than silently replacing it.

## Dependency licences

Licence data below was read from the exact installed package manifests on 2026-08-01. It should be regenerated after dependency upgrades.

### Runtime dependencies

| Package | Installed version | Licence |
|---|---:|---|
| `@fontsource-variable/atkinson-hyperlegible-next` | 5.3.0 | OFL-1.1 |
| `@fontsource-variable/geologica` | 5.3.0 | OFL-1.1 |
| `dexie` | 4.4.4 | Apache-2.0 |
| `dexie-react-hooks` | 4.4.0 | Apache-2.0 |
| `pitchy` | 4.1.0 | MIT |
| `fft.js` (Pitchy transitive dependency) | 4.0.4 | MIT |
| `react` | 19.2.8 | MIT |
| `react-dom` | 19.2.8 | MIT |
| `zod` | 4.4.3 | MIT |

Routing is implemented by the small local hash router in `src/app/router.tsx`; there is no runtime routing-package dependency.

### Direct development dependencies

| Package | Installed version | Licence |
|---|---:|---|
| `@axe-core/playwright` | 4.12.1 | MPL-2.0 |
| `@eslint/js` | 9.39.5 | MIT |
| `@playwright/test` | 1.62.1 | Apache-2.0 |
| `@testing-library/jest-dom` | 6.9.1 | MIT |
| `@testing-library/react` | 16.3.2 | MIT |
| `@testing-library/user-event` | 14.6.1 | MIT |
| `@types/node` | 25.5.0 | MIT |
| `@types/react` | 19.2.14 | MIT |
| `@types/react-dom` | 19.2.3 | MIT |
| `@vitejs/plugin-react` | 6.0.5 | MIT |
| `eslint` | 9.39.5 | MIT |
| `eslint-plugin-jsx-a11y` | 6.10.2 | MIT |
| `eslint-plugin-react-hooks` | 7.0.1 | MIT |
| `eslint-plugin-react-refresh` | 0.5.2 | MIT |
| `fake-indexeddb` | 6.2.5 | Apache-2.0 |
| `jsdom` | 30.0.1 | MIT |
| `tsx` | 4.23.1 | MIT |
| `typescript` | 6.0.3 | Apache-2.0 |
| `typescript-eslint` | 8.65.0 | MIT |
| `vite` | 8.2.0 | MIT |
| `vitest` | 4.1.10 | MIT |

The linked YouTube videos are external third-party works and are not distributed with Fretline. The music-theory facts and generated fret coordinates are encoded independently; no paid lesson material or copyrighted tablature is bundled.
