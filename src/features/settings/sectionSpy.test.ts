import { describe, expect, it } from 'vitest';
import { activeSectionId, isScrolledToBottom, SECTION_MARKER_OFFSET } from './sectionSpy';

const sections = (tops: readonly number[]) =>
  tops.map((top, index) => ({ id: ['audio', 'display', 'data', 'about'][index], top }));

/** Room to scroll further, so the bottom rule stays out of the way. */
const midScroll = { clientHeight: 700, scrollHeight: 3000, scrollTop: 400 };

describe('activeSectionId', () => {
  it('reports the first section before anything has scrolled past the marker', () => {
    expect(activeSectionId(sections([0, 900, 1800, 2400]), midScroll)).toBe('audio');
  });

  it('reports the last section whose top has passed the marker', () => {
    expect(activeSectionId(sections([-1200, -300, 400, 1100]), midScroll)).toBe('display');
  });

  it('keeps the earlier section while the next one is still below the marker', () => {
    const justBelow = SECTION_MARKER_OFFSET + 1;
    expect(activeSectionId(sections([-800, justBelow, 900, 1500]), midScroll)).toBe('audio');
  });

  it('switches as soon as the next section reaches the marker exactly', () => {
    expect(activeSectionId(sections([-800, SECTION_MARKER_OFFSET, 900, 1500]), midScroll)).toBe('display');
  });

  it('selects the final section once the container is scrolled to the bottom', () => {
    const atBottom = { clientHeight: 700, scrollHeight: 3000, scrollTop: 2300 };
    // "about" never reaches the marker, but the reader can scroll no further.
    expect(activeSectionId(sections([-2200, -1400, -600, 300]), atBottom)).toBe('about');
  });

  it('returns nothing when there are no sections', () => {
    expect(activeSectionId([], midScroll)).toBeUndefined();
  });
});

describe('isScrolledToBottom', () => {
  it('is false with room left to scroll', () => {
    expect(isScrolledToBottom({ clientHeight: 700, scrollHeight: 3000, scrollTop: 400 })).toBe(false);
  });

  it('is true within the rounding tolerance of the end', () => {
    expect(isScrolledToBottom({ clientHeight: 700, scrollHeight: 3000, scrollTop: 2297 })).toBe(true);
  });

  it('is true for a container that cannot scroll at all', () => {
    expect(isScrolledToBottom({ clientHeight: 700, scrollHeight: 700, scrollTop: 0 })).toBe(true);
  });
});
