// @vitest-environment jsdom
import { act, createRef, forwardRef, type HTMLAttributes } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MessageList, resolveReadingMessageId, type MessageListHandle } from './MessageList';

const fixture = vi.hoisted(() => ({
  messages: [
    { id: 'first', role: 'user', content: 'First request', timestamp: 1 },
    { id: 'destination', role: 'user', content: 'Original destination', timestamp: 2 },
  ],
  rows: [0],
  scrolling: false,
  scroll: null as HTMLDivElement | null,
  totalSize: 600,
  virtualizerOptions: null as null | { paddingStart?: number; paddingEnd?: number },
  navigation: undefined as undefined | {
    conversationId: string; messageId: string; turnId?: string; requestId: string; sessionEpoch: number;
  },
  anchor: null as string | null,
}));
vi.mock('../store/session', () => ({ useSessionStore: (select: (state: unknown) => unknown) => select({ sessionEpoch: 1 }) }));
vi.mock('../store/chat', () => ({
  useChatStore: (select: (state: unknown) => unknown) => select({
    messages: fixture.messages, isStreaming: false,
    messageNavigation: fixture.navigation, currentSessionKey: 'topic',
    appendComposer: () => undefined, sendMessage: () => undefined,
  }),
}));
vi.mock('./MessageBubble', () => ({
  MessageBubble: ({ message }: { message: { content: string } }) => <p>
    {fixture.anchor ? <span data-pt-agent-message-anchor={fixture.anchor} tabIndex={-1}>{message.content}</span> : message.content}
  </p>,
}));
vi.mock('./chat/FollowUpChips', () => ({ FollowUpChips: () => null }));
vi.mock('./messages/MessageArtifactPreviewDialog', () => ({
  MessageArtifactPreviewDialog: () => null,
}));
vi.mock('@peers-touch/ui', () => ({
  geometry: {
    conversationIndex: { highlightDuration: 1600 },
    scrollbar: { gutter: 10 },
    chat: { scroll: { topClearance: 22, bottomClearance: 28 } },
  },
  ConversationIndexTarget: forwardRef<HTMLDivElement,
    HTMLAttributes<HTMLDivElement> & { located?: boolean }
  >(({ located, ...props }, ref) => <div {...props} ref={ref} data-located={located || undefined} />),
}));
vi.mock('@tanstack/react-virtual', () => {
  const virtualizer = {
    get isScrolling() { return fixture.scrolling; },
    scrollOffset: 200,
    getTotalSize: () => fixture.totalSize,
    getVirtualItems: () => fixture.rows.map(index => ({
      index, key: fixture.messages[index].id, start: index * 200, end: index * 200 + 100,
    })),
    getOffsetForIndex: () => [200, 'start'],
    measureElement: () => undefined,
    scrollToIndex: () => {
      fixture.scrolling = fixture.scroll!.scrollTop !== 200;
      fixture.scroll!.scrollTop = 200;
      fixture.rows = [1];
    },
    scrollToOffset: (offset: number) => {
      fixture.scrolling = fixture.scroll!.scrollTop !== offset;
      fixture.scroll!.scrollTop = offset;
    },
  };
  return { useVirtualizer: (options: { paddingStart?: number; paddingEnd?: number }) => {
    fixture.virtualizerOptions = options;
    return virtualizer;
  } };
});

let root: Root;
let scroll: HTMLDivElement;
let origin: HTMLButtonElement;
const navigation = createRef<MessageListHandle>();
const scrollReference = { current: null as HTMLDivElement | null };
const paint = () => act(() => root.render(
  <MessageList scrollRef={scrollReference} navigationRef={navigation} />,
));
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  fixture.rows = [0];
  fixture.scrolling = false;
  fixture.totalSize = 600;
  fixture.virtualizerOptions = null;
  fixture.navigation = undefined;
  fixture.anchor = null;
  fixture.messages = [
    { id: 'first', role: 'user', content: 'First request', timestamp: 1 },
    { id: 'destination', role: 'user', content: 'Original destination', timestamp: 2 },
  ];
  scroll = document.createElement('div');
  let scrollPosition = 0;
  Object.defineProperties(scroll, {
    scrollHeight: { get: () => fixture.totalSize }, clientHeight: { value: 300 },
    scrollTop: {
      get: () => {
        scrollPosition = Math.min(scrollPosition, Math.max(0, fixture.totalSize - 300));
        return scrollPosition;
      },
      set: (value: number) => {
        scrollPosition = Math.max(0, Math.min(value, fixture.totalSize - 300));
      },
    },
  });
  fixture.scroll = scroll;
  scrollReference.current = scroll;
  origin = document.createElement('button');
  document.body.append(origin, scroll);
  root = createRoot(scroll);
  paint();
  origin.focus();
});

describe('reading position during reversible row measurement', () => {
  const readAt = (top: number) => {
    scroll.scrollTop = top;
    scroll.dispatchEvent(new Event('scroll'));
  };
  const resize = (height: number, scrollEventFirst = false) => {
    fixture.totalSize = height;
    // The browser clamps scrollTop as soon as the measured range shrinks.
    void scroll.scrollTop;
    if (scrollEventFirst) scroll.dispatchEvent(new Event('scroll'));
    paint();
    scroll.dispatchEvent(new Event('scroll'));
  };

  it('does not treat cold row estimates as a reader leaving the tail', () => {
    expect(scroll.scrollTop).toBe(300);
    // Measured history first fits in the viewport, then the next request and
    // its approval card grow beyond it. No reader gesture occurred.
    resize(250);
    expect(scroll.scrollTop).toBe(0);
    resize(1044);
    expect(scroll.scrollTop).toBe(744);
  });

  it('preserves a reader scroll when a later approval card grows the range', () => {
    readAt(80);
    resize(1044);
    expect(scroll.scrollTop).toBe(80);
  });

  it('restores the reader after a shrinking card temporarily clamps the viewport', () => {
    for (const scrollEventFirst of [false, true]) {
      readAt(250);
      resize(400, scrollEventFirst);
      expect(scroll.scrollTop).toBe(100);
      resize(600);
      expect(scroll.scrollTop).toBe(250);
    }
  });

  it('keeps the original position across repeated intermediate animation measurements', () => {
    readAt(250);
    for (const height of [480, 400, 430, 510, 600]) resize(height);
    expect(scroll.scrollTop).toBe(250);
  });

  it('lets a new reader scroll replace the position retained during collapse', () => {
    readAt(250);
    resize(400);
    readAt(40);
    resize(600);
    expect(scroll.scrollTop).toBe(40);
  });

  it('keeps tokenized bottom clearance in the measured scroll range', () => {
    expect(fixture.virtualizerOptions?.paddingEnd).toBe(28);
    expect(fixture.virtualizerOptions?.paddingStart).toBe(22);
  });

  it('releases tail-follow on a scrollbar-gutter press so a drag is not re-pinned', () => {
    // Mounted at the tail (scrollTop 300 = 600 - 300). A gutter pointer press
    // is an explicit drag intent even without a wheel event.
    expect(scroll.scrollTop).toBe(300);
    scroll.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 999, clientY: 100 }));
    // Growing content must not yank the reader back to the new tail.
    resize(1044);
    expect(scroll.scrollTop).toBe(300);
  });

  it('cancels retained restoration on a wheel gesture even at the temporary end', () => {
    readAt(250);
    resize(400);
    scroll.dispatchEvent(new WheelEvent('wheel', { deltaY: 20 }));
    resize(600);
    expect(scroll.scrollTop).toBe(100);
  });

  it('lets task navigation replace a position retained during collapse', () => {
    readAt(250);
    resize(400);
    act(() => navigation.current!.locateMessage('destination'));
    resize(600);
    expect(scroll.scrollTop).toBe(100);
  });

  it('keeps a reader following the actual tail while the row resizes', () => {
    readAt(300);
    resize(400);
    expect(scroll.scrollTop).toBe(100);
    resize(600);
    expect(scroll.scrollTop).toBe(300);
  });
});
afterEach(() => {
  act(() => root.unmount());
  scroll.remove();
  origin.remove();
});
describe('original message locator focus', () => {
  it('waits for the exact process ID instead of focusing the folded bubble', () => {
    Object.assign(fixture.messages[1], { role: 'assistant', turnId: 'original-turn' });
    fixture.navigation = {
      conversationId: 'topic', messageId: 'original-process', turnId: 'original-turn',
      requestId: 'original-open', sessionEpoch: 1,
    };
    paint();
    fixture.scrolling = false;
    paint();
    expect(document.activeElement).toBe(origin);
    fixture.anchor = 'original-process';
    paint();
    const exact = scroll.querySelector<HTMLElement>('[data-pt-agent-message-anchor]')!;
    exact.getClientRects = () => [{ top: 24, left: 0, width: 100, height: 40 }] as unknown as DOMRectList;
    exact.getBoundingClientRect = () => ({ top: 24 }) as DOMRect;
    paint();
    expect(scroll.scrollTop).toBe(224);
    expect(document.activeElement).toBe(origin);
    fixture.scrolling = false;
    paint();
    expect(document.activeElement).toBe(exact);
  });

  it('rejects a former-account navigation request', () => {
    fixture.navigation = {
      conversationId: 'topic', messageId: 'destination', requestId: 'old-open', sessionEpoch: 0,
    };
    paint();
    expect(document.activeElement).toBe(origin);
    expect(scroll.querySelector('[data-pt-agent-locator-target]')).toBeNull();
  });

  it('keeps search focus through measured and repeated navigation when requested', () => {
    act(() => navigation.current!.locateMessage('destination', { focus: false }));
    fixture.rows = [];
    paint();
    fixture.rows = [1];
    fixture.scrolling = false;
    paint();
    expect(scroll.scrollTop).toBe(200);
    expect(scroll.textContent).toContain('Original destination');
    expect(document.activeElement).toBe(origin);
    act(() => navigation.current!.locateMessage('destination', { focus: false }));
    expect(document.activeElement).toBe(origin);
  });

  it('hands focus over after variable-height reconciliation, including a temporary unmount', () => {
    act(() => navigation.current!.locateMessage('destination'));
    fixture.rows = [];
    paint();
    fixture.rows = [1];
    paint();
    expect(document.activeElement).toBe(origin);
    fixture.scrolling = false;
    paint();
    expect(document.activeElement?.textContent).toBe('Original destination');
  });

  it('focuses an already visible destination again without requiring another scroll event', () => {
    act(() => navigation.current!.locateMessage('destination'));
    fixture.scrolling = false;
    paint();
    origin.focus();
    act(() => navigation.current!.locateMessage('destination'));
    expect(document.activeElement?.textContent).toBe('Original destination');
  });

  it('does not retain a pending handoff after the message list unmounts', () => {
    act(() => navigation.current!.locateMessage('destination'));
    act(() => root.render(null));
    fixture.scrolling = false;
    expect(document.activeElement).toBe(origin);
    expect(navigation.current).toBeNull();
  });

  it('keeps a newer pointer or keyboard action from losing focus to the pending jump', () => {
    for (const event of ['pointerdown', 'keydown']) {
      scroll.scrollTop = 0;
      act(() => navigation.current!.locateMessage('destination'));
      origin.focus();
      origin.dispatchEvent(new Event(event, { bubbles: true }));
      fixture.scrolling = false;
      paint();
      expect(document.activeElement).toBe(origin);
    }
  });
});

describe('real scroll intent for the conversation index pin', () => {
  const renderWithIntent = (intent: () => void) => {
    act(() => root.render(
      <MessageList scrollRef={scrollReference} navigationRef={navigation} onUserScrollIntent={intent} />,
    ));
  };

  it('emits onUserScrollIntent for wheel, touch, scroll keys and gutter drag', () => {
    const intent = vi.fn<() => void>();
    renderWithIntent(intent);

    scroll.dispatchEvent(new WheelEvent('wheel', { deltaY: 24, bubbles: true }));
    scroll.dispatchEvent(new TouchEvent('touchmove', { bubbles: true }));
    scroll.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    scroll.dispatchEvent(new MouseEvent('pointerdown', {
      bubbles: true, button: 0, clientX: 999, clientY: 100,
    }));
    expect(intent).toHaveBeenCalledTimes(4);
  });

  it('does not emit for a programmatic locateMessage scroll while its guard is active', () => {
    const intent = vi.fn<() => void>();
    renderWithIntent(intent);

    act(() => navigation.current!.locateMessage('destination'));
    // The mocked virtualizer moves scrollTop synchronously; the resulting
    // scroll event belongs to the programmatic jump and must not release pin.
    scroll.dispatchEvent(new window.Event('scroll'));
    expect(intent).not.toHaveBeenCalled();

    // A genuine wheel gesture supersedes the guard and reports intent.
    scroll.dispatchEvent(new WheelEvent('wheel', { deltaY: 12, bubbles: true }));
    expect(intent).toHaveBeenCalledTimes(1);
  });
});

describe('resolveReadingMessageId mid-reading anchor', () => {
  // Real geometry captured from the Fake Counter session (7 requests at
  // message indices 0,2,...,12). Content-space prompt tops are stable across
  // scroll positions; viewport height was 570px and max scroll 1732px.
  const messages = Array.from({ length: 14 }, (_, i) => ({
    id: i % 2 === 0 ? `p${i / 2}` : `a${(i - 1) / 2}`,
  }));
  const promptStarts = [22, 317, 612, 907, 1225, 1543, 1862];
  const prompts = promptStarts.map((start, ordinal) => ({
    messageIndex: ordinal * 2,
    start,
  }));
  const VIEWPORT_HEIGHT = 570;
  const anchorAt = (scrollTop: number) => scrollTop + VIEWPORT_HEIGHT * 0.5;
  const resolveAt = (scrollTop: number, distanceFromEnd: number | null = null) =>
    resolveReadingMessageId(prompts, messages, anchorAt(scrollTop), { distanceFromEnd });

  it('follows the turn whose prompt has reached the viewport midline', () => {
    // Each row is a real captured scroll position -> expected active request.
    // The previous top-line algorithm stayed one turn behind in the middle.
    const cases: Array<[number, string]> = [
      [0, 'p0'],
      [12, 'p0'],
      [356, 'p2'],
      [700, 'p3'],
      [1008, 'p4'],
      [1044, 'p4'],
      [1326, 'p5'],
      [1732, 'p6'],
    ];
    for (const [scrollTop, expected] of cases) {
      expect(resolveAt(scrollTop), `scrollTop=${scrollTop}`).toBe(expected);
    }
  });

  it('does not jump to the last turn while its prompt only peeks at the bottom', () => {
    // At scrollTop 1326 the last prompt top is at viewport y=536 (34px visible);
    // the midline rule keeps p5 active instead of the old "entered viewport" hack.
    expect(resolveAt(1326)).toBe('p5');
  });

  it('activates the newest prompt at the true tail even below the midline', () => {
    // A short final turn can sit below the midline at maximum scroll; the
    // tight end snap covers it.
    const shortMessages = [{ id: 'p1' }, { id: 'a1' }, { id: 'p2' }];
    const shortLast = [
      { messageIndex: 0, start: 20 },
      { messageIndex: 2, start: 1000 },
    ];
    expect(resolveReadingMessageId(shortLast, shortMessages, 950, { distanceFromEnd: 0 })).toBe('p2');
    expect(resolveReadingMessageId(shortLast, shortMessages, 950, { distanceFromEnd: 24 })).toBe('p2');
    // Beyond the snap band the midline rule owns the decision: the last prompt
    // (top 1000) is still below the anchor (950), so p1 stays active.
    expect(resolveReadingMessageId(shortLast, shortMessages, 950, { distanceFromEnd: 25 })).toBe('p1');
  });

  it('skips prompts that are not measured/mounted and defaults to the first', () => {
    const sparseMessages = [{ id: 'p0' }, { id: 'a0' }, { id: 'p1' }];
    const sparse = [
      { messageIndex: 0, start: null },
      { messageIndex: 2, start: 1225 },
    ];
    expect(resolveReadingMessageId(sparse, sparseMessages, 1329)).toBe('p1');
    const unmeasured = [{ messageIndex: 0, start: null }];
    expect(resolveReadingMessageId(unmeasured, sparseMessages, 500)).toBe('p0');
  });

  it('returns null when there are no prompts', () => {
    expect(resolveReadingMessageId([], messages, 500)).toBeNull();
  });
});
