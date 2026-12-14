import { describe, expect, it } from 'vitest';
import { TITLE_DISPLAY_LIMIT, truncateTitleForDisplay } from './truncateTitle';

describe('truncateTitleForDisplay', () => {
  it('keeps a title of exactly 20 code points unchanged without overflow', () => {
    const title = 'x'.repeat(TITLE_DISPLAY_LIMIT);
    expect(title.length).toBe(20);
    expect(truncateTitleForDisplay(title)).toEqual({ visible: title, overflow: false });
  });

  it('truncates a 21-character title to 20 and flags overflow', () => {
    const title = 'a'.repeat(21);
    const result = truncateTitleForDisplay(title);
    expect(result.overflow).toBe(true);
    expect(Array.from(result.visible)).toHaveLength(20);
    expect(result.visible).toBe('a'.repeat(20));
  });

  it('counts CJK characters and emoji as single code points (surrogate pairs safe)', () => {
    const emoji = '😀'; // U+1F600, two UTF-16 code units
    const title = `${'分'.repeat(19)}${emoji}尾`; // 21 code points
    expect(title.length).toBe(22); // 21 code points + 1 extra UTF-16 surrogate unit
    const result = truncateTitleForDisplay(title);
    expect(result.overflow).toBe(true);
    expect(Array.from(result.visible)).toHaveLength(20);
    expect(result.visible.endsWith(emoji)).toBe(true);
    expect(result.visible.includes('\uD83D\uDE00')).toBe(true);
    // No lone surrogate may survive the cut.
    expect(Array.from(result.visible).every(ch => ch !== '\uD83D' && ch !== '\uDE00')).toBe(true);
  });

  it('uses the configurable limit and tolerates nullish input', () => {
    expect(truncateTitleForDisplay('abcdef', 3)).toEqual({ visible: 'abc', overflow: true });
    expect(truncateTitleForDisplay(null)).toEqual({ visible: '', overflow: false });
    expect(truncateTitleForDisplay(undefined)).toEqual({ visible: '', overflow: false });
  });
});
