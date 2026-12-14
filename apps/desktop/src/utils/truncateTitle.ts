// Character-aware title truncation for compact conversation chrome.
//
// Titles may contain CJK characters, emoji and other supplementary-plane
// code points. Slicing a UTF-16 string by index would split surrogate pairs,
// so the limit counts code points via Array.from (which iterates code
// points). The chrome applies a tail fade mask; no ellipsis glyph is needed.

export const TITLE_DISPLAY_LIMIT = 20;

export interface TruncatedTitle {
  /** At most `max` code points; the full string when it fits. */
  visible: string;
  /** True when the source title exceeded the limit. */
  overflow: boolean;
}

export function truncateTitleForDisplay(
  title: string | null | undefined,
  max: number = TITLE_DISPLAY_LIMIT,
): TruncatedTitle {
  const characters = Array.from(title ?? '');
  if (characters.length <= max) {
    return { visible: title ?? '', overflow: false };
  }
  return { visible: characters.slice(0, max).join(''), overflow: true };
}
