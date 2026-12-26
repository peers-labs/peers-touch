import { geometry } from '@peers-touch/ui-tokens';

/**
 * Global scroll-activity signal for plain scroll regions that do not use the
 * owned `ScrollArea` primitive.
 *
 * `ScrollArea` owns `data-scrollbar-active` through its viewport ref and
 * timer so React commits cannot delay idle paint. Every other scroll host
 * (legacy panels, settings surfaces, the dashboard, document root) gets the same
 * scroll-driven reveal contract from this single delegated controller:
 *
 * - a real scroll event marks the scrolling element active and arms an idle
 *   hide timer;
 * - a pointer press inside a scrollbar gutter keeps the host active for the
 *   duration of the drag, so a stationary thumb hold is never faded out;
 * - only paint state changes. No width, display, overflow or geometry is
 *   touched, so the reserved gutter and content width stay stable.
 *
 * The matching skin lives in the app-global scrollbar CSS and keys off
 * `[data-pt-scroll-active='true']`.
 */
export const SCROLL_ACTIVE_ATTRIBUTE = 'data-pt-scroll-active';

export interface ScrollbarActivityHandle {
  destroy: () => void;
}

interface InstallOptions {
  idleDelay?: number;
  /** Gutter hit width in px; defaults to the shared scrollbar geometry. */
  gutter?: number;
}

export function installGlobalScrollbarActivity(options: InstallOptions = {}): ScrollbarActivityHandle {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return { destroy: () => undefined };
  }

  const idleDelay = options.idleDelay ?? geometry.scrollbar.idleDelay;
  const gutter = options.gutter ?? geometry.scrollbar.gutter;
  const timers = new Map<HTMLElement, ReturnType<typeof setTimeout>>();
  const dragging = new Set<HTMLElement>();

  const scheduleHide = (element: HTMLElement) => {
    const existing = timers.get(element);
    if (existing !== undefined) clearTimeout(existing);
    const timer = setTimeout(() => {
      timers.delete(element);
      // An active thumb drag owns visibility until pointer release.
      if (dragging.has(element)) return;
      element.removeAttribute(SCROLL_ACTIVE_ATTRIBUTE);
    }, idleDelay);
    timers.set(element, timer);
  };

  const markActive = (element: HTMLElement) => {
    element.setAttribute(SCROLL_ACTIVE_ATTRIBUTE, 'true');
    scheduleHide(element);
  };

  const scrollTarget = (target: EventTarget | null): HTMLElement | null => {
    if (target instanceof HTMLElement) return target;
    if (target === document && document.scrollingElement instanceof HTMLElement) {
      return document.scrollingElement;
    }
    return null;
  };

  const onScroll = (event: Event) => {
    const element = scrollTarget(event.target);
    if (element) markActive(element);
  };

  const scrollHostAt = (target: EventTarget | null, clientX: number, clientY: number): HTMLElement | null => {
    let node: Element | null = target instanceof Element ? target : null;
    while (node && node !== document.documentElement && node !== document.body) {
      if (node instanceof HTMLElement
        && (node.scrollHeight > node.clientHeight || node.scrollWidth > node.clientWidth)) {
        const bounds = node.getBoundingClientRect();
        const inVerticalGutter = node.scrollHeight > node.clientHeight
          && clientX >= bounds.right - gutter;
        const inHorizontalGutter = node.scrollWidth > node.clientWidth
          && clientY >= bounds.bottom - gutter;
        if (inVerticalGutter || inHorizontalGutter) return node;
      }
      node = node.parentElement;
    }
    return null;
  };

  const onPointerDown = (event: PointerEvent) => {
    const host = scrollHostAt(event.target, event.clientX, event.clientY);
    if (!host) return;
    dragging.add(host);
    markActive(host);
  };

  const releaseDrags = () => {
    for (const element of dragging) scheduleHide(element);
    dragging.clear();
  };

  // Scroll events do not bubble; the capture-phase document listener still
  // observes them on the way down to the scrolling element.
  document.addEventListener('scroll', onScroll, true);
  document.addEventListener('pointerdown', onPointerDown, true);
  window.addEventListener('pointerup', releaseDrags);
  window.addEventListener('pointercancel', releaseDrags);

  return {
    destroy() {
      document.removeEventListener('scroll', onScroll, true);
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('pointerup', releaseDrags);
      window.removeEventListener('pointercancel', releaseDrags);
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
      dragging.clear();
    },
  };
}
