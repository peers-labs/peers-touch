import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const listSource = readFileSync(new URL('./MessageList.tsx', import.meta.url), 'utf8');
const chipsSource = readFileSync(
  new URL('./chat/FollowUpChips.tsx', import.meta.url),
  'utf8',
);

describe('MessageList follow-up ownership', () => {
  it('keeps a newly projected follow-up row visible at the live tail', () => {
    expect(listSource).toContain('const totalSize = virtualizer.getTotalSize()');
    expect(listSource).toContain('if (reading.following) element.scrollTop = scrollBounds(element).end');
    expect(listSource).toContain('next.end === previous.end && next.top !== previous.top');
    expect(listSource).not.toContain('previousScrollHeight - el.scrollTop');
  });

  it('exposes each suggestion through a stable product selector', () => {
    expect(chipsSource).toContain('data-pt-agent-follow-up={suggestion}');
    expect(chipsSource).toContain('data-pt-agent-follow-up-action="add"');
    expect(chipsSource).toContain('data-pt-agent-follow-up-action="send"');
  });
});
