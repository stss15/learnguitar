# Fretline — Diagnostic & Fix Plan

Audit of the running app (dev server) + full source review. Every item below has a file:line and a concrete fix.
**Do not "fix" anything in the "Already correct" list at the bottom — several are deliberate and good.**

Status legend: **CONFIRMED** = traced in code and/or reproduced live. **SUSPECTED** = strong inference, verify first.

---

# P0 — SHIP THESE FIRST

## 1. CONFIRMED · The microphone delivers exactly 21ms of audio per session, then dies forever

**This is the root cause of "the app can never hear me play a note." Everything else about detection is downstream of this.**

`src/audio/capture.worklet.ts:46-61`

```ts
const completed = this.buffer;
this.port.postMessage({...}, [completed.buffer]);   // ← transfer DETACHES completed
this.buffer = new Float32Array(completed.length);   // ← completed.length is now 0
```

Transferring an `ArrayBuffer` detaches it; a `Float32Array` view on a detached buffer reports `length === 0`. So line 59 allocates a **zero-length** buffer. On the next sample `this.fill` becomes 1, and `this.fill === this.buffer.length` (`1 === 0`) is **never true again**. The worklet posts one 1024-sample chunk and goes permanently silent.

Proven live in the browser: replaying the exact transfer + realloc gives `completed.length: 0`, `new buffer.length: 0`, `willEverPostAgain: false`. An instrumented `AudioWorkletNode` running the real worklet received **1 message in 1500ms where 70 were expected.**

**Fix:**
```ts
if (this.fill === this.buffer.length) {
  const completed = this.buffer;
  const size = completed.length;          // capture BEFORE the transfer
  this.port.postMessage(
    { type: "pcm", chunk: { samples: completed, startFrame: this.batchStartFrame, sampleRate } },
    [completed.buffer],
  );
  this.buffer = new Float32Array(size);
  this.fill = 0;
}
```

**Why it survived:** zero tests touch the worklet. `src/audio/*.test.ts` feed synthetic PCM straight into `PitchStreamAnalyser`/`NoteEventTracker`, bypassing capture. **Add a test that drives the real worklet (or at minimum asserts the realloc size) — this class of bug is invisible to the current suite.**

## 2. CONFIRMED · Onset detection is mathematically impossible unless the room noise floor is ≤ −56 dBFS

`src/audio/noteEventTracker.ts:127-135`
```ts
const crossedGate = this.previousLevelDb < this.config.gateDb && levelDb >= this.config.gateDb;
if (crossedGate && initialAttackDb >= this.config.onsetAttackDb && ...)
```
`gateDb: -50`, `onsetAttackDb: 6` (`src/audio/types.ts:148-149`). `initialAttackDb = levelDb - recentFloor` where `recentFloor` ≈ room noise floor.

Because conditions 1+2 force `levelDb` to be *just barely* above −50 in the firing frame, `initialAttackDb ≈ -50 - noiseFloor`, which must be ≥ 6 → **noise floor must be ≤ −56 dBFS**. A typical laptop-mic room is −40 to −52. If the floor is above −50, `crossedGate` is *never* true and no onset fires for the entire session.

No onset ⇒ `pushPitch` returns early (`noteEventTracker.ts:269-272`, state never becomes `candidate`) ⇒ **no note events at all** ⇒ `PracticePage` scores every slot "missed" (`PracticePage.tsx:317`), `RhythmWarmupPage` registers zero strums (`:96-98`), call-and-repeat never matches (`FocusSessionPage.tsx:149`).

**Fix:** make the gate relative, not an edge-trigger.
```ts
// replace crossedGate entirely
if (levelDb >= this.config.gateDb &&
    initialAttackDb >= this.config.onsetAttackDb &&
    elapsedSinceOnsetMs >= this.config.minimumInterOnsetMs)
```
And in `types.ts`: `onsetAttackDb: 6 → 4`, `gateDb: -50 → -62`.

## 3. CONFIRMED · Clarity thresholds reject real guitar

Three stacked gates, all tuned against synthetic tones separated by digital silence (`analysis.test.ts:30` asserts `clarity > 0.98`). `RESEARCH.md:105` admits their own probe hit 0.83 and "would be excluded by the default 0.90 threshold."

| Setting | file:line | Now | Set to |
|---|---|---|---|
| `minimumDisplayClarity` | `types.ts:138` | 0.85 | **0.6** |
| `minimumAssessmentClarity` | `types.ts:139` | 0.9 | **0.75** |
| `stabilitySpreadCents` | `types.ts:147` | 20 | **35** |
| `pitchConfidenceThreshold` | `defaults.ts:35` | 0.9 | **0.75** |
| confidence input `min` | `SettingsPage.tsx:114` | 75 | **50** |
| `minimumFrequency` | `types.ts:136`, `pitchDetector.ts:30` | 75 | **60** (drop-D is 73.4Hz and is currently discarded outright) |

Leave `mpmThreshold: 0.93` (`types.ts:141`) — verified against pitchy 4.1.0 source, it is the MPM peak-picking constant `k`, not an absolute clarity cutoff. 0.90 is also fine.

**Also CONFIRMED dead control:** Settings lets the user lower `pitchConfidenceThreshold` to 75%, but that only feeds `minimumAssessmentClarity`; `minimumDisplayClarity` is hardcoded 0.85 and no `pitch` event is emitted below it (`analysis.ts:229`). **The documented escape hatch for this exact bug does nothing between 75% and 85%.** Derive it: `minimumDisplayClarity = Math.min(0.6, pitchConfidenceThreshold - 0.15)`.

## 4. CONFIRMED · There is NO volume control anywhere in the app

`grep -rni "volume|masterGain"` over `src/` returns **zero hits**. `AppSettings` (`domain/models.ts:381-398`) and `defaults.ts:30-43` have no volume field. `SettingsPage.tsx:114` audio section has only mic device / A4 / confidence / latency. Every source connects straight to `context.destination` with a hardcoded gain.

**Measured loudness (rendered from the actual repo code):**

| Path | Peak | 100–200ms RMS (what the ear integrates) |
|---|---|---|
| Metronome normal click | −8.2 dBFS | **−27.8 dBFS** |
| Metronome accent | −5.8 dBFS | **−25.0 dBFS** |
| Ear tone at t=300ms | — | **−38.8 dBFS** |

Commercial metronomes target −12 to −18. **You are 13–18 dB down with no way to compensate.**

**Fix — new `src/audio/outputBus.ts`** (both `MetronomeScheduler` and `ReferenceTonePlayer` already accept an injectable `destination`, so this is drop-in with no signature changes):
```ts
const buses = new WeakMap<BaseAudioContext, GainNode>();
export function getOutputBus(context: AudioContext): GainNode {
  const existing = buses.get(context);
  if (existing) return existing;
  const limiter = new DynamicsCompressorNode(context, {
    threshold: -3, knee: 0, ratio: 20, attack: 0.003, release: 0.08,
  });
  const master = new GainNode(context, { gain: 0.85 });
  master.connect(limiter).connect(context.destination);
  buses.set(context, master);
  return master;
}
export function setOutputVolume(context: AudioContext, value: number): void {
  // NEVER `gain.value = v` — that steps and clicks on live audio
  getOutputBus(context).gain.setTargetAtTime(
    Math.min(1.5, Math.max(0, value)), context.currentTime, 0.02);
}
```
The limiter is the safety property — it makes clipping structurally impossible so you can push all the gains below hard.

Call sites (one-line each): `RhythmWarmupPage.tsx:79`, `PracticePage.tsx:482` → `new MetronomeScheduler(context, getOutputBus(context))`; `EarTrainingPage.tsx:146`, `LearnPage.tsx:36` and `:208`, `FocusSessionPage.tsx:242` → `new ReferenceTonePlayer(context, getOutputBus(context))`; `SettingsPage.tsx:70` → `scheduleLatencyProbe(context, { ..., output: getOutputBus(context) })`.

Add to `AppSettings` + `defaults.ts`: `outputVolume: 0.85`, `metronomeVolume: 1.0`, `toneVolume: 0.9`. **Add them to `backup.ts` Zod schema as `.optional().default(...)` or restoring old backups will fail.**

UI: a range slider in Settings, **plus a compact metronome-volume slider on the Practice and Rhythm pages themselves** — that's where the user is standing with a guitar and cannot walk to Settings.

## 5. CONFIRMED · Metronome click is spectrally and temporally wrong

`metronome.ts:54-55, 183-205`: 25ms buffer, `exp(-t*180)` (τ=5.6ms), 1250Hz/1800Hz sine + 18% noise. A ~5ms transient is perceived ~10-13 dB below its peak, and 1250Hz sits dead-centre in the electric guitar's densest masking band (800–3000Hz).

**Fix — replace `createClickBuffer`:**
```ts
function createClickBuffer(context: BaseAudioContext, frequency: number): AudioBuffer {
  const duration = 0.06;
  const length = Math.ceil(duration * context.sampleRate);
  const buffer = context.createBuffer(1, length, context.sampleRate);
  const channel = buffer.getChannelData(0);
  const tau = 0.012, noiseTau = 0.0016, fadeStart = duration - 0.004;
  let state = Math.floor(frequency) >>> 0, peak = 0;
  for (let i = 0; i < length; i += 1) {
    state = (Math.imul(1_664_525, state) + 1_013_904_223) >>> 0;
    const noise = (state / 0x1_0000_0000) * 2 - 1;
    const t = i / context.sampleRate;
    const body  = Math.exp(-t / tau)         * Math.sin(2 * Math.PI * frequency * t);
    const body2 = Math.exp(-t / (tau * 0.6)) * Math.sin(2 * Math.PI * frequency * 2.02 * t);
    const trans = Math.exp(-t / noiseTau)    * noise;
    const fade  = t < fadeStart ? 1 : 0.5 * (1 + Math.cos(Math.PI * (t - fadeStart) / 0.004));
    const v = fade * (0.62 * body + 0.24 * body2 + 0.30 * trans);
    channel[i] = v; peak = Math.max(peak, Math.abs(v));
  }
  for (let i = 0; i < length; i += 1) channel[i] /= peak;   // normalise to 1.0
  return buffer;
}
```
Constructor (`metronome.ts:52-55`): frequencies → **2000Hz normal / 3150Hz accent** (ISO 226: ear is ~6 dB more sensitive at 3150Hz than 1250Hz, and guitar energy falls off above ~3kHz). `this.output` gain `0.75 → 1.0`; add per-click trim gains **0.62 normal / 1.00 accent** and connect `scheduleTick` (`:139`) to `accent ? this.accentGain : this.normalGain`.

Result: normal click 100ms-RMS **−19.2 dBFS** (from −27.8), plus ~6 dB psychoacoustic → **≈+13-15 dB perceived**. No clipping.

⚠️ **Do not just multiply the existing constants.** That clips the accent (0.68 × 0.75 × 2 = 1.02) and buys only ~3 dB, because the deficit is envelope and spectrum, not static gain.

## 6. CONFIRMED · Ear-training tone: E2 has literally zero audible energy, and it doesn't sound like a guitar

`referenceTone.ts:63, 69-84`: four `sine` oscillators at exactly f0×1,2,3,4, amplitudes `[1, 0.36, 0.18, 0.08]`, **all sharing one identical envelope**, no filter, no inharmonicity, no pick noise.

Three separate failures:
- **(a) Static spectrum** — all partials decay at the same rate. Real strings' upper partials die 3-5× faster; that decay-tilt *is* the plucked-string cue. Constant spectrum = organ "boop". The UI literally labels it "Synthetic correct note."
- **(b) Envelope collapses** — −20 dB below body at **t≈285ms** despite a 0.65–0.8s nominal length. `EarTrainingPage.tsx:149-150` then waits 900ms, so there's ~560ms of dead silence perceived as "it was a blip."
- **(c) Low notes are inaudible.** Measured energy above 400Hz (roughly a laptop speaker's floor):

| Note | partials | energy ≥400Hz |
|---|---|---|
| **E2 (open 6th)** | 82, 165, 247, 330 Hz | **−240 dBFS — nothing** |
| A2 | 110, 220, 330, 440 | −45.3 dBFS |
| E4 (open 1st) | 330, 659, 989, 1319 | −31.1 dBFS |

`EarTrainingPage.tsx:29-30` defaults to frets 0–5 across all six strings, so **roughly half the questions are silent on a laptop.** Raising master volume alone will not fix this.

**Fix — additive harmonic (recommended; no assets, no architecture change):**
```ts
const H = [1.00, 0.68, 0.42, 0.30, 0.20, 0.14, 0.10, 0.07, 0.05, 0.04]; // sum = 3.000
const B = 5e-5;                  // inharmonicity — kills the "organ" sound
const FUNDAMENTAL_GAIN = 0.25;   // was 0.18
const T60_1 = 2.6;

for (let k = 1; k <= H.length; k += 1) {
  const fk = k * f0 * Math.sqrt(1 + B * k * k);
  if (fk > 0.45 * ctx.sampleRate) break;              // anti-alias guard
  const osc = new OscillatorNode(ctx, { type: 'sine', frequency: fk });
  const g   = new GainNode(ctx, { gain: 0 });
  const peak = FUNDAMENTAL_GAIN * H[k - 1];
  const t60  = T60_1 / Math.pow(k, 0.55);             // upper partials die faster
  g.gain.setValueAtTime(0, startAt);
  g.gain.linearRampToValueAtTime(peak, startAt + 0.004);   // linear: expRamp can't start at 0
  g.gain.setTargetAtTime(0, startAt + 0.004, t60 / 6.9);
  osc.connect(g).connect(toneBus);
  osc.start(startAt); osc.stop(startAt + duration + 0.05);
  osc.addEventListener('ended', () => { osc.disconnect(); g.disconnect(); });
}
// tracking lowpass on the shared bus — biggest "sounds like a string" cue after per-harmonic decay
const lp = new BiquadFilterNode(ctx, { type:'lowpass', Q:0.7, frequency: Math.max(3500, 6*f0) });
lp.frequency.setValueAtTime(Math.max(3500, 6*f0), startAt);
lp.frequency.exponentialRampToValueAtTime(Math.max(700, 2*f0), startAt + 1.2);
// 6ms bandpassed noise pick transient at ~2500Hz, gain 0.15 * FUNDAMENTAL_GAIN, into lp
```
Also: `referenceTone.ts:57` duration `0.65 → 1.8`; `EarTrainingPage.tsx:149` `0.8 → 2.0`; `:150` timer `900 → 2200`.

Result: t=300ms goes from −38.8 dBFS to **≈−14 dBFS (+24 dB)**, and E2 gains partials at 412/494/577/659/741/824 Hz that a laptop can actually reproduce.

⚠️ **A native-node Karplus-Strong will not work here** — a `DelayNode` in a feedback cycle is forced to a 128-sample minimum (2.67ms @48k), capping f0 at 375Hz; you need up to E6=1319Hz. If you want K-S, render offline into a cached `AudioBuffer` per MIDI note (~0.46MB/note, LRU ~12 notes ≈ 5.5MB, ~1.2ms render).

⚠️ `ARCHITECTURE.md:120` currently documents the plain tone as *intentional* ("not a sampled guitar"). **Update that line** or the next reader will revert this.

## 7. CONFIRMED · Nothing scrolls — the app clips its own controls off-screen

`global.css:63-69` (`html, body, #root`), `app.css:1` (`.app-layout`, `height:100dvh`), `app.css:12` (`.app-main`), `app.css:13` (`.page`) all set `overflow: hidden`. There is no scroll anywhere in the app.

**Reproduced live at 800×450 on `/learn`:** `Start listening`, `Replay target`, `Previous note`, `Manual next`, the metronome toggle, tempo, `Restart`, and `Play demonstration` were **all positioned below the viewport and unreachable**, with no scrollbar possible. On `/today` I measured plan rows rendering **23px tall containing 47px of content — text physically overlapping.**

**This may be why the mic "never worked" for you: the button can be off-screen.**

**Fix:** replace `overflow: hidden` with `overflow-y: auto` on `.page` and `.app-main`; keep `min-height: 0` on flex/grid children so they can shrink; never let a grid track squash below content without a scroll container.

## 8. CONFIRMED · No mobile layout; content clipped mid-word

`app.css:1` hardcodes `padding-left: 184px`. Breakpoints exist only at 1100px and 900px — **nothing below 900px.** At 375px the sidebar is 132px = **34% of the screen**. Live screenshot showed "Feedb…", "Sho…", "Microphone access was de…" all clipped with no scroll. `tuner.css:51` keeps a `minmax(240px, …)` column at ≤900px — 240px alone exceeds the 222px available.

**Fix:**
```css
@media (max-width: 720px) {
  .app-layout { padding-left: 0; padding-bottom: 64px; }
  .app-sidebar { inset: auto 0 0 0; flex-direction: row; width: 100%; height: 64px;
                 padding: 0; border-right: 0; border-top: 1px solid var(--wire); }
  .brand, .settings-link { display: none; }
  .main-nav { display: flex; flex: 1; }
  .nav-link { flex: 1; justify-content: center; min-height: 64px; padding: 0; font-size: 0.9rem; }
  .app-main { padding: 16px 12px; }
  .page.tuner-page, .today-director, .library-workspace,
  .focus-choice-stage, .focus-active-stage, .settings-layout { grid-template-columns: 1fr; }
}
@media (max-width: 900px) and (orientation: landscape) {
  .app-layout { padding: 0 0 0 72px; }
  .app-sidebar { inset: 0 auto 0 0; flex-direction: column; width: 72px; height: 100%;
                 border-right: 1px solid var(--wire); border-top: 0; }
  .nav-link { min-height: 52px; font-size: 0.8rem; }
  .page-heading p, .eyebrow { display: none; }
}
```

## 9. CONFIRMED · The fretboard's text renders at 2.4–12.5px. It never reaches 14px anywhere.

`Fretboard.tsx:42-43` fixes `WIDTH=1200; HEIGHT=304` with `preserveAspectRatio` (`:135`), so CSS font sizes are **SVG user units** multiplied by a render scale always < 1.

**Measured live on `/learn` at 1280×800:** viewBox 1200×304 rendered at 998×145, **scale 0.832** → `tuningLabel` 15u = **12.5px**, `fretNumber` 13u = **10.8px**, `markerText` 13u = **10.8px**. And that is the *best* case:

| Context | Scale | marker text | interval |
|---|---|---|---|
| Desktop (`practice.css:20` caps 205px) | 0.674 | 8.8px | 6.1px |
| Any laptop ≤800px tall (`practice.css:101` caps 100px) | 0.329 | **4.3px** | **3.0px** |
| Rhythm ≤800h (`rhythm.css:22` caps 76px) | 0.250 | **3.3px** | **2.3px** |
| Phone 390w (no breakpoint) | 0.185 | **2.4px** | **1.7px** |

A 1366×768 laptop and every landscape phone hit the `max-height: 800px` row — exactly the "phone propped sideways" posture.

**Fix (both halves required):**
```css
/* Fretboard.module.css:42-59, 76-91 */
.fretNumber { font-size: 18px; font-weight: 700; }
.openLabel  { font-size: 15px; }
.tuningLabel{ font-size: 22px; font-weight: 700; }
.markerText { font-size: 20px; font-weight: 800; }
.noteName   { font-size: 18px; }
.interval   { font-size: 13px; }
```
`Fretboard.tsx:261-262`: discs `r={state==='current' ? 26 : 22}` (was 21:18), root ring `r={... 21 : 17}`.
Raise the height caps forcing the scale down: `practice.css:20` → `flex: 1 1 260px; min-height: 240px; max-height: 340px`; `practice.css:74` → `min-height:200px; max-height:260px`; `practice.css:101` → `min-height:190px; max-height:230px`; same for `learn.css:10,42,66` and `ear.css:20,42,61`. `rhythm.css:22` (76px) should not render a fretboard at all.

**Also:** `WIDTH` is 1200 regardless of how many frets are shown. Make it `320 + 74 * fretCount` and pass `endFret={startFret + 5}` under 700px wide — on a 390px phone that takes scale from **0.185 → ~0.62**, a 3.3× legibility gain for free.

## 10. CONFIRMED · During practice the fretboard never shows right or wrong

`PracticePage.tsx:745-753` maps every step to only `'current' | 'next' | 'default'`. The `correct`, `wrong`, `uncertain` states exist in `FretMarkerState` (`Fretboard.tsx:5-12`) and are **fully styled** (`Fretboard.module.css:100-168`) — and never used. The only feedback while playing is `.playing-stats` at `0.78rem`=12.5px, dropping to **0.68rem=10.9px** at ≤900px (`practice.css:80`).

**Fix:** feed the last attempt result into `boardPositions` so the just-played dot flashes `correct`/`wrong` for ~400ms. The CSS is already written; this is ~3 lines of TSX. **Highest value-per-line change in the whole audit.**

---

# P1 — Major

## 11. CONFIRMED · Alt-tab kills the mic permanently

`audioEngine.ts:288-292` — `handleVisibilityChange` has only `if (document.hidden) pause()`. **No `else`, no resume.** `AudioEngine.resume()` is called only from `LearnPage.tsx:185/231` and `PracticePage.tsx:626-627`. So on Tuner, Rhythm, Ear Training and FocusSession, one alt-tab suspends the context forever with almost no UI signal. `PracticePage.tsx:686-692` adds a *second* visibility pause, also with no resume.

**Fix:** `else if (this.snapshot.state === 'paused') void this.resume();` — or don't auto-pause capture at all, and pause only the metronome/timer.

## 12. CONFIRMED · Any transient fault bricks audio for the session

`audioEngine.ts:265-271` — `handleFault` suspends the context with **no recovery path**. Combined with `microphone.ts:210-222` raising `device-muted` after only **1000ms** of `track.muted`, a routine self-healing blip (another app grabbing the mic, AirPods profile switch, macOS interruption) permanently kills audio and force-ends the round (`PracticePage.tsx:664-669`).

**Fix:** mute timeout 1000 → 3000ms; treat `device-muted`/`device-ended` as recoverable with one automatic `startMicrophone` retry; don't suspend for recoverable faults.

## 13. CONFIRMED · Calibration is load-bearing but optional and hidden

`calibration.ts:23` `gateDb = clamp(noiseFloorDb + 10, -60, -24)` — the +10 headroom is exactly what makes item 2's arithmetic work. But it only runs from a "Calibrate input" button on the **orphaned Tuner page** (`TunerPage.tsx:201`), and `TunerPage.tsx:86` / `SettingsPage.tsx:45` fall back to the hardcoded `-50`. A user who never finds the Tuner is permanently and silently stuck.

**Fix:** run a 1.5s noise-floor measurement automatically on first successful `startMicrophone` per device and persist it. Change the clamp to `clamp(noiseFloorDb + 8, -70, -35)` (the `-24` upper clamp is unreachable for a laptop-mic guitar). Change both `?? -50` fallbacks to `?? -62`.

## 14. CONFIRMED · The Tuner is completely unreachable

`/practice/tuner` exists (`App.tsx:46`), `routeLabel` handles `kind === 'tuner'` (`FocusSessionPage.tsx:64`), `models.ts:228` has the activity kind, `backup.ts:27` accepts it — but there is **no nav item and zero inbound links in `src/`**. Meanwhile `README.md:32` says "Open Practice → Tuner" (that menu does not exist) and `SettingsPage.tsx:52` tells you to calibrate there.

It is also the **best-built page in the app** (level meter, confidence, needle, calibration) and it owns the calibration that gates all scoring quality.

**Fix:** add `{ to: '/practice/tuner', label: 'Tune' }` to `navItems` (`AppShell.tsx:7-14`), add a "Tune first" button to the Today header, and add a `kind:'tuner'` warm-up option in `sessionPlan.ts:125-152` (the union member and label already exist as dead code).

## 15. CONFIRMED · Route-based session activities never start the session clock

`FocusSessionPage.tsx:366` renders "Begin activity" only when `!selected.route || selected.tutorialUrl`. For `learn-scale`, `practice-scale`, `rhythm`, routed `ear-find`, the user gets a bare navigation link; the block stays `ready` and the session `planning` while they play. The clock only starts on an incidental side effect — a correct detected note (`LearnPage.tsx:136`), first non-count-in beat (`PracticePage.tsx:502`), or "Play reference" (`EarTrainingPage.tsx:135`). **With item 1 broken, that means it often never starts at all.**

**Fix:** call `beginBlockActivity(block.blockId)` in the Link's `onClick` at `FocusSessionPage.tsx:365`, and render a compact "Guided: step 2 of 4 · 8 min left · Back to session" bar on each destination page.

## 16. CONFIRMED · Metronome accent lands on the wrong beat

`metronome.ts:134` — `beat` is the **absolute** tick index *including count-in*, and `beatsPerBar` is never passed by any caller (always defaults to 4). With `countInBeats = 2` (user-editable 0-8 at `PracticePage.tsx:811`), musical beat 1 is absolute beat 2, but accents fire on 0, 4, 8… → **the downbeat accent lands on beat 3 of every bar for the entire round.** Only 0, 4, 8 are correct.

**Fix:**
```ts
const musicalBeat = beat - this.options.countInBeats;
const accent = subdivision === 0 &&
  ((musicalBeat % this.options.beatsPerBar) + this.options.beatsPerBar)
    % this.options.beatsPerBar === 0;
```
Also plumb `beatsPerBar` through from callers — it's validated (`metronome.ts:216-218`) but dead.

## 17. CONFIRMED · Scheduler machine-guns after a stall

`metronome.ts:112-125` — no late detection. If the main thread stalls >100ms (GC, heavy `Fretboard` re-render, throttled tab), overdue ticks are scheduled with a **past** `atContextTime` and per spec fire **immediately** — a burst of catch-up clicks that also corrupts `slots[].expectedTime` (`PracticePage.tsx:490-492`). At 200 BPM × 4 subdivisions the 100ms horizon holds only 1.3 ticks.

**Fix:**
```ts
const now = this.context.currentTime;
if (this.nextTickTime < now - 0.05) {
  const step = 60 / this.options.bpm / this.options.notesPerBeat;
  const missed = Math.ceil((now - this.nextTickTime) / step);
  this.nextTick += missed;
  this.nextTickTime += missed * step;
}
const horizon = now + this.scheduleAheadSeconds;
```
Also `scheduleAheadSeconds` `0.1 → 0.25` (`metronome.ts:46`).

## 18. CONFIRMED · Calibrated users cannot restore their own backup

`backup.ts:131` declares `noiseFloorRms: z.number().nonnegative()`, but `TunerPage.tsx:146` writes `result.noiseFloorDb` — a **negative** dBFS value. Zod rejects it, so restore fails outright for anyone who has calibrated. Field is also misnamed (`Rms` holds dB).

**Fix:** drop `.nonnegative()`; rename to `noiseFloorDb` with a migration.

**Related CONFIRMED:** `TunerPage.tsx:84-85` picks the newest calibration row by `measuredAt` across *both* the tuner record and the latency record (`SettingsPage.tsx:75`), so running latency calibration after input calibration overwrites the derived gate with `settings.inputLevelThreshold ?? -50`.

## 19. CONFIRMED · Stale device IDs hard-fail

`microphone.ts:67-69` uses `deviceId: { exact: options.deviceId }`. Device IDs rotate when site data is cleared or the device set changes; a stale persisted ID throws `OverconstrainedError` and the mic never opens.

**Fix:** use `{ ideal: ... }`, or catch `OverconstrainedError` and retry once without the constraint.

## 20. CONFIRMED · Silent/hanging startup failures

1. `microphone.ts:59-62` — `addModule` is **unguarded**. On failure it rejects into `audioEngine.ts:107-112`, which sets `state:"faulted"` **without setting `fault`**, so `TunerPage.tsx:183`'s error banner (conditional on `audio.fault`) never renders.
2. `audioEngine.ts:208-226` — the worker-ready promise **can never reject**. `worker.onerror` (`:213-220`) calls `handleFault` but never rejects `ready`, so `await ready` at `:226` **hangs forever** on "Waiting for permission…".
3. `microphone.ts:10` — `loadedContexts` is marked *before* verifying the processor registered; a partial failure is never retried.

**Live-verified:** clicking "Start listening" with permission denied produced **no state change and no console output** — the error text exists (`microphone.ts:266`) but never surfaced.

**Fix:** try/catch `addModule` emitting a `worklet-failed` fault; `Promise.race` the worker-ready with a 5s timeout and reject on `onerror`; synthesise a fault object in `startMicrophone`'s catch when the error isn't an `AudioInputError`.

*(Ruled out: I fetched the dev-served worklet and confirmed Vite injects `import "/node_modules/vite/dist/client/env.mjs"` as line 1 — but `addModule` and node construction both succeed in Chromium. Not a defect; still worth a try/catch for Safari.)*

## 21. CONFIRMED · Every structural line in the app fails 3:1

All borders are `color-mix(... var(--wire) N%, transparent)`. Composited over `--sheet`:

| Usage | file:line | Light | Dark |
|---|---|---|---|
| `.surface` card border | `app.css:18` | **1.54:1** | 1.65:1 |
| `.divider` | `app.css:54` | **1.42:1** | 1.52:1 |
| inputs/selects | `app.css:39` | 2.49:1 | 2.81:1 |
| `.button.secondary` | `app.css:28` | 2.34:1 | 2.65:1 |
| `.library-row` rule | `library.css:8` | **1.27:1** | 1.32:1 |
| sidebar rule | `app.css:2` | **1.40:1** | 1.53:1 |

Compounding: `--sheet` #ffffff on `--room` #f4f5f3 = **1.09:1**. Cards separate by neither fill nor border. **This is the "flat wall" — body text contrast is actually fine (`--muted` = 5.69:1).**

**Fix:** `--wire` (#7b8785) already passes at 3.72:1. The bug is alpha dilution.
```css
:root { --rule: var(--wire); --rule-soft: color-mix(in srgb, var(--wire) 62%, transparent); }
```
Use `var(--rule)` undiluted for card borders, sidebar rule, dividers, all form/button outlines (`app.css:2,18,28,33,39,46,54`). Widen surface separation: light `--room: #e6e9e6` (→1.22:1); dark `--sheet: #222d2f`, `--recess: #2b393b` (→1.28:1).

## 22. CONFIRMED · Fretboard landmarks are invisible

Against `--recess`: inlays (`Fretboard.module.css:39`) **1.35:1**, fret wires (`:29`) **2.22:1**, board vs card (`:18`) **1.18:1**, `previous` disc (`:137`) **1.00:1** (fill equals the board). Worse, `Fretboard.tsx:151-170` paints inlays **before** strings and markers, so they're overprinted and erased.

Inlays are how a guitarist finds fret 7 without looking. **Fix:**
```css
.board    { fill: var(--board, #dbe2e1); stroke: var(--wire); stroke-width: 1.5; }
.inlay    { fill: #7b8785; }            /* dark: #6e7b79 */
.fretWire { stroke: #6f7c7a; stroke-width: 2; }   /* dark: #828f8d */
.nut      { stroke-width: 8; }
```
Move the inlay `<g>` after the fret wires, inset vertically so dots don't cover them. `previous` → `fill: var(--recess); stroke: var(--positive); stroke-width: 3`.

## 23. CONFIRMED · Inverted hierarchy on the Practice player

`practice.css:13` `grid-template-columns: 1fr 1fr` puts a **120px** timer (`TimerDisplay.module.css:36`) beside the **43px** note you're supposed to play (`practice.css:17`). The countdown is **2.8× larger than the note.** Label is 12.2px (`practice.css:16`).

**Fix:** `grid-template-columns: 1fr 2fr`; `.now-next strong { font-size: clamp(3.2rem, 7vw, 5.5rem) }`; `.now-next span { font-size: 0.95rem }`; timer → `size="regular"`.

## 24. CONFIRMED · Touch targets shrink exactly where they must grow

Every control drops to **34–42px** under `max-width:900px` and `max-height:800px` — the guitar-holding posture. Worst: `focusSession.css:294-295` **34px**; `journal.css:6,31`/`library.css:51`/`today.css:174` **36px**; `app.css:59`, `focusSession.css:184,201` **38px**; `ear.css:38,56` 44→**40px**; `learn.css:17` tempo slider **24px**. Nothing hits 44×44.

**Fix:** delete those overrides and add one global floor:
```css
@media (pointer: coarse), (max-width: 900px) {
  .button, .icon-button, input, select, textarea,
  .radio-choice span, [role='tab'], summary { min-height: 48px; }
  .playback-speed input[type='range'] { min-height: 44px; }
}
```
Recover the space by cutting decorative headers (item 26), not controls.

## 25. CONFIRMED · Type below 14px, inventory

`:root` has no font-size so 1rem = 16px. Severe (<12px): `tuner.css:37` **9.6px**, `journal.css:72` / `practice.css:80` **10.9px** (live pitch/timing counts while playing), `app.css:96` / `journal.css:52` / `practice.css:107` **11.2px**, `tuner.css:35` **11.5px** (string numbers), `today.css:132,177` 11.8px. Broad 12–13.9px: `app.css:17` `.eyebrow` **12.2px** — *the mode indicator on every page*; `learn.css:45,51` 12.5px button labels; `StatusBadge`/`TabStrip`/`AudioLevelMeter`/`PracticeRail` all 13px; ~30 more at 0.8–0.86rem.

**Fix:** add `:root { font-size: 17px }` (lifts every rem 6%), raise offenders to `0.875rem` minimum, delete `tuner.css:37`, `journal.css:72`, `practice.css:80/107`, `app.css:96`.

*(Hero numbers are correctly sized — tuner note 112px, timer up to 120px, score 4.8rem. The problem is everything that explains them.)*

## 26. CONFIRMED · Every page's largest element is decorative copy

`app.css:15` + `global.css:79` — `page-heading h1` up to **41.6px** for "Settle the strings." / "One clear note at a time." / "Hear it. Then find it." Consequences: on **Learn** the target note (`learn.css:7`, 42.4px) is the *same size* as the decoration; on **Ear Training** the prompt (`ear.css:18`, 32px) is **smaller**; on **Today** the biggest element is the duration you already picked (up to 118px) while "Start practice" is a 46px button.

**Fix:** on mic/play pages shrink `h1` to `1.5rem`, delete the `<p>` under 900px/800px-tall, reallocate ~110px to the fretboard. `.today-start { min-height: 64px; font-size: 1.2rem; }`.

## 27. CONFIRMED · Dark-mode storage warning is unreadable

`app.css:61` — white on `--danger` #f08f99 (light pink in dark mode) = **2.31:1**. This is the one banner you must be able to read. **Fix:** `color: var(--room)` → 7.84:1 dark, 6.2:1 light. Also `left: 184px` is hardcoded — use `var(--sidebar-w, 184px)`.

## 28. CONFIRMED · `theme-color` is light-only

`index.html:6` — a near-white browser chrome bar above a `#111718` app in a dim room.
```html
<meta name="theme-color" content="#f4f5f3" media="(prefers-color-scheme: light)" />
<meta name="theme-color" content="#111718" media="(prefers-color-scheme: dark)" />
```

## 29. CONFIRMED · Ear Training renders an empty fretboard; two mic pages have no mic indicator

`EarTrainingPage.tsx:192-201` — in `find-note` mode `boardPositions` is `[]`, so `:215` renders a blank neck for the whole exercise. `AudioLevelMeter` appears only on Tuner/Learn/Practice — **Ear Training and Rhythm have none**, and on Learn it's inside a `<details>` that is `display:none` at ≤900px and ≤800px tall, so **on every laptop and phone the Learn page gives no way to know the mic is live.**

**Fix:** persistent 16px dot + "LIVE" at 1rem in the page header of every mic page. Render candidate string rows as `state:'default'` in find-note mode.

## 30. CONFIRMED · Rhythm's beat indicator never advances

`rhythm.css:5-6` draws four 18px circles but only `span:first-child` responds to `.active`; `RhythmWarmupPage.tsx:152` toggles a boolean without tracking beat position. On a page called "Meet the beat cleanly," you cannot tell which beat you're on.

**Fix:** track `beat.tick % 4`, apply `.active` to `span:nth-child(n)`, and size up: `44px`, `border-width: 3px`, `.active { transform: scale(1.3) }`, distinct `.downbeat.active` in `--positive`.

## 31. CONFIRMED · Tertiary buttons look like plain text

`app.css:29` — no border, no underline, same colour as body copy. "End round", "Manual next", "Restart", "Discard round", "Adjust plan" all render as ordinary text. **Fix:** `border-color: var(--rule); color: var(--accent); font-weight: 700`.

## 32. CONFIRMED · Focus rings clipped

`library.css:6` `overflow-x: hidden` + `.library-row { width: 100% }` cuts the ring's left/right edges on every row. Same on `overflow:hidden` panels in `app.css:12-13`, `practice.css:1`, `tuner.css:3`, `ear.css:3`, `learn.css:2`. `settings.css:5` gets it right (`padding: 1px 10px 1px 1px`). **Fix:** apply that padding, or use `box-shadow: 0 0 0 3px var(--focus); outline: none`.

---

# P2 — Journey & IA

## 33. Navigation defects

- **Orphans:** `/practice/tuner` (item 14). `/practice/rhythm` reachable only via one of three randomly-encountered warm-up cards.
- **Dead end:** `/library` reached as the fallback music activity (`sessionPlan.ts:188-196`) but `LibraryPage.tsx:116` never calls `beginBlockActivity` — the block's clock can never start.
- **No exit:** `/learn` and `/ear-training` have no in-page way back during a guided session; only a 160px strip (`app.css:55`).
- **Hijack:** `AppShell.tsx:39-47` force-navigates to `/session/:id` on status change — it can yank you away mid-click. Gate it or replace with a non-blocking toast.
- **Bad match:** `NavLink` uses `startsWith` (`router.tsx:87`), so `/practice/xyz` shows Today content with "Practice" highlighted.
- Unknown paths silently render Today.

## 34. Click-count to actually playing

Guided best case: **3 clicks, 1 real decision** (target for a practice app is 1). Route-based activity: **5 clicks + a cold, unexplained OS mic prompt** before one second counts. Standalone Practice puts **8 selects/inputs + 2 radio fieldsets** ahead of the CTA (`PracticePage.tsx:797-808`). **Tuning your guitar first — what every guitarist does — is impossible via the UI.**

## 35. Zero onboarding

`grep onboard|welcome|firstRun|tour` over `src/` returns nothing; `defaults.ts:30-43` has no first-run flag. First screen is a duration/routine configurator; the first mic prompt fires cold from "Start listening".

**Fix:** 3-step first run — (1) mic check with "Fretline listens live and never records", (2) 6s calibration reusing `TunerPage.tsx:125-154`, (3) tune to standard. Persist `onboardedAt`.

## 36. The plan you edit is not the plan that runs

The dialog exposes **5** buckets (`defaults.ts:21-27`, `TodayPage.tsx:206-215`) but `buildDirectedSessionBlocks` (`sessionPlan.ts:50-63`) silently merges Riff+Song into "Musical focus" and moves Ear training from position 3 to **last**. Dragging the ear-training slider adjusts a block that runs elsewhere under a different name. Also song time is logged as riff time (category hardcoded `'riff'`, `sessionPlan.ts:60`).

**Fix:** make the routine model 4 blocks matching `SessionBlockRole`; delete the merge.

## 37. Vocabulary chaos

Two label sets for the same four blocks on one screen (`TodayPage.tsx:162` vs `sessionPlan.ts:10-23`). Four names for one concept: "Session plan" / "Guided session" / "Guided practice session" / "**Directed** practice session" (`JournalPage.tsx:48`). `PracticeRail` means two unrelated things (time allocation on Today, pitch/timing accuracy on Practice).

**Fix:** "Practice session" everywhere; one label source; rename one of the two rails. Plain-language swaps: "Recall & finish"→"Cool down", "Musical focus"→"Play a song", "Scale work"→"Scales", "1–2–3–4 spider reset"→"Finger warm-up (1-2-3-4)".

## 38. Progress is invisible

`EarTrainingPage.tsx:76` writes `db.earTrainingAttempts`; **no page ever reads it** (only `backup.ts`). The on-screen "Session so far" is React state that vanishes on reload. `journalInsights.ts:103-117` has no consecutive-day streak. `suggestTempo` (`scoring.ts:174-185`) is the only forward-looking intelligence and appears only on the Practice set-summary — Today never uses it.

**Fix:** add `currentStreakDays`; surface streak + `suggestTempo` on Today ("Yesterday you hit 92% at 70 BPM — try 75"); add an ear-training panel to Journal.

## 39. Proposed IA — 7 sections → 4 + tuner + settings

| Now | Proposed | Why |
|---|---|---|
| Today | **Play** | One button. Decide duration/routine for the user. Show streak + one suggestion. |
| Learn + Practice + rhythm | **merge → Practice** | They are the *same activity* — same `Exercise` from the same `ExerciseSelection` (`LearnPage.tsx:49` / `catalog.ts:83`), same `Fretboard`+`TabStrip`, same mic. Only difference is metronome-on and scoring-on. That's a toggle, not two pages. Kills ~400 lines of duplicated selector JSX (`LearnPage.tsx:284-330` ≈ `PracticePage.tsx:797-804`). |
| `/practice/tuner` | **promote → Tune** | First thing a guitarist does; currently unreachable; owns calibration. |
| Ear Training | **fold into Practice as a mode** | It's an exercise, not a section. |
| Riffs & Songs | **keep, rename → Songs** | |
| Journal | **keep, rename → Progress** | "Journal" implies you must write; it's 90% automatic charts. |
| `/session/:id` | **stop full-screening it** (`App.tsx:55-63`) | Chrome flickers between two shells mid-session. |

---

# P3 — The "learn a riff or song" section

**Headline: there is no riff-learning feature. It is over-complicated *and* empty.**

- `/learn` contains **no riffs or songs** — it's a scale/triad/CAGED note drill. `catalog.ts:41-49` is the whole content universe: 7 abstract theory shapes.
- `/library` (nav label "Riffs & Songs") holds **no music data**. `LibraryItem` (`models.ts:337-357`) has **no notes, no tab, no MIDI, no timings** — title, artist, YouTube URL. It says so itself: *"This area never listens to or scores your playing"* (`LibraryPage.tsx:299`). Confirmed live: a bookmark manager with a raw URL textbox, "Verified 8/1/2026", and a manual minutes stopwatch.

**Flow today: 9 steps, 0 notes shown, 0 audio, 0 tab.** Step 5 leaves the app for YouTube; steps 7-9 are typing in how long you practised.

## 40. Complexity inventory — 49 concepts, 64 controls, 28 `useState`

32 of the 49 are app jargon a guitarist would not recognise. Worst offenders: Block/Boundary/Segment/Role (four names for one thing), Phase (5) × Session status (6) × Activity kind (9) all surfaced as UI, a **6-value status ladder** (`models.ts:318`) applied *per song and per section* (so Californication has a 7-dimensional hand-entered progress model), "arrangement scope", "Verified 01/08/2026", "Record unassessed playing", "Enter semitone intervals from the root". **"Step N of M" means the note number on Learn and the block number on FocusSession — one screen apart.**

## 41. What's missing (table stakes)

`TabStrip.tsx:63-88` **is** a real tab renderer and is decent — but it's only fed `ExerciseStep[]` from scale generators (`LearnPage.tsx:355`, `PracticePage.tsx:820`), never a riff.

❌ Tab for a riff · ❌ rhythm/durations (one equal-width column per note — *Smoke on the Water is entirely rhythm*) · ❌ bends/slides/hammer-ons (described in prose at `librarySeeds.ts:93,177` with no way to notate) · ❌ chords/power chords (one `stringIndex` per step) · ❌ **loop a section** · ❌ slow-down for riffs · ❌ play-along · ❌ chord diagrams · ❌ difficulty ramp · ❌ **add your own riff** (`LibraryPage.tsx:170-177` requires title AND artist AND a valid URL, and there's nowhere to enter notes)

**The single missing primitive is `beat`.** `ExerciseStep` (`models.ts:55-68`) has 11 fields and not one is time. That is precisely why nothing can loop, slow down, or play along.

## 42. Redesign — 4 steps, 1 screen

```
Pick riff → See tab → Hear it → Loop it slow → Speed up → Done
```
Four controls: **Play · Speed · Loop · Next.**

```ts
interface Riff { id: string; title: string; artist?: string; bpm: number; notes: RiffNote[]; }
interface RiffNote {
  stringNumber: 1|2|3|4|5|6; fret: number;
  beat: number; durationBeats: number;        // ← the missing primitive
  technique?: 'slide'|'bend'|'hammer'|'pull'|'mute';
}
```
Reuse: `TabStrip.tsx:63-88` (position columns by `beat`, allow multiple notes per column), `fretboard.ts`/`notes.ts` unchanged, `referenceTone.playSequence` with per-note start/duration, **drive playback from `metronome.ts`'s existing lookahead clock instead of `LearnPage.tsx:212`'s open-loop `setTimeout` array**. Loop = clamp to `[startBeat, endBeat]`. Speed = multiply `60/bpm`. Both are two-line changes *once notes carry beats* — impossible today at any cost.

## 43. ⚠️ Licensing — the risk appears when you do the obvious right thing

All 20 seeds are **in-copyright commercial recordings** (Smoke on the Water, Enter Sandman, Seven Nation Army…). Zero public domain. Current exposure is **low and defensible** — `RESEARCH.md:322` is correct: no embedded tabs, original prose, deep links to public YouTube.

**But tab of a copyrighted composition is a derivative work.** This is what killed OLGA and forced Ultimate-Guitar into MPA/NMP licensing. **You cannot ship note data for these 20 songs without licences.**

Options, in order: (1) **ship 20-30 original riffs in the style of each entry** — same skills, no licence, you control the difficulty ramp; the `skills` arrays in `librarySeeds.ts` are a ready-made curriculum spine. (2) Public-domain melodies — legal but weak for electric guitar. (3) **User-entered tab (click a fret to add a note)** — removes you from the copyright chain entirely and fixes the hard blocker at `LibraryPage.tsx:170-177`. **Build (3) regardless** — cheapest item on the list and the one that makes the app yours instead of a YouTube launcher. Keep the 20 links as an optional "Watch a lesson" row.

## 44. CUT list — ~1,400 lines out, ~400 in

**Tier 1 (now, no replacement):** largest-remainder apportionment + tie-priority table + rebalancing loops to split 30 min into 4 chunks (`allocation.ts:16-69` + 108-line test) → a fixed 25/25/35/15 constant · boundary % adjuster UI (`TodayPage.tsx:187-224`) · `SongSection.status`/`.minutesPractised` (`models.ts:329-335`) · status ladder 6→3 · `verifiedAt`/`verificationMethod` + its UI (`models.ts:325-326`, `LibraryPage.tsx:341`) · clipboard `execCommand` fallback for a URL that's already in a selectable input two lines below (`LibraryPage.tsx:92-113`) · `learnProgress` persistence — 2 effects + IndexedDB + 250ms debounce + clamping to resume your position in a 12-note scale (`LearnPage.tsx:87-110`) · hardcoded `librarySeedItems.length !== 20` invariant (`contentValidation.ts:229`) · "Record unassessed playing" (`LibraryPage.tsx:370-378`) · `'lick'` type (zero items ship).

**Tier 2 (after redesign):** `SessionActivitySelection` + `SessionExercisePreset` — a 19-field persisted IPC protocol between two routes of the same SPA (`models.ts:238-263`) → link directly · `'ready'` phase → go choosing→active · dual `category`/`role` taxonomy · `PracticeRoundCheckpoint` (20 fields + `schemaVersion`) for a one-minute scale run · **per-note `AudioContext` churn** (`LearnPage.tsx:31-41, 205-218`) — the app already owns an `AudioEngine`; this forces a mic teardown around playback · custom-scale interval-string dialog · derived-field validation (`contentValidation.ts:65-77` — ~2,000 of the 6,000+ checks verify a pure function is still pure) · `verify-links.ts` (127 lines, concurrency-4 pool, **couples CI to 20 third-party YouTube channel names**) · merge `LearnPage` into `PracticePage`.

---

# Evaluated as a guitar-learning platform

**Does well — protect these:** genuinely excellent song *selection* (canonical beginner riff list) · session checkpointing + paused recovery (`AppProvider.tsx:207-215`) and the four-way round-recovery screen (`PracticePage.tsx:702-741`) are best-in-class · local-first/private-by-default, no account, no recording · correct `getUserMedia` constraints · correct adaptive frame sizing (`choosePitchFrameSize`: 6 periods @75Hz → 4096 samples = 85ms, 7 periods of low E) · **textbook Chris Wilson lookahead scheduler** (`metronome.ts:110-129`) — sample-accurate, no drift · full light/dark token sets · `prefers-reduced-motion` throughout · skip link, `.sr-only`, `useDialogFocus` on all four dialogs · Atkinson Hyperlegible · empty states on Journal and Library · real tab renderer in `TabStrip`.

**Must improve:** audibility (items 4-6) · detection (1-3) · legibility at arm's length (9, 21-26) · mobile (8) · onboarding (35) · one-click-to-playing (34).

**Must get rid of:** the over-built session-planning apparatus (44) · the two-page Learn/Practice duplication (39) · the 6-value status ladders · YouTube as the pedagogy.

**Must add — the real gaps vs. a useful platform:** ⭐ **riffs with actual note+beat data, loopable and speed-adjustable** (42) — this is the product · ⭐ **volume control** (4) · ⭐ **reachable tuner** (14) · user-entered tab (43) · chord diagrams & power chords · a difficulty ramp and "what next" · streaks (38) · count-in always-on, not behind "advanced".

---

# Suggested order

1. **Item 1** (one line — nothing else about detection matters until this lands)
2. Items 2, 3, 13 together (they interlock)
3. Items 7, 8 (layout clipping — controls are currently unreachable)
4. Items 4, 5, 6 (audio: click redesign → tone envelope/harmonics → master bus → gains, in that order)
5. Items 11, 12, 14, 20 (a working session stops dying)
6. Items 9, 10, 21-26 (legibility)
7. Items 16-19, 27-32 (correctness + polish)
8. Items 33-39 (journey), then 40-44 (the riff rebuild)

---

## Verification gaps to close

- **No test exercises the capture worklet** — add one; item 1 was invisible to a 6,000-check suite.
- `analysis.test.ts:30` asserts `clarity > 0.98` against synthetic tones separated by **digital silence** (`synthetic.ts:212,233`). Add fixtures with a realistic room floor (−45 dBFS) so items 2-3 can't regress.
- A **bug/correctness sweep agent (typecheck, lint, unit tests, React effect leaks, music-theory correctness, dead code) was still running when this was written** — its results are not included here. Re-run that pass.
- `src/audio/synthetic.ts` is a fake **microphone** (dev test-signal source), **not** an output path. Its `gain: 0.002/0.22` values are irrelevant to loudness — **do not "fix" them.**
