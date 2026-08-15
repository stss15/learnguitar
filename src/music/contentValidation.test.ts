import { describe, expect, it } from "vitest";
import { librarySeedItems } from "../data";
import { assertBuiltInContentValid, validateBuiltInContent } from "./contentValidation";

describe("checked-in content validation", () => {
  it("passes exhaustive semantic checks", () => {
    const report = validateBuiltInContent();
    expect(report.checks).toBeGreaterThan(6_000);
    expect(report.issues).toEqual([]);
    expect(report.valid).toBe(true);
    expect(() => assertBuiltInContentValid()).not.toThrow();
  });

  it("contains sixty-six independently editable verified tutorial seeds", () => {
    expect(librarySeedItems).toHaveLength(66);
    expect(librarySeedItems.filter(({ type }) => type === 'riff' || type === 'lick')).toHaveLength(20);
    expect(librarySeedItems.filter(({ type }) => type === 'solo')).toHaveLength(20);
    expect(librarySeedItems.filter(({ type }) => type === 'song')).toHaveLength(26);
    expect(new Set(librarySeedItems.map(({ id }) => id)).size).toBe(66);
    expect(new Set(librarySeedItems.map(({ tutorial }) => tutorial.videoId)).size).toBe(66);
    for (const item of librarySeedItems) {
      expect(item.tutorial.url).toBe(`https://www.youtube.com/watch?v=${item.tutorial.videoId}`);
      expect(item.tutorial.verifiedAt).toBe("2026-08-03");
      expect(item.tutorial.creator.length).toBeGreaterThan(0);
      expect(item.summary.length).toBeGreaterThan(20);
      expect(item.sections.length).toBeGreaterThan(0);
    }
  });
});
