# Fretline

Fretline is a calm, local-first desktop guitar-practice app for one player. It turns an available duration into a short guided sequence, teaches fretboard patterns one note at a time, runs metronome practice with monophonic pitch and onset assessment, supports practical ear training, keeps an editable library of riffs, solos and full songs, and records practice in a journal.

There are no accounts, adverts, social features, subscriptions, or cloud backend. Personal practice data stays in the browser's local IndexedDB database. Microphone audio is analysed in memory and is not recorded or saved.

## Requirements

- macOS with a current desktop browser; current Chrome is the primary target and current Safari is the secondary target
- Node.js `20.19+` or `22.12+`
- npm
- An electric guitar audible through a clean amp, or an audio interface selected as the browser input
- Headphones for scored metronome work and ear training

The interface is responsive down to phone-sized browser windows. Native mobile-app packaging is outside this MVP.

## Install and start

From the project folder:

```bash
npm install
npm run dev
```

Open [http://127.0.0.1:5173](http://127.0.0.1:5173). The dev server binds only to the local computer.

`localhost` and `127.0.0.1` are secure contexts for browser microphone APIs. Any deployed copy must be served over HTTPS for microphone and AudioWorklet features to work.

## First guitar setup

1. Open **Tune**, choose your tuning, and select **Start listening**.
2. Allow microphone access in the browser. macOS may separately ask for permission.
3. Select the built-in microphone or an external audio interface.
4. Select **Calibrate input** in the tuner, stay quiet for the first phase, then pluck three normal notes.
5. In **Settings → Audio**, select **Measure guitar response** and play the four requested fretted notes. Apply the suggested pitch tolerance if it feels right.
6. Run latency calibration with the laptop speakers briefly audible, or enter a known correction manually.
7. Start with a clean or lightly amplified guitar sound at a steady, moderate volume.
8. Switch to headphones whenever the app plays a metronome or reference note while listening.

For a guitar amp and built-in MacBook microphone, keep the amp close enough to be clear without clipping the input. Strong distortion, long delay/reverb, room conversation, and speaker bleed all make monophonic detection less reliable. A direct audio interface is usually more repeatable. Fretline does not monitor the microphone back to the speakers, so use the interface's direct-monitor facility if needed.

Standard tuning is E2–A2–D3–G3–B3–E4 and A4 defaults to 440 Hz. Both the selected input and A4 reference are remembered locally.

## How guided time is counted

Today shows the allocated minutes before anything begins. Starting a guided session prepares four clear parts: warm-up, scale work, one musical focus chosen from the riff, solo and full-song library, and ear recall to finish. Choosing an activity and reading its setup do not consume practice time. The clock starts only when the activity begins, can be paused, and stops while the next activity is chosen. Spider warm-ups start with a persistent, adjustable metronome. Routed Ear Training shows the guided clock and returns to the next step automatically when time expires.

An active non-music activity pauses when the tab is hidden. Riff, solo and song time can continue while an external tutorial is open because those activities are deliberately unassessed. Refresh recovery restores active work paused. The final reflection is untimed and asks for three quick 1–5 ratings plus an optional comment; saving it writes the completed session to the Journal dashboard.

## Microphone permissions

Microphone access starts only after an explicit button press. If access fails:

- In Chrome, use the site controls beside the address, allow **Microphone**, then reload.
- In Safari, review the website's microphone permission and reload.
- In macOS, open **System Settings → Privacy & Security → Microphone** and allow the browser.
- If an input is busy or disconnected, close other audio applications or select another device.
- Device names may remain generic until permission has been granted once.

Fretline distinguishes denied permission, missing devices, unavailable devices, failed constraints, disconnection, mute, and audio-processing failures. Practice can fall back to manual progression or an unscored metronome round rather than inventing a result.

## Main commands

```bash
# Development server
npm run dev

# TypeScript project check
npm run typecheck

# ESLint, including accessibility rules
npm run lint

# Unit and component tests
npm test

# Interactive Vitest watch mode
npm run test:watch

# Music-content integrity checks
npm run validate:content

# Verify the 30 external tutorial links (requires internet access)
npm run verify:links

# Browser workflows
npm run test:e2e

# Playwright's interactive test runner
npm run test:e2e:ui

# Production bundle
npm run build
```

Playwright may need its browser binaries on a new machine:

```bash
npx playwright install chromium webkit
```

For the closest local release check, run:

```bash
npm run typecheck
npm run lint
npm test
npm run validate:content
npm run build
```

Also run `npm run test:e2e` before the production build. The Chromium suite covers the primary tuner, Learn, scored Practice, ear-training, library, guided routine, journal, backup/restore, recovery, permission-denial, keyboard, viewport and automated accessibility workflows using isolated browser profiles and explicit development-only synthetic audio. A smaller Playwright WebKit project checks route loading, synthetic tuner analysis, user-gesture reference sound and local settings persistence.

Tutorial-link verification is kept separate because it depends on YouTube being reachable and is expected to change independently of application code.

## Production build

```bash
npm run build
npm run preview
```

The static output is written to `dist/`; preview serves it at [http://127.0.0.1:4173](http://127.0.0.1:4173). A deployed build needs ordinary static hosting and HTTPS. It does not need a server API or database service.

## Local data, backup, and restore

Fretline stores settings, routines, custom exercises, library edits, sessions, rounds, ear-training attempts, journal entries, the active guided-session checkpoint, and an interrupted Practice-round checkpoint in IndexedDB. Storage belongs to the exact browser profile and origin: Chrome and Safari do not share it, and changing the hostname or port creates a different local store.

Use **Settings → Data** to:

- export a dated `fretline-backup-YYYY-MM-DD.json` file;
- import a Fretline JSON backup;
- restore the editable sample riff/solo/song library;
- clear local data and return to defaults.

Import validates the file before changing the database and replaces the versioned dataset in one transaction. The restore flow first downloads the current data as a safety copy. Keep backup files somewhere outside the browser profile because clearing site data, using private browsing, or deleting the profile can remove IndexedDB.

Device calibration is tied to a particular input, sample rate, room, and signal path. Recalibrate after restoring onto another computer or changing equipment.

## Browser support

- **Current Chrome on macOS:** primary acceptance target.
- **Current Safari on macOS:** secondary compatibility target; microphone permission and Web Audio require a user gesture, and hardware behaviour can differ from Chrome.
- **Other current Chromium browsers:** likely compatible but not an acceptance-test target.
- **Firefox and older Safari releases:** not currently an acceptance-test target.
- **Mobile browsers:** the layout is responsive, but physical microphone acceptance testing still targets desktop Chrome and Safari.

Use the latest stable browser release. A headless Playwright WebKit smoke suite passes for the shell, synthetic pitch path, reference sound and IndexedDB settings, but Playwright WebKit is not the Safari application and does not validate a physical microphone or macOS permission UI. AudioWorklet behaviour, reported latency, device labels, and whether requested speech-processing constraints are honoured still vary by browser and audio hardware.

## Known limitations

- Pitch detection is monophonic. Play one clear note at a time for tuner, Learn, Practice, and ear-training assessment.
- Rhythm warm-up measures strum onset timing only. It does not identify or grade the chord.
- The microphone cannot prove which string or fret produced a pitch when several positions sound the same.
- Fretline does not grade tone, buzz, fingering, pick technique, dynamics, or musical expression.
- Background speech, metronome bleed, effects, and strong overtones can cause uncertain or octave-shifted estimates. Uncertain events are excluded from scoring rather than guessed.
- Fretline does not automatically detect speaker/metronome bleed. Headphones are the practical safeguard; use unscored or manual fallback if the input remains unreliable.
- Microphone scoring is disabled when note spacing is under 250 ms because laptop-microphone event separation would be misleading.
- Synthetic tests validate deterministic signal processing, not the accuracy of a particular MacBook microphone, amp, room, or interface. Real guitar calibration is still essential.
- Browser latency estimates are imperfect. Scored timing should be treated as practice guidance, especially until the setup has been calibrated and checked with headphones.
- The checked-in level-calibration and latency helpers still require end-to-end validation on the target MacBook. Device calibration should be repeated after import or equipment changes.
- Tutorial videos are external and may later be removed, renamed, region-restricted, or changed by their creators.
- IndexedDB is local browser storage, not an archival system. Regular JSON exports are the recovery path.
- Backup imports are deliberately strict and reject unsupported future schema versions. Exported calibrations remain device-specific, so recalibrate after moving a backup to different hardware or a different room.
- **Reset sample data** restores the 30 curated entries and clears their deletion tombstones while preserving user-created library items.
- Acoustic guitar is represented in the domain model for future expansion but has no dedicated MVP content or mode.

More detail and source evidence are in [RESEARCH.md](./RESEARCH.md). Module boundaries and extension guidance are in [ARCHITECTURE.md](./ARCHITECTURE.md).
