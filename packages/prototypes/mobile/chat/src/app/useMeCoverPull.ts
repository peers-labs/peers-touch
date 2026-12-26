import { useEffect, type RefObject } from 'react';

const AXIS_THRESHOLD = 8;
const MAX_PULL = 112;
const INTERACTIVE = 'button, input, select, textarea, label, a, [role="button"]';

/** Me owns a vertical pull at its top edge; the shell still owns horizontal swipes. */
export function useMeCoverPull(ref: RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const page = ref.current;
    if (!page) return;
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let start: { x: number; y: number; kind: 'touch' | 'mouse'; claimed: boolean } | undefined;
    let frame = 0;

    const end = () => {
      start = undefined;
      cancelAnimationFrame(frame);
      page.removeAttribute('data-cover-pulling');
      page.style.removeProperty('--ptc-mobile-profile-cover-extension');
    };
    const begin = (x: number, y: number, target: EventTarget | null, kind: 'touch' | 'mouse') => {
      if (page.scrollTop > 0 || motion.matches
        || !(target instanceof Element) || target.closest(INTERACTIVE)) return;
      // Pointer previews should not convert a mouse drag on an unrelated setting.
      if (kind === 'mouse' && !target.closest('[data-me-profile]')) return;
      start = { x, y, kind, claimed: false };
    };
    const move = (x: number, y: number, event: Event, kind: 'touch' | 'mouse') => {
      if (!start || start.kind !== kind) return;
      const dx = Math.abs(x - start.x);
      const dy = y - start.y;
      if (!start.claimed) {
        if (Math.max(dx, Math.abs(dy)) < AXIS_THRESHOLD) return;
        if (dy <= dx * 1.25 || page.scrollTop > 0 || !event.cancelable) {
          end();
          return;
        }
        start.claimed = true;
        page.setAttribute('data-cover-pulling', '');
      }
      if (event.cancelable) event.preventDefault();
      event.stopPropagation();
      const distance = Math.max(0, dy - AXIS_THRESHOLD);
      const pull = MAX_PULL * distance / (distance + MAX_PULL);
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => page.style.setProperty('--ptc-mobile-profile-cover-extension', `${pull}px`));
    };
    const touchStart = (event: TouchEvent) => {
      end();
      const touch = event.touches[0];
      if (event.touches.length === 1) begin(touch.clientX, touch.clientY, event.target, 'touch');
    };
    const touchMove = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (event.touches.length !== 1) end();
      else move(touch.clientX, touch.clientY, event, 'touch');
    };
    const touchEnd = (event: TouchEvent) => {
      if (start?.kind !== 'touch') return;
      if (start.claimed) {
        if (event.cancelable) event.preventDefault();
        event.stopPropagation();
      }
      end();
    };
    const mouseStart = (event: MouseEvent) => {
      if (event.button === 0) begin(event.clientX, event.clientY, event.target, 'mouse');
    };
    const mouseMove = (event: MouseEvent) => {
      if (start?.kind !== 'mouse') return;
      if (!(event.buttons & 1)) end();
      else move(event.clientX, event.clientY, event, 'mouse');
    };
    page.addEventListener('touchstart', touchStart, { passive: true });
    page.addEventListener('touchmove', touchMove, { passive: false });
    page.addEventListener('touchend', touchEnd);
    page.addEventListener('touchcancel', touchEnd);
    page.addEventListener('mousedown', mouseStart);
    window.addEventListener('mousemove', mouseMove);
    window.addEventListener('mouseup', end);
    window.addEventListener('blur', end);
    motion.addEventListener('change', end);
    return () => {
      end();
      page.removeEventListener('touchstart', touchStart);
      page.removeEventListener('touchmove', touchMove);
      page.removeEventListener('touchend', touchEnd);
      page.removeEventListener('touchcancel', touchEnd);
      page.removeEventListener('mousedown', mouseStart);
      window.removeEventListener('mousemove', mouseMove);
      window.removeEventListener('mouseup', end);
      window.removeEventListener('blur', end);
      motion.removeEventListener('change', end);
    };
  }, [ref]);
}
