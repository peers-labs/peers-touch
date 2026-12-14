import { useEffect, type RefObject } from 'react';

/**
 * iOS-style edge pan-to-go-back. The mobile shell is a single WKWebView with
 * JS-driven navigation, so the native interactive-pop gesture cannot pop the
 * SPA stack. This owns only the extreme left-edge pan and commits on a
 * distance or fling threshold. Vertical scrolling, taps, inputs and nested
 * horizontal scrollers keep their own gestures.
 */
export const EDGE_BACK_EDGE_WIDTH = 24;
export const EDGE_BACK_SLOP = 12;
export const EDGE_BACK_COMMIT_DISTANCE = 56;
export const EDGE_BACK_VERTICAL_RATIO = 1.6;
export const EDGE_BACK_FLING_VELOCITY_PX_PER_MS = 0.4;

export interface EdgeBackCommitInput {
  /** Signed horizontal displacement (rightward from the left edge is positive). */
  readonly dx: number;
  readonly dy: number;
  readonly durationMs: number;
}

/** Pure commit decision so the gesture threshold is unit-testable. */
export function shouldCommitEdgeBack({ dx, dy, durationMs }: EdgeBackCommitInput): boolean {
  if (dx <= 0) return false;
  const absDy = Math.abs(dy);
  if (dx < EDGE_BACK_SLOP) return false;
  if (dx <= absDy * EDGE_BACK_VERTICAL_RATIO) return false;
  const velocity = durationMs > 0 ? dx / durationMs : 0;
  return dx >= EDGE_BACK_COMMIT_DISTANCE || velocity >= EDGE_BACK_FLING_VELOCITY_PX_PER_MS;
}

const OWNED_GESTURE_SELECTOR = [
  'input', 'textarea', 'select', '[contenteditable]:not([contenteditable="false"])',
  '[role="slider"]', 'audio', 'video', 'canvas', '.pt-field-frame',
  '[data-mobile-swipe="exclude"]',
].join(',');

function ownsHorizontalGesture(target: EventTarget | null, root: HTMLElement): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest(OWNED_GESTURE_SELECTOR)) return true;
  for (let node: Element | null = target; node && node !== root; node = node.parentElement) {
    const overflowX = root.ownerDocument.defaultView?.getComputedStyle(node).overflowX;
    if (overflowX && /auto|scroll/.test(overflowX) && node.scrollWidth > node.clientWidth + 1) {
      return true;
    }
  }
  return false;
}

interface EdgeBackGesture {
  identifier: number;
  startX: number;
  startY: number;
  startedAt: number;
  axis: 'pending' | 'horizontal';
}

/**
 * Attaches a left-edge pan recognizer to `root`. `onBack` is invoked once when
 * the pan commits; return a falsy value when there is no in-app back target so
 * the gesture is not consumed. The hook never prevents vertical scrolling.
 */
export function useEdgeSwipeBack(
  root: RefObject<HTMLElement | null>,
  onBack: () => boolean | void,
): void {
  useEffect(() => {
    const element = root.current;
    if (!element) return;
    let gesture: EdgeBackGesture | null = null;

    const reset = () => { gesture = null; };

    const handleStart = (event: TouchEvent) => {
      reset();
      if (event.touches.length !== 1 || event.defaultPrevented) return;
      const touch = event.touches[0];
      // Only the extreme left screen edge starts a back pan. clientX is viewport
      // relative; the shell root is full-bleed so this matches the visual edge.
      if (touch.clientX > EDGE_BACK_EDGE_WIDTH) return;
      if (ownsHorizontalGesture(event.target, element)) return;
      gesture = {
        identifier: touch.identifier,
        startX: touch.clientX,
        startY: touch.clientY,
        startedAt: event.timeStamp,
        axis: 'pending',
      };
    };

    const handleMove = (event: TouchEvent) => {
      const current = gesture;
      if (!current || event.touches.length !== 1) return;
      const touch = Array.from(event.touches).find(item => item.identifier === current.identifier);
      if (!touch) { reset(); return; }
      const dx = touch.clientX - current.startX;
      const dy = touch.clientY - current.startY;
      if (current.axis === 'pending') {
        if (Math.abs(dx) >= EDGE_BACK_SLOP && dx > Math.abs(dy) * EDGE_BACK_VERTICAL_RATIO) {
          current.axis = 'horizontal';
        } else if (Math.abs(dy) >= EDGE_BACK_SLOP) {
          reset();
        }
      }
      // Consume only a recognized horizontal edge pan so the WebView does not
      // try to navigate or select while dragging; vertical scroll stays free.
      if (current.axis === 'horizontal' && event.cancelable) event.preventDefault();
    };

    const handleEnd = (event: TouchEvent) => {
      const current = gesture;
      reset();
      if (!current || event.touches.length !== 0 || current.axis !== 'horizontal') return;
      const touch = Array.from(event.changedTouches).find(item => item.identifier === current.identifier);
      if (!touch) return;
      const dx = touch.clientX - current.startX;
      const dy = touch.clientY - current.startY;
      const durationMs = Math.max(1, event.timeStamp - current.startedAt);
      if (!shouldCommitEdgeBack({ dx, dy, durationMs })) return;
      const handled = onBack();
      if (handled !== false && event.cancelable) event.preventDefault();
    };

    element.addEventListener('touchstart', handleStart, { passive: true });
    element.addEventListener('touchmove', handleMove, { passive: false });
    element.addEventListener('touchend', handleEnd, { passive: false });
    element.addEventListener('touchcancel', reset, { passive: true });
    return () => {
      element.removeEventListener('touchstart', handleStart);
      element.removeEventListener('touchmove', handleMove);
      element.removeEventListener('touchend', handleEnd);
      element.removeEventListener('touchcancel', reset);
    };
  }, [root, onBack]);
}
