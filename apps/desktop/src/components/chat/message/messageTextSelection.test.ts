// Source-contract: the app shell defaults body to user-select:none for an
// app-like drag feel, but chat message bodies must remain selectable so
// double-click selects a word and the user can copy conversation text.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const chatStyles = readFileSync(
  new URL('../../../ui/chat.css', import.meta.url),
  'utf8',
);

describe('chat message text selection', () => {
  it('opts .msg-bubble into text selection with the webkit prefix', () => {
    const rule = chatStyles.match(/\.msg-bubble\s*\{([^}]*)\}/);
    expect(rule, 'expected a .msg-bubble rule').not.toBeNull();
    const body = rule![1];
    expect(body).toMatch(/user-select:\s*text/);
    expect(body).toMatch(/-webkit-user-select:\s*text/);
  });
});
