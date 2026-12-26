/// <reference lib="es2022.intl" />
import { Popover } from '@peers-touch/ui';
import {
  forwardRef, useCallback, useEffect, useId, useMemo, useRef, useState,
  type CSSProperties, type HTMLAttributes, type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent,
  type MutableRefObject, type RefObject,
} from 'react';

import { PianoConversationRail } from './piano-conversation-index';
import './conversation-index.css';

export interface ConversationIndexItem {
  id: string;
  label: string;
  description?: string;
}
export interface ConversationIndexProps {
  items: readonly ConversationIndexItem[];
  activeId?: string | null;
  onNavigate: (id: string) => void;
  label: string;
  listLabel: string;
  disabled?: boolean;
  /** Which side of the rail the request list opens toward. */
  placement?: 'left' | 'right';
  /** Frosted surface for a list that overlays reading content. */
  appearance?: 'raised' | 'glass';
  /**
   * `dots` is the default compact dot rail with the choice card. `piano` is
   * the opt-in centre-packed magnetic dash rail with a hover preview card.
   */
  variant?: 'dots' | 'piano';
  /** Localized label for the piano preview card's go action. */
  navigateLabel?: string;
  /** Localized piano chip formatter; receives the 1-based turn number. */
  turnLabel?: (turnNumber: number) => string;
  /** Forward wheel deltas over the piano rail to the transcript scroller. */
  onWheelScroll?: (deltaY: number) => void;
}

/** Fixed row pitch in the choice card. The CSS row height consumes it too. */
export const CONVERSATION_INDEX_ROW_H = 34;
/** Fixed dot pitch. Must stay in sync with --pt-index-tick-pitch in CSS. */
export const CONVERSATION_INDEX_DOT_PITCH = 16;
/** Maximum rail/card height; longer histories scroll/translate inside it. */
export const CONVERSATION_INDEX_MAX_H = 408;

const summarySegments = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
/** The visual summary is bounded; the destination keeps the original text. */
function requestSummary(label: string): string {
  const characters = Array.from(summarySegments.segment(label), item => item.segment);
  return characters.length > 25 ? `${characters.slice(0, 25).join('')}...` : label;
}

export function clampIndex(index: number, count: number): number {
  if (count <= 0) return 0;
  if (!Number.isFinite(index)) return 0;
  return Math.max(0, Math.min(count - 1, Math.trunc(index)));
}

/**
 * Translate a fixed-pitch dot track so the committed active dot is centered.
 * The translation is clamped to the reachable range so the track never reveals
 * empty space past its first or last tick. This is driven ONLY by the
 * scroll-spy active index; pointer hover never moves it.
 */
export function activeDotTrackY(
  index: number,
  pitch: number,
  viewportH: number,
  count: number,
): number {
  if (!(pitch > 0) || !(viewportH > 0) || count <= 0) return 0;
  const contentH = count * pitch;
  const target = viewportH / 2 - pitch / 2 - clampIndex(index, count) * pitch;
  const minY = Math.min(0, viewportH - contentH);
  const maxY = Math.max(0, viewportH - contentH);
  return Math.max(minY, Math.min(target, maxY));
}

function moveCursor(event: ReactKeyboardEvent, index: number, count: number): number | null {
  switch (event.key) {
    case 'ArrowDown': case 'ArrowRight': return clampIndex(index + 1, count);
    case 'ArrowUp': case 'ArrowLeft': return clampIndex(index - 1, count);
    case 'Home': return 0;
    case 'End': return count - 1;
    default: return null;
  }
}

interface DotRailProps extends HTMLAttributes<HTMLButtonElement> {
  items: readonly ConversationIndexItem[];
  activeIndex: number;
  railHeight: number;
  trackY: number;
  disabled: boolean;
  label: string;
  targetId?: string | null;
}

/**
 * The rail is a single click target: one dot per turn with the committed
 * scroll-spy dot emphasized. It never scrubs on hover — opening the choice
 * card is the only pointer action, so the track cannot jump under the cursor.
 */
export const DotRail = forwardRef<HTMLButtonElement, DotRailProps>(function DotRail({
  items, activeIndex, railHeight, trackY, disabled, label, targetId, ...rest
}, forwardedRef) {
  const style = {
    '--pt-index-tick-pitch': `${CONVERSATION_INDEX_DOT_PITCH}px`,
    '--pt-index-tick-hit': `${CONVERSATION_INDEX_DOT_PITCH}px`,
    height: `${railHeight}px`,
  } as CSSProperties;
  return <button
    {...rest}
    ref={forwardedRef}
    type="button"
    className="pt-conversation-index-rail"
    aria-label={label}
    aria-haspopup="listbox"
    aria-disabled={disabled || undefined}
    data-pt-conversation-index-target={targetId ?? undefined}
    style={style}
  >
    <span className="pt-conversation-index-rail-track"
      style={{ transform: `translate3d(0, ${trackY}px, 0)` }}>
      {items.map((item, index) => (
        <span
          key={item.id}
          aria-hidden="true"
          className="pt-conversation-index-tick"
          data-index={index}
          data-current={index === activeIndex || undefined}
        ><span className="pt-conversation-index-dot" /></span>
      ))}
    </span>
  </button>;
});

interface IndexChoiceListProps {
  items: readonly ConversationIndexItem[];
  activeId?: string | null;
  cursor: number;
  listLabel: string;
  listRef: RefObject<HTMLDivElement | null>;
  rowRefs: MutableRefObject<Array<HTMLButtonElement | null>>;
  onCursorChange: (index: number) => void;
  onNavigate: (id: string) => void;
  onHoverEnter: () => void;
  onHoverLeave: () => void;
}

/** Stable, scrollable choice card. Rows are real buttons; hover only washes. */
function IndexChoiceList({
  items, activeId, cursor, listLabel, listRef, rowRefs, onCursorChange, onNavigate,
  onHoverEnter, onHoverLeave,
}: IndexChoiceListProps) {
  const listId = useId();

  // Keep the aria-activedescendant row revealed while keyboard cursor moves.
  useEffect(() => {
    rowRefs.current[cursor]?.scrollIntoView?.({ block: 'nearest' });
  }, [cursor, rowRefs]);

  const handleKeyDown = useCallback((event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onNavigate(items[cursor]?.id);
      return;
    }
    const next = moveCursor(event, cursor, items.length);
    if (next === null) return;
    event.preventDefault();
    onCursorChange(next);
  }, [cursor, items, onCursorChange, onNavigate]);

  return <div className="pt-conversation-index-list"
    onPointerEnter={onHoverEnter} onPointerMove={onHoverEnter} onPointerLeave={onHoverLeave}>
    <div
      ref={listRef}
      className="pt-conversation-index-menu"
      role="listbox"
      tabIndex={0}
      aria-label={listLabel}
      aria-activedescendant={`${listId}-${cursor}`}
      onKeyDown={handleKeyDown}
    >
      {items.map((item, index) => <button
        type="button"
        key={item.id}
        id={`${listId}-${index}`}
        ref={node => { rowRefs.current[index] = node; }}
        role="option"
        tabIndex={-1}
        aria-selected={index === cursor}
        aria-setsize={items.length}
        aria-posinset={index + 1}
        data-pt-conversation-index-item={item.id}
        data-current={item.id === activeId || undefined}
        data-active={index === cursor || undefined}
        className="pt-conversation-index-row"
        title={item.label}
        aria-label={item.label}
        onMouseEnter={() => onCursorChange(index)}
        onClick={() => onNavigate(item.id)}
      >
        <span className="pt-conversation-index-row-text">{requestSummary(item.label)}</span>
      </button>)}
    </div>
  </div>;
}

/** Grace period so moving the pointer from the rail into the overlapping card
 *  never flashes the card closed. Slightly generous for boundary crossings. */
const HOVER_CLOSE_DELAY_MS = 200;

/**
 * One compact request rail. Hovering reveals a stable message list card
 * (never a pointer-scrubbing magnifier); click/keyboard also open it for
 * touch and a11y. The rail dots only follow committed scroll position.
 */
export function ConversationIndex({
  items, activeId, onNavigate, label, listLabel, disabled = false,
  placement = 'right', appearance = 'glass', variant = 'dots',
  navigateLabel, turnLabel, onWheelScroll,
}: ConversationIndexProps) {
  const count = items.length;
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const rowRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Hover opens the preview without stealing focus; click/keyboard do focus.
  const focusOnOpen = useRef(true);

  const activeIndex = Math.max(0, items.findIndex(item => item.id === activeId));
  const railHeight = useMemo(
    () => Math.min(count * CONVERSATION_INDEX_DOT_PITCH, CONVERSATION_INDEX_MAX_H),
    [count],
  );
  const trackY = activeDotTrackY(activeIndex, CONVERSATION_INDEX_DOT_PITCH, railHeight, count);

  const clearCloseTimer = useCallback(() => {
    if (closeTimer.current !== null) {
      clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  }, []);

  const openCard = useCallback((reason: 'hover' | 'click' | 'keyboard') => {
    if (disabled) return;
    clearCloseTimer();
    focusOnOpen.current = reason !== 'hover';
    setOpen(true);
  }, [clearCloseTimer, disabled]);

  const scheduleClose = useCallback(() => {
    clearCloseTimer();
    closeTimer.current = setTimeout(() => {
      closeTimer.current = null;
      setOpen(false);
    }, HOVER_CLOSE_DELAY_MS);
  }, [clearCloseTimer]);

  useEffect(() => clearCloseTimer, [clearCloseTimer]);

  const navigate = useCallback((id: string) => {
    clearCloseTimer();
    setOpen(false);
    onNavigate(id);
  }, [clearCloseTimer, onNavigate]);

  const handleOpenChange = useCallback((value: boolean) => {
    if (value) {
      focusOnOpen.current = true;
      setOpen(!disabled);
    } else {
      setOpen(false);
    }
  }, [disabled]);

  // Each time the card opens, start at the committed reading position and
  // reveal it in the scroll window. Keyboard/click focus the listbox owner for
  // the aria-activedescendant contract; hover preview keeps focus untouched.
  useEffect(() => {
    if (!open) return;
    setCursor(activeIndex);
    const frame = requestAnimationFrame(() => {
      rowRefs.current[activeIndex]?.scrollIntoView?.({ block: 'nearest' });
      if (focusOnOpen.current) listRef.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [open, activeIndex]);

  const handleRailPointerEnter = useCallback((event: ReactPointerEvent<HTMLButtonElement>) => {
    // Touch / pen rely on click; only mouse hover previews.
    if (event.pointerType !== 'mouse') return;
    openCard('hover');
  }, [openCard]);

  const handleRailClick = useCallback((event: ReactMouseEvent<HTMLButtonElement>) => {
    // We own open on click; prevent the Popover's default toggle so a hover
    // preview is not flipped closed by the synthetic activation.
    event.preventDefault();
    openCard(event.detail === 0 ? 'keyboard' : 'click');
  }, [openCard]);

  if (!count) return null;

  return <nav className="pt-conversation-index" aria-label={label}
    data-pt-conversation-index data-count={count} data-open={open || undefined}
    data-disabled={disabled || undefined} data-placement={placement}
    data-variant={variant === 'piano' ? 'piano' : undefined}>
    {variant === 'piano' ? (
      <PianoConversationRail items={items} activeId={activeId} onNavigate={onNavigate}
        label={label} placement={placement} disabled={disabled}
        navigateLabel={navigateLabel} turnLabel={turnLabel} onWheelScroll={onWheelScroll} />
    ) : (
    <Popover open={open} onOpenChange={handleOpenChange}
      placement={placement} label={listLabel} className="pt-conversation-index-popover"
      appearance={appearance} overlapAnchor centerAlong gap={0}
      content={<IndexChoiceList items={items} activeId={activeId} cursor={cursor}
        listLabel={listLabel} listRef={listRef} rowRefs={rowRefs}
        onCursorChange={setCursor} onNavigate={navigate}
        onHoverEnter={clearCloseTimer} onHoverLeave={scheduleClose} />}>
      <DotRail items={items} activeIndex={activeIndex} railHeight={railHeight} trackY={trackY}
        disabled={disabled} label={label} targetId={activeId}
        onPointerEnter={handleRailPointerEnter}
        onPointerLeave={scheduleClose}
        onClick={handleRailClick} />
    </Popover>
    )}
  </nav>;
}

/** A destination highlights without changing message geometry. */
export const ConversationIndexTarget = forwardRef<HTMLDivElement,
  import('react').HTMLAttributes<HTMLDivElement> & { located?: boolean }
>(function ConversationIndexTarget({ located, className = '', ...props }, ref) {
  return <div {...props} ref={ref} className={`pt-conversation-index-target ${className}`}
    data-located={located || undefined} />;
});
