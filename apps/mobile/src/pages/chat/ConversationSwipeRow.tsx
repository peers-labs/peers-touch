import { useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';

/** Width of one revealed action in logical pixels. */
export const CONVERSATION_SWIPE_ACTION_WIDTH = 78;

export type ConversationSwipeTone = 'unread' | 'hide' | 'delete';

export interface ConversationSwipeAction {
  readonly key: string;
  readonly label: string;
  readonly tone: ConversationSwipeTone;
  readonly onActivate: () => void;
}

/** Keep the foreground within [-revealWidth, 0]; rightward drags do nothing. */
export function clampSwipeOffset(offset: number, revealWidth: number): number {
  if (offset >= 0) return 0;
  if (offset <= -revealWidth) return -revealWidth;
  return offset;
}

/** Snap open only once the drag passes half of the reveal width. */
export function shouldSnapSwipeOpen(offset: number, revealWidth: number): boolean {
  return offset <= -revealWidth / 2;
}

interface ConversationSwipeRowProps {
  readonly rowKey: string;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly actions: readonly ConversationSwipeAction[];
  readonly children: ReactNode;
}

interface SwipeGesture {
  pointerId: number;
  startX: number;
  startY: number;
  baseOffset: number;
  axis: 'x' | 'y' | null;
  lastOffset: number;
  dragged: boolean;
}

/**
 * WeChat-style left-swipe reveal for a single conversation row. The row owns
 * only the gesture/transform; the parent owns which row is open so at most
 * one row stays revealed. Vertical panning is left to the scroll container via
 * `touch-action: pan-y`.
 */
export function ConversationSwipeRow({
  rowKey,
  open,
  onOpenChange,
  actions,
  children,
}: ConversationSwipeRowProps) {
  const revealWidth = actions.length * CONVERSATION_SWIPE_ACTION_WIDTH;
  const [dragOffset, setDragOffset] = useState<number | null>(null);
  const gestureRef = useRef<SwipeGesture | null>(null);
  const suppressClickRef = useRef(false);

  const restingOffset = open ? -revealWidth : 0;
  const offset = dragOffset ?? restingOffset;

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    gestureRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      baseOffset: restingOffset,
      axis: null,
      lastOffset: restingOffset,
      dragged: false,
    };
    suppressClickRef.current = false;
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is a progressive enhancement; touch already implicit-captures.
    }
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    const deltaX = event.clientX - gesture.startX;
    const deltaY = event.clientY - gesture.startY;
    if (!gesture.axis) {
      if (Math.abs(deltaX) < 6 && Math.abs(deltaY) < 6) return;
      gesture.axis = Math.abs(deltaX) > Math.abs(deltaY) ? 'x' : 'y';
    }
    if (gesture.axis !== 'x') return;
    gesture.dragged = true;
    const next = clampSwipeOffset(gesture.baseOffset + deltaX, revealWidth);
    gesture.lastOffset = next;
    setDragOffset(next);
  };

  const finishGesture = (event: ReactPointerEvent<HTMLDivElement>) => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    gestureRef.current = null;
    if (gesture.axis === 'x' && gesture.dragged) {
      suppressClickRef.current = true;
      onOpenChange(shouldSnapSwipeOpen(gesture.lastOffset, revealWidth));
    }
    setDragOffset(null);
  };

  const handleClickCapture = (event: React.MouseEvent<HTMLDivElement>) => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    // Tapping an already-revealed row closes the actions instead of opening it.
    if (open) {
      event.preventDefault();
      event.stopPropagation();
      onOpenChange(false);
    }
  };

  return (
    <div
      className="conversation-swipe"
      data-conversation-swipe={rowKey}
      // Declare horizontal pan ownership to the shell tab swiper
      // (useMobileTabSwipe): without this the same left drag both reveals
      // actions and, past its threshold, switches Chat -> Moments.
      data-mobile-swipe="exclude"
      data-swipe-open={open ? 'true' : 'false'}
    >
      <div className="conversation-swipe-actions" aria-hidden={!open}>
        {actions.map((action) => (
          <button
            key={action.key}
            type="button"
            className={`conversation-swipe-action is-${action.tone}`}
            tabIndex={open ? 0 : -1}
            onClick={() => {
              onOpenChange(false);
              action.onActivate();
            }}
          >
            {action.label}
          </button>
        ))}
      </div>
      <div
        className="conversation-swipe-front"
        style={{
          transform: `translate3d(${offset}px, 0, 0)`,
          transition: dragOffset === null ? 'transform 260ms cubic-bezier(0.22, 1, 0.36, 1)' : 'none',
        }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishGesture}
        onPointerCancel={finishGesture}
        onClickCapture={handleClickCapture}
      >
        {children}
      </div>
    </div>
  );
}
