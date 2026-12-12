import {
  useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState,
  type Ref,
} from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { ConversationIndexTarget, geometry } from '@peers-touch/ui';
import { useChatStore, type MessageArtifact } from '../store/chat';
import { useSessionStore } from '../store/session';
import { turnReadingKey, useChatTurnReadingStore } from '../store/chatTurnReading';
import { MessageBubble } from './MessageBubble';
import { FollowUpChips } from './chat/FollowUpChips';
import { MessageArtifactPreviewDialog } from './messages/MessageArtifactPreviewDialog';

interface MessageListProps {
  scrollRef?: React.RefObject<HTMLDivElement | null>;
  highlightedMessageId?: string | null;
  navigationRef?: Ref<MessageListHandle>;
  onReadingMessageChange?: (id: string | null) => void;
  /**
   * Fired only for genuine reader scroll intent on the real virtualized
   * scroll element (wheel / touch / scrollbar drag / scroll keys). Programmatic
   * locateMessage scrolls are guarded and never emit this.
   */
  onUserScrollIntent?: () => void;
}
export interface MessageListHandle {
  locateMessage: (id: string, options?: { focus?: boolean }) => void;
}

/** Gestures that mean "the reader took ownership of the scroll position". */
const SCROLL_INTENT_KEYS = new Set([
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  'PageUp', 'PageDown', 'Home', 'End', ' ',
]);
/** Smooth glides settle well inside this window; cold jumps are instant. */
const PROGRAMMATIC_SCROLL_GUARD_MS = 700;
/** Distance from the scroll end within which the newest turn is treated as
 *  the active one. This is only a fallback for when the last prompt row cannot
 *  be measured; the primary signal is the last prompt entering the viewport. */
const BOTTOM_SPY_SNAP_PX = 24;
/** The last prompt must reveal at least this many pixels past the viewport
 *  bottom edge before it becomes active (avoids a one-pixel flicker). */
const LAST_PROMPT_ENTER_TOLERANCE_PX = 16;

function scrollBounds(element: HTMLDivElement) {
  return {
    top: element.scrollTop,
    end: Math.max(0, element.scrollHeight - element.clientHeight),
  };
}

/**
 * Resolve the active request (user prompt) for the conversation dot rail.
 *
 * The top-line binary search picks the last prompt at or above the first item
 * crossing the spy line; that keeps the familiar mid-conversation cadence. It
 * is unreliable for the FINAL turn: a tall last assistant reply can keep the
 * top line inside the previous turn even at scroll end. So once the last prompt
 * itself has entered the viewport (past {@link LAST_PROMPT_ENTER_TOLERANCE_PX}
 * from the bottom edge) the newest prompt wins immediately — the switch happens
 * while scrolling into the last turn instead of waiting for a bottom snap.
 * `distanceFromEnd` is a laid-out fallback snap for unmeasured last rows; pass
 * `null` for absent/zero-height hosts (jsdom/hidden) to disable both.
 */
export function resolveReadingMessageId(
  promptIndices: readonly number[],
  messages: readonly { id: string }[],
  visibleIndex: number,
  options: { lastPromptInView?: boolean; distanceFromEnd?: number | null } = {},
): string | null {
  let lower = 0;
  let upper = promptIndices.length;
  while (lower < upper) {
    const middle = (lower + upper) >>> 1;
    if (promptIndices[middle] <= visibleIndex) lower = middle + 1;
    else upper = middle;
  }
  const topLineId = messages[promptIndices[Math.max(0, lower - 1)]]?.id ?? null;
  const lastId = promptIndices.length > 0
    ? messages[promptIndices[promptIndices.length - 1]]?.id ?? null
    : null;
  if (!lastId) return topLineId;
  if (options.lastPromptInView) return lastId;
  const distanceFromEnd = options.distanceFromEnd;
  if (distanceFromEnd !== null && distanceFromEnd !== undefined
    && distanceFromEnd <= BOTTOM_SPY_SNAP_PX) {
    return lastId;
  }
  return topLineId;
}

/** Whether the last prompt row has entered the laid-out scroll viewport. */
export function isLastPromptInView(
  element: HTMLElement | null,
  lastPromptIndex: number | undefined,
): boolean {
  if (!element || lastPromptIndex === undefined || element.clientHeight <= 0) return false;
  const row = element.querySelector<HTMLElement>(`[data-index="${lastPromptIndex}"]`);
  if (!row) return false;
  const view = element.getBoundingClientRect();
  const box = row.getBoundingClientRect();
  return box.top < view.bottom - LAST_PROMPT_ENTER_TOLERANCE_PX && box.bottom > view.top;
}

type ReadingScroll = {
  top: number; end: number; following: boolean; clampedTop: number | null;
};

function retainClampedPosition(reading: ReadingScroll, next: { top: number; end: number }) {
  if (!reading.following && next.end < reading.end
    && next.top < reading.top && next.end - next.top <= 1) {
    reading.clampedTop ??= reading.top;
  }
}

export function MessageList({
  scrollRef, highlightedMessageId, navigationRef, onReadingMessageChange, onUserScrollIntent,
}: MessageListProps) {
  const messages = useChatStore((s) => s.messages);
  const appendComposer = useChatStore((s) => s.appendComposer);
  const sendMessage = useChatStore((s) => s.sendMessage);
  const streaming = useChatStore((s) => s.isStreaming);
  const [previewArtifact, setPreviewArtifact] = useState<MessageArtifact | null>(null);
  const navigation = useChatStore((s) => s.messageNavigation);
  const sessionKey = useChatStore((s) => s.currentSessionKey);
  const epoch = useSessionStore(s => s.sessionEpoch);
  const target = navigation && navigation.conversationId === sessionKey && navigation.sessionEpoch === epoch
    ? navigation : undefined;
  // An exact process anchor may arrive after its folded message window.
  const targetReading = useChatTurnReadingStore(s => target?.turnId
    ? s.records[turnReadingKey(sessionKey, target.turnId)] : undefined);
  const revealedNavigation = useRef<string | null>(null);

  const lastMessage = messages[messages.length - 1];
  const showFollowUp = lastMessage?.role === 'assistant'
    && !lastMessage.loading
    && lastMessage.followUpSuggestions
    && lastMessage.followUpSuggestions.length > 0;

  const totalCount = messages.length + (showFollowUp ? 1 : 0);
  const getItemKey = useCallback(
    (index: number) => messages[index]?.id ?? `follow-up:${lastMessage?.id}`,
    [messages, lastMessage?.id],
  );

  // TanStack Virtual owns imperative measurement state and is intentionally not compiler-memoized.
  // eslint-disable-next-line react-hooks/incompatible-library
  const virtualizer = useVirtualizer({
    count: totalCount,
    getScrollElement: () => scrollRef?.current ?? null,
    getItemKey,
    // Conservatively estimate an unmeasured multiline message so a cold jump
    // does not first mount a viewport full of undersized rows.
    estimateSize: () => 400,
    overscan: 5,
    // Include the reading column's real gutters in the measured scroll range.
    // External padding would make the estimated bottom and the real one differ.
    // The bottom clearance is the reachable tail space that lets the final
    // turn clear the composer even when dragging the scrollbar to its end.
    paddingStart: geometry.chat.scroll.topClearance,
    paddingEnd: geometry.chat.scroll.bottomClearance,
  });
  const totalSize = virtualizer.getTotalSize();
  const readingScroll = useRef<ReadingScroll | null>(null);
  const revealedSearchMatch = useRef<string | null>(null);
  const [locatedMessageId, setLocatedMessageId] = useState<string | null>(null);
  const highlightTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingFocus = useRef(false);
  const destinationMessageId = useRef<string | null>(null);
  // Latest callback without re-attaching the native gesture listeners.
  const userScrollIntentRef = useRef(onUserScrollIntent);
  userScrollIntentRef.current = onUserScrollIntent;
  // True while a programmatic locateMessage glide/jump is settling, so its
  // scroll events never look like a reader scroll intent.
  const programmaticScrollRef = useRef(false);
  const programmaticTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const markProgrammaticScroll = useCallback(() => {
    programmaticScrollRef.current = true;
    if (programmaticTimer.current !== null) clearTimeout(programmaticTimer.current);
    programmaticTimer.current = setTimeout(() => {
      programmaticScrollRef.current = false;
      programmaticTimer.current = null;
    }, PROGRAMMATIC_SCROLL_GUARD_MS);
  }, []);
  const virtualItems = virtualizer.getVirtualItems();
  const promptIndices = useMemo(() => messages.flatMap(
    (message, index) => message.role === 'user' ? [index] : [],
  ), [messages]);
  const visibleIndex = virtualItems.find(item => (
    item.end > (virtualizer.scrollOffset ?? 0) + 20
  ))?.index ?? 0;
  // Geometry-driven final-turn signal: the last prompt entering the viewport
  // activates its dot immediately (no waiting for the bottom snap). The
  // distance fallback covers the rare unmeasured-row case.
  const scrollElement = scrollRef?.current ?? null;
  const lastPromptIndex = promptIndices.length > 0
    ? promptIndices[promptIndices.length - 1]
    : undefined;
  const lastPromptInView = isLastPromptInView(scrollElement, lastPromptIndex);
  const distanceFromEnd = scrollElement && scrollElement.clientHeight > 0
    ? scrollElement.scrollHeight - scrollElement.scrollTop - scrollElement.clientHeight
    : null;
  const readingMessageId = resolveReadingMessageId(
    promptIndices, messages, visibleIndex, { lastPromptInView, distanceFromEnd },
  );
  // Layout effect (not passive) so the parent's active id is committed before
  // paint: the dot switch tracks the scroll frame instead of landing one frame
  // late as a visible "catch-up" jump.
  useLayoutEffect(() => {
    onReadingMessageChange?.(readingMessageId);
  }, [onReadingMessageChange, readingMessageId]);
  const messageIndex = useCallback((id: string) => messages.findIndex(message =>
    message.id === id || message.contentMessageId === id
    || (target?.messageId === id && !!target.turnId && message.role === 'assistant' && message.turnId === target.turnId)),
  [messages, target]);
  const startHighlightTimer = useCallback(() => {
    if (highlightTimer.current !== null) clearTimeout(highlightTimer.current);
    highlightTimer.current = setTimeout(() => {
      setLocatedMessageId(null);
      highlightTimer.current = null;
    }, geometry.conversationIndex.highlightDuration);
  }, []);
  const focusDestination = useCallback((index: number) => {
    const scroll = scrollRef?.current;
    if (!pendingFocus.current || !scroll || virtualizer.isScrolling) return;
    const offset = virtualizer.getOffsetForIndex(index, 'start')?.[0];
    const wrapper = scroll.querySelector<HTMLElement>(`[data-index="${index}"]`);
    if (offset === undefined || !wrapper) return;
    const exact = Array.from(wrapper.querySelectorAll<HTMLElement>('[data-pt-agent-message-anchor]'))
      .find(node => node.getAttribute('data-pt-agent-message-anchor') === destinationMessageId.current);
    const message = messages[index];
    // A folded bubble cannot stand in for a different original assistant leg.
    if (!exact && (message.id !== destinationMessageId.current
      || (message.role === 'assistant' && !!message.turnId))) return;
    if (exact && !exact.getClientRects().length) return;
    const innerOffset = exact ? exact.getBoundingClientRect().top - wrapper.getBoundingClientRect().top : 0;
    const landing = Math.min(offset + innerOffset, Math.max(0, scroll.scrollHeight - scroll.clientHeight));
    if (Math.abs(scroll.scrollTop - landing) > 1) {
      if (exact) {
        markProgrammaticScroll();
        virtualizer.scrollToOffset(landing, { behavior: 'auto' });
      }
      return;
    }
    const destination = exact ?? wrapper;
    destination.focus({ preventScroll: true });
    pendingFocus.current = false;
    startHighlightTimer();
  }, [scrollRef, virtualizer, messages, startHighlightTimer, markProgrammaticScroll]);
  const locateMessage = useCallback((id: string, focus = false) => {
    const index = messageIndex(id);
    if (index < 0) return false;
    if (readingScroll.current) {
      readingScroll.current.following = false;
      readingScroll.current.clampedTop = null;
    }
    pendingFocus.current = focus;
    destinationMessageId.current = id;
    setLocatedMessageId(id);
    if (highlightTimer.current !== null) clearTimeout(highlightTimer.current);
    if (!focus) startHighlightTimer();
    // TanStack owns reconciliation after actual variable-height rows mount.
    // A smooth long-distance animation cannot reliably target unmeasured rows,
    // so cold jumps stay instant; an already-mounted destination gets a smooth
    // glide for short/near navigation.
    const scrollElement = scrollRef?.current;
    const destinationMounted = Boolean(
      scrollElement?.querySelector(`[data-index="${index}"]`),
    );
    markProgrammaticScroll();
    virtualizer.scrollToIndex(index, {
      align: 'start',
      behavior: destinationMounted ? 'smooth' : 'auto',
    });
    if (focus) focusDestination(index);
    return true;
  }, [messageIndex, virtualizer, focusDestination, startHighlightTimer, scrollRef, markProgrammaticScroll]);
  useImperativeHandle(navigationRef, () => ({
    locateMessage: (id, options) => locateMessage(id, options?.focus ?? true),
  }), [locateMessage]);
  useLayoutEffect(() => {
    if (!pendingFocus.current || locatedMessageId === null) return;
    // An estimated jump can mount, unmount and re-mount the same row while
    // heights reconcile. Hand focus over only at the measured, idle landing.
    const index = messageIndex(locatedMessageId);
    if (index < 0) pendingFocus.current = false;
    else focusDestination(index);
  }, [locatedMessageId, virtualItems, messageIndex, targetReading, virtualizer.isScrolling, focusDestination]);
  useEffect(() => {
    if (!target || revealedNavigation.current === target.requestId) return;
    if (locateMessage(target.messageId, true)) revealedNavigation.current = target.requestId;
  }, [target, locateMessage]);
  useEffect(() => {
    const doc = scrollRef?.current?.ownerDocument;
    const cancelFocus = () => { pendingFocus.current = false; };
    doc?.addEventListener('pointerdown', cancelFocus, true);
    doc?.addEventListener('keydown', cancelFocus, true);
    return () => {
      doc?.removeEventListener('pointerdown', cancelFocus, true);
      doc?.removeEventListener('keydown', cancelFocus, true);
      if (highlightTimer.current !== null) clearTimeout(highlightTimer.current);
      if (programmaticTimer.current !== null) clearTimeout(programmaticTimer.current);
    };
  }, [scrollRef]);

  useLayoutEffect(() => {
    const element = scrollRef?.current;
    if (!element) return;
    const initial = scrollBounds(element);
    readingScroll.current = {
      // A newly mounted Topic starts at its tail. Unmeasured row estimates
      // describe layout, not a reader gesture; navigation and scrolling below
      // are the only ways to detach the established reading position.
      ...initial, following: true, clampedTop: null,
    };
    const notifyUserScrollIntent = () => {
      // A real gesture supersedes any in-flight programmatic glide guard.
      programmaticScrollRef.current = false;
      if (programmaticTimer.current !== null) {
        clearTimeout(programmaticTimer.current);
        programmaticTimer.current = null;
      }
      userScrollIntentRef.current?.();
    };
    const observe = () => {
      const previous = readingScroll.current;
      if (!previous) return;
      const next = scrollBounds(element);
      retainClampedPosition(previous, next);
      // A scroll event caused by clamping a shrinking card is not reader input.
      if (next.end === previous.end && next.top !== previous.top) {
        previous.following = next.end - next.top <= 1;
        previous.clampedTop = null;
      }
      Object.assign(previous, next);
      // Scrollbar drags and trackpad inertia arrive as scroll events without a
      // wheel gesture. Programmatic locate jumps are guarded; every other
      // scroll is reader-owned and releases the index pin.
      if (!programmaticScrollRef.current) userScrollIntentRef.current?.();
    };
    const detachOnWheel = (event: WheelEvent) => {
      const reading = readingScroll.current;
      if (event.deltaY || event.deltaX) notifyUserScrollIntent();
      if (!reading || !event.deltaY) return;
      reading.clampedTop = null;
      if (event.deltaY < 0) reading.following = false;
    };
    const handleTouchMove = () => notifyUserScrollIntent();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (SCROLL_INTENT_KEYS.has(event.key)) notifyUserScrollIntent();
    };
    // A scrollbar drag produces scroll events but no wheel intent. Releasing
    // tail-follow on a gutter press keeps the measurement re-pin from fighting
    // the drag and lets the reader stop at (and reach) the final item.
    const detachOnGutterPointer = (event: PointerEvent) => {
      const reading = readingScroll.current;
      if (event.button !== 0) return;
      const bounds = element.getBoundingClientRect();
      const inVerticalGutter = element.scrollHeight > element.clientHeight
        && event.clientX >= bounds.right - geometry.scrollbar.gutter;
      const inHorizontalGutter = element.scrollWidth > element.clientWidth
        && event.clientY >= bounds.bottom - geometry.scrollbar.gutter;
      if (inVerticalGutter || inHorizontalGutter) {
        if (reading) {
          reading.following = false;
          reading.clampedTop = null;
        }
        notifyUserScrollIntent();
      }
    };
    element.addEventListener('scroll', observe, { passive: true });
    element.addEventListener('wheel', detachOnWheel, { passive: true });
    element.addEventListener('touchmove', handleTouchMove, { passive: true });
    element.addEventListener('keydown', handleKeyDown);
    element.addEventListener('pointerdown', detachOnGutterPointer, { passive: true });
    return () => {
      readingScroll.current = null;
      element.removeEventListener('scroll', observe);
      element.removeEventListener('wheel', detachOnWheel);
      element.removeEventListener('touchmove', handleTouchMove);
      element.removeEventListener('keydown', handleKeyDown);
      element.removeEventListener('pointerdown', detachOnGutterPointer);
    };
  }, [scrollRef]);

  useLayoutEffect(() => {
    const element = scrollRef?.current;
    const reading = readingScroll.current;
    if (!element || !reading) return;
    const next = scrollBounds(element);
    retainClampedPosition(reading, next);
    if (reading.following) element.scrollTop = scrollBounds(element).end;
    else if (reading.clampedTop !== null) {
      // A reversible card can temporarily shorten the range below the reader.
      // Restore only that clamped position; a later reader scroll cancels it.
      element.scrollTop = Math.min(reading.clampedTop, next.end);
      if (next.end >= reading.clampedTop) reading.clampedTop = null;
    }
    Object.assign(reading, scrollBounds(element));
  }, [scrollRef, totalSize]);

  // #region debug-point S-U:lease-expired-list-commit
  useEffect(() => {
    if (import.meta.env.VITE_ACCEPTANCE_HARNESS !== '1') return;
    const messageIndex = messages.findIndex((message) => (
      message.typedError?.error_type === 'CLIENT_LEASE_EXPIRED'
      || message.toolCalls?.some(
        (toolCall) => toolCall.name === 'local_clipboard_read',
      )
    ));
    if (messageIndex < 0) return;
    const message = messages[messageIndex];
    const virtualItem = virtualizer.getVirtualItems().find(
      (item) => item.index === messageIndex,
    );
    const selector = `[data-pt-agent-message-id="${message.id}"]`;
    const rendered = Array.from(
      document.querySelectorAll<HTMLElement>(selector),
    );
    void fetch('http://127.0.0.1:7777/event', {
      method: 'POST',
      body: JSON.stringify({
        sessionId: 'lease-approval-stall',
        runId: 'post-ui-projection-fix',
        hypothesisId: 'S-U',
        location: 'components/MessageList.tsx:messages-commit',
        msg: '[DEBUG] Message list commit observed',
        data: {
          messageId: message.id,
          role: message.role,
          turnId: message.turnId ?? null,
          messageIndex,
          error: message.error ?? null,
          errorType: message.typedError?.error_type ?? null,
          resolution: message.resolution?.type ?? null,
          loading: message.loading === true,
          virtualItemPresent: Boolean(virtualItem),
          virtualItemKey: virtualItem?.key ?? null,
          renderedCount: rendered.length,
          renderedErrorTypes: rendered.map(
            (element) => element.getAttribute('data-pt-agent-error-type'),
          ),
        },
        ts: Date.now(),
      }),
    }).catch(() => {});
  }, [messages, virtualizer]);
  // #endregion

  useEffect(() => {
    if (!highlightedMessageId) {
      revealedSearchMatch.current = null;
      return;
    }
    if (revealedSearchMatch.current === highlightedMessageId) return;
    revealedSearchMatch.current = highlightedMessageId;
    locateMessage(highlightedMessageId);
  }, [highlightedMessageId, locateMessage]);

  return (
    <>
    <div
      style={{
        height: totalSize,
        width: '100%',
        position: 'relative',
      }}
    >
      {virtualItems.map((virtualItem) => {
        const isFollowUp = virtualItem.index === messages.length;
        return (
          <ConversationIndexTarget
            key={virtualItem.key}
            located={!isFollowUp && (
              (locatedMessageId !== null && virtualItem.index === messageIndex(locatedMessageId))
              || messages[virtualItem.index]?.id === highlightedMessageId
            )}
            tabIndex={-1}
            data-pt-agent-locator-target={
              !isFollowUp && locatedMessageId !== null && virtualItem.index === messageIndex(locatedMessageId) ? '' : undefined
            }
            data-index={virtualItem.index}
            data-pt-agent-search-match={
              !isFollowUp && messages[virtualItem.index]?.id === highlightedMessageId
                ? 'active'
                : undefined
            }
            ref={virtualizer.measureElement}
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: '100%',
              transform: `translateY(${virtualItem.start}px)`,
            }}
          >
            {isFollowUp ? (
              <FollowUpChips
                suggestions={lastMessage.followUpSuggestions!}
                onInsert={appendComposer}
                onSend={sendMessage}
                disabled={streaming}
              />
            ) : (
              <MessageBubble
                message={messages[virtualItem.index]}
                onOpenArtifact={setPreviewArtifact}
              />
            )}
          </ConversationIndexTarget>
        );
      })}
    </div>
    <MessageArtifactPreviewDialog
      artifact={previewArtifact}
      onClose={() => setPreviewArtifact(null)}
    />
    </>
  );
}
