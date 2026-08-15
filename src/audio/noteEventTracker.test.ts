import { describe, expect, it } from "vitest";
import { EnvelopeOnsetDetector, NoteEventTracker } from "./noteEventTracker";
import { renderSyntheticScript } from "./synthetic";
import type { PcmChunk, PitchObservation } from "./types";

describe("note event tracking", () => {
  it("detects an attack relative to a realistic room floor already above the old gate", () => {
    const detector = new EnvelopeOnsetDetector(48_000, {
      gateDb: -62,
      onsetAttackDb: 4,
      minimumInterOnsetMs: 80,
      releaseHoldMs: 80,
    });
    const internal = detector as unknown as {
      previousLevelDb: number;
      recentLevels: number[];
      processEnvelopeFrame(
        levelDb: number,
        atContextTime: number,
      ): ReturnType<EnvelopeOnsetDetector["push"]>[number] | null;
    };
    internal.previousLevelDb = -45;
    internal.recentLevels = Array.from({ length: 20 }, () => -45);

    expect(internal.processEnvelopeFrame(-37, 1)).toMatchObject({
      type: "onset",
      kind: "attack",
      strengthDb: 8,
    });
  });

  it("emits one onset for a sustain and two for repeated plucks", () => {
    const sampleRate = 48_000;
    const detector = new EnvelopeOnsetDetector(sampleRate, {
      gateDb: -50,
      onsetAttackDb: 6,
      minimumInterOnsetMs: 80,
      releaseHoldMs: 80,
    });
    const audio = renderSyntheticScript({
      sampleRate,
      segments: [
        { type: "silence", durationMs: 150 },
        { type: "tone", midi: 57, durationMs: 650 },
        { type: "silence", durationMs: 140 },
        { type: "tone", midi: 57, durationMs: 500 },
        { type: "silence", durationMs: 200 },
      ],
    });

    const events = feedEnvelope(detector, audio, sampleRate);
    expect(events.filter((event) => event.type === "onset")).toHaveLength(2);
    expect(events.filter((event) => event.type === "release")).toHaveLength(2);
  });

  it("detects a same-pitch reattack without requiring a full release", () => {
    const sampleRate = 48_000;
    const detector = new EnvelopeOnsetDetector(sampleRate, {
      gateDb: -50,
      onsetAttackDb: 6,
      minimumInterOnsetMs: 80,
      releaseHoldMs: 80,
    });
    const audio = renderSyntheticScript({
      sampleRate,
      segments: [
        { type: "silence", durationMs: 150 },
        { type: "tone", midi: 57, durationMs: 500 },
        { type: "tone", midi: 57, durationMs: 500 },
        { type: "silence", durationMs: 200 },
      ],
    });
    const onsets = feedEnvelope(detector, audio, sampleRate).filter(
      (event) => event.type === "onset",
    );
    expect(onsets).toHaveLength(2);
    expect(onsets[1].kind).toBe("reattack");
  });

  it("confirms only one event while a note is sustained", () => {
    const tracker = trackerWithOnsetAt(1);
    const before = tracker.pushPitch(pitchAt(1.12));
    const alsoBefore = tracker.pushPitch(pitchAt(1.14));
    const confirming = tracker.pushPitch(pitchAt(1.16));
    const held = tracker.pushPitch(pitchAt(1.18));

    expect(before).toEqual([]);
    expect(alsoBefore).toEqual([]);
    expect(confirming).toHaveLength(1);
    expect(confirming[0]).toMatchObject({
      type: "note",
      note: { status: "confirmed" },
    });
    expect(held).toEqual([]);
  });

  it("ignores readings taken while the attack transient is still sharp", () => {
    const tracker = trackerWithOnsetAt(1);
    // Well inside the 45 ms guard, and a semitone sharp as a hard pluck reads.
    tracker.pushPitch(pitchAt(1.01, 58));
    tracker.pushPitch(pitchAt(1.02, 58));
    tracker.pushPitch(pitchAt(1.03, 58));
    expect(tracker.pushPitch(pitchAt(1.04, 58))).toEqual([]);

    const settled = [
      ...tracker.pushPitch(pitchAt(1.06, 57)),
      ...tracker.pushPitch(pitchAt(1.08, 57)),
      ...tracker.pushPitch(pitchAt(1.1, 57)),
    ];
    expect(settled).toHaveLength(1);
    expect(settled[0]).toMatchObject({
      note: { status: "confirmed", pitch: { midiFloat: 57 } },
    });
  });

  it("judges a note on the median so one stray reading cannot decide it", () => {
    const tracker = trackerWithOnsetAt(1);
    tracker.pushPitch(pitchAt(1.06, 57.05));
    tracker.pushPitch(pitchAt(1.08, 58.4));
    const output = tracker.pushPitch(pitchAt(1.1, 56.98));

    expect(output).toHaveLength(1);
    expect(output[0]).toMatchObject({
      note: { status: "confirmed", pitch: { midiFloat: 57.05 } },
    });
  });

  it("still judges an audible note that ran short of a full reading window", () => {
    const tracker = trackerWithOnsetAt(1);
    tracker.pushPitch(pitchAt(1.06, 57.1));
    tracker.pushPitch(pitchAt(1.08, 57.2));

    expect(tracker.tick(1.4)).toMatchObject([
      { type: "note", note: { status: "confirmed", pitch: { midiFloat: 57.1 } } },
    ]);
  });

  it("marks an audible but unstable candidate uncertain", () => {
    const tracker = new NoteEventTracker({
      minimumAssessmentClarity: 0.9,
      gateDb: -50,
      confirmationDeadlineMs: 200,
      assessmentGuardMs: 45,
      assessmentReadings: 3,
    });
    tracker.pushEnvelope({
      type: "onset",
      kind: "attack",
      atContextTime: 2,
      levelDb: -18,
      strengthDb: 32,
    });
    expect(tracker.tick(2.21)).toMatchObject([
      { type: "note", note: { status: "uncertain" } },
    ]);
  });
});

function trackerWithOnsetAt(atContextTime: number): NoteEventTracker {
  const tracker = new NoteEventTracker({
    minimumAssessmentClarity: 0.9,
    gateDb: -50,
    confirmationDeadlineMs: 320,
    assessmentGuardMs: 45,
    assessmentReadings: 3,
  });
  tracker.pushEnvelope({
    type: "onset",
    kind: "attack",
    atContextTime,
    levelDb: -20,
    strengthDb: 30,
  });
  return tracker;
}

function feedEnvelope(
  detector: EnvelopeOnsetDetector,
  audio: Float32Array,
  sampleRate: number,
) {
  const events = [] as ReturnType<EnvelopeOnsetDetector["push"]>;
  for (let offset = 0; offset < audio.length; offset += 1024) {
    const chunk: PcmChunk = {
      samples: audio.slice(offset, offset + 1024),
      startFrame: offset,
      sampleRate,
    };
    events.push(...detector.push(chunk));
  }
  return events;
}

function pitchAt(atContextTime: number, midiFloat = 57): PitchObservation {
  return {
    atContextTime,
    rawFrequency: 220,
    smoothedFrequency: 220,
    frequency: 220,
    midi: Math.round(midiFloat),
    midiFloat,
    noteName: "A",
    octave: 3,
    cents: 0,
    clarity: 0.98,
    rmsDb: -20,
    stable: true,
    spreadCents: 2,
  };
}
