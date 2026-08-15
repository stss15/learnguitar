/** A settings section measured against the scroll container's viewport. */
export interface SectionOffset {
  id: string;
  /** Distance from the top of the scroll container's visible area. Negative once scrolled past. */
  top: number;
}

export interface ScrollExtent {
  clientHeight: number;
  scrollHeight: number;
  scrollTop: number;
}

/** Sections nearer the top than this still count as "not reached yet". */
export const SECTION_MARKER_OFFSET = 96;

/** True when the container cannot scroll any further down. */
export function isScrolledToBottom({ clientHeight, scrollHeight, scrollTop }: ScrollExtent): boolean {
  return scrollTop + clientHeight >= scrollHeight - 4;
}

/**
 * The section a reader is currently looking at: the last one whose top has passed the
 * marker line. At the very bottom the final section wins, because a short last section
 * may never reach the marker however far you scroll.
 */
export function activeSectionId(
  sections: readonly SectionOffset[],
  extent: ScrollExtent,
  markerOffset = SECTION_MARKER_OFFSET,
): string | undefined {
  if (!sections.length) return undefined;
  if (isScrolledToBottom(extent)) return sections[sections.length - 1].id;
  let current = sections[0].id;
  for (const section of sections) {
    if (section.top <= markerOffset) current = section.id;
  }
  return current;
}
