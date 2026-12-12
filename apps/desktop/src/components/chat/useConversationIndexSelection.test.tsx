// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useConversationIndexSelection } from './useConversationIndexSelection';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

interface HarnessProps {
  readingMessageId: string | null;
  sessionKey: string;
}

function Harness({ readingMessageId, sessionKey }: HarnessProps) {
  const selection = useConversationIndexSelection(readingMessageId, sessionKey);
  return (
    <div>
      <span data-active-id={selection.activeId ?? ''}>{selection.activeId ?? ''}</span>
      <span data-pinned={String(selection.pinned)}>{String(selection.pinned)}</span>
      <button type="button" data-pin-turn-2 onClick={() => selection.pinNavigation('turn-2')}>
        pin
      </button>
      <button type="button" data-release onClick={selection.releasePin}>
        release
      </button>
      <button type="button" data-user-scroll onClick={selection.handleUserScroll}>
        user-scroll-intent
      </button>
    </div>
  );
}

let host: HTMLDivElement;
let root: Root;

async function renderHarness(props: HarnessProps) {
  await act(async () => root.render(<Harness {...props} />));
}

function activeId(): string {
  return host.querySelector<HTMLElement>('[data-active-id]')!.dataset.activeId ?? '';
}

function pinned(): boolean {
  return host.querySelector<HTMLElement>('[data-pinned]')!.dataset.pinned === 'true';
}

async function click(selector: string) {
  await act(async () => {
    host.querySelector<HTMLButtonElement>(selector)!.click();
  });
}

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('conversation index explicit-navigation pin', () => {
  it('follows the scroll spy until a click pins the destination, even if the spy stays stale', async () => {
    await renderHarness({ readingMessageId: 'turn-1', sessionKey: 'topic-a' });
    expect(activeId()).toBe('turn-1');
    expect(pinned()).toBe(false);

    await click('[data-pin-turn-2]');
    // The scroll-spy projection still reports the previous turn (the reported
    // highlight bug after jumping to the last row). The pin must win, and a
    // parent re-render with the stale reading id must not move it back.
    await renderHarness({ readingMessageId: 'turn-1', sessionKey: 'topic-a' });
    expect(activeId()).toBe('turn-2');
    expect(pinned()).toBe(true);

    // A manual scroll intent releases the pin and restores spy ownership.
    await click('[data-release]');
    expect(activeId()).toBe('turn-1');
    expect(pinned()).toBe(false);
  });

  it('drops the pin when the conversation changes', async () => {
    await renderHarness({ readingMessageId: 'turn-1', sessionKey: 'topic-a' });
    await click('[data-pin-turn-2]');
    expect(activeId()).toBe('turn-2');

    await renderHarness({ readingMessageId: 'turn-9', sessionKey: 'topic-b' });
    expect(pinned()).toBe(false);
    expect(activeId()).toBe('turn-9');
  });

  it('releases the pin from the real scroll-element user intent and follows the spy', async () => {
    await renderHarness({ readingMessageId: 'turn-1', sessionKey: 'topic-a' });
    await click('[data-pin-turn-2]');
    expect(activeId()).toBe('turn-2');
    expect(pinned()).toBe(true);

    // MessageList emits onUserScrollIntent for wheel/touch/scrollbar/keyboard
    // gestures on the actual virtualized scroll element.
    await click('[data-user-scroll]');
    expect(pinned()).toBe(false);
    // The spy projection has moved to the turn the reader is on.
    await renderHarness({ readingMessageId: 'turn-7', sessionKey: 'topic-a' });
    expect(activeId()).toBe('turn-7');
  });

  it('treats a scroll intent with no pin as a stable no-op', async () => {
    await renderHarness({ readingMessageId: 'turn-1', sessionKey: 'topic-a' });
    await click('[data-user-scroll]');
    expect(pinned()).toBe(false);
    expect(activeId()).toBe('turn-1');
  });
});
