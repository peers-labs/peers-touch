import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import './piano-request-index.css';

export interface PianoIndexItem {
  id: string;
  label: string;
  description?: string;
  timeLabel?: string;
}

export interface PianoRequestIndexProps {
  items: readonly PianoIndexItem[];
  activeId?: string | null;
  onNavigate: (id: string) => void;
  label: string;
  placement?: 'left' | 'right';
}

/** Fixed dash pitch; kept in sync with the CSS custom property. */
const PITCH = 28;
const PAD_TOP = 26;
const BASE_W = 15;
const MAX_W = 44;
const BASE_H = 3;
const MAX_H = 7;
const INFLUENCE_RADIUS = 120;
const SPRING = 0.22;
const CARD_SPRING = 0.28;

const reduceMotion = () =>
  typeof window !== 'undefined' &&
  window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/**
 * Piano-magnetic request rail (prototype candidate).
 *
 * Every turn is a horizontal dash on a fixed pitch. A magnet (pointer Y)
 * lifts neighbouring dashes by a distance falloff; the nearest dash is the
 * "top" key and owns a preview card whose vertical centre tracks that key.
 * This is a draft interaction prototype — the proven mechanics are intended
 * to land in the shared @peers-touch/ui ConversationIndex after confirmation.
 */
export function PianoRequestIndex({
  items, activeId, onNavigate, label, placement = 'right',
}: PianoRequestIndexProps) {
  const rootRef = useRef<HTMLElement | null>(null);
  const railRef = useRef<HTMLDivElement | null>(null);
  const keysRef = useRef<Array<HTMLSpanElement | null>>([]);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const cardQRef = useRef<HTMLDivElement | null>(null);
  const cardARef = useRef<HTMLDivElement | null>(null);
  const cardTimeRef = useRef<HTMLSpanElement | null>(null);
  const cardChipRef = useRef<HTMLSpanElement | null>(null);
  const haloRef = useRef<HTMLSpanElement | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const count = items.length;
  const geometry = useRef<Array<{ cy: number; lift: number; target: number }>>([]);
  const magnetY = useRef<number | null>(null);
  const cardY = useRef(0);
  const cardVisible = useRef(false);
  const activeIndexRef = useRef(0);
  const cursorIndex = useRef<number | null>(null);

  const activeIndex = useMemo(() => {
    const found = items.findIndex(item => item.id === activeId);
    return found >= 0 ? found : 0;
  }, [items, activeId]);

  // Build the per-key geometry slots once per item count.
  useEffect(() => {
    geometry.current = items.map(() => ({ cy: 0, lift: 0, target: 0 }));
    keysRef.current = keysRef.current.slice(0, items.length);
  }, [items.length]);

  const layout = useCallback(() => {
    const rail = railRef.current;
    if (!rail) return;
    const h = rail.clientHeight;
    const total = Math.max(0, (count - 1) * PITCH);
    const start = Math.max(PAD_TOP, (h - total) / 2);
    geometry.current.forEach((slot, i) => { slot.cy = start + i * PITCH; });
  }, [count]);

  useLayoutEffect(() => {
    layout();
    const rail = railRef.current;
    if (!rail || typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', layout);
      return () => window.removeEventListener('resize', layout);
    }
    const observer = new ResizeObserver(layout);
    observer.observe(rail);
    return () => observer.disconnect();
  }, [layout]);

  const clearCloseTimer = useCallback(() => {
    if (closeTimer.current !== null) {
      clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  }, []);

  const scheduleClose = useCallback(() => {
    clearCloseTimer();
    closeTimer.current = setTimeout(() => {
      magnetY.current = null;
      if (haloRef.current) haloRef.current.style.opacity = '0';
    }, 180);
  }, [clearCloseTimer]);

  const setMagnetFromClientY = useCallback((clientY: number) => {
    const rail = railRef.current;
    if (!rail) return;
    const rect = rail.getBoundingClientRect();
    magnetY.current = clientY - rect.top;
    if (haloRef.current) {
      haloRef.current.style.top = `${magnetY.current}px`;
      haloRef.current.style.opacity = '1';
    }
  }, []);

  // Animation loop: proximity lift + card centre tracking.
  useEffect(() => {
    let frame = 0;
    const tick = () => {
      if (!rootRef.current?.isConnected) return;
      const reduce = reduceMotion();
      const geom = geometry.current;
      let best = -1;
      let bestLift = 0;

      geom.forEach((slot, i) => {
        let target = 0;
        if (magnetY.current !== null) {
          const distance = Math.abs(slot.cy - magnetY.current);
          const proximity = Math.max(0, 1 - distance / INFLUENCE_RADIUS);
          target = Math.pow(proximity, 1.5);
        }
        slot.target = target;
        slot.lift += (target - slot.lift) * (reduce ? 1 : SPRING);
        const lift = slot.lift;
        const key = keysRef.current[i];
        if (key) {
          const width = BASE_W + (MAX_W - BASE_W) * lift;
          const height = BASE_H + (MAX_H - BASE_H) * lift;
          key.style.width = `${width.toFixed(2)}px`;
          key.style.height = `${height.toFixed(2)}px`;
          key.style.top = `${slot.cy}px`;
          key.style.transform = `translate(-50%, -50%) scaleY(${1 + 0.15 * lift})`;
          key.classList.toggle('pa-piano-key--hot', lift > 0.18);
          key.classList.toggle('pa-piano-key--top', lift > 0.72);
        }
        if (lift > bestLift) {
          bestLift = lift;
          best = i;
        }
      });

      const show = best >= 0 && bestLift > 0.12;
      const card = cardRef.current;
      if (card) {
        if (show) {
          activeIndexRef.current = best;
          const item = items[best];
          if (item) {
            if (cardQRef.current) cardQRef.current.textContent = item.label;
            if (cardARef.current) cardARef.current.textContent = item.description ?? '';
            if (cardTimeRef.current) cardTimeRef.current.textContent = item.timeLabel ?? '';
            if (cardChipRef.current) cardChipRef.current.textContent = `TURN ${String(best + 1).padStart(2, '0')}`;
          }
          const targetY = geom[best]?.cy ?? 0;
          cardY.current += (targetY - cardY.current) * (reduce ? 1 : CARD_SPRING);
          card.style.top = `${cardY.current}px`;
          card.classList.add('is-on');
          cardVisible.current = true;
          rootRef.current?.setAttribute('data-active-index', String(best));
        } else {
          card.classList.remove('is-on');
          cardVisible.current = false;
        }
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [items]);

  useEffect(() => () => clearCloseTimer(), [clearCloseTimer]);

  const handleKeyDown = useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
      event.preventDefault();
      cursorIndex.current = Math.min(count - 1, (cursorIndex.current ?? activeIndex) + 1);
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
      event.preventDefault();
      cursorIndex.current = Math.max(0, (cursorIndex.current ?? activeIndex) - 1);
    } else if (event.key === 'Enter' || event.key === ' ') {
      const index = cursorIndex.current ?? activeIndexRef.current;
      const item = items[index];
      if (item) { event.preventDefault(); onNavigate(item.id); }
      return;
    } else {
      return;
    }
    const index = cursorIndex.current ?? 0;
    const slot = geometry.current[index];
    if (slot) {
      magnetY.current = slot.cy;
      if (haloRef.current) {
        haloRef.current.style.top = `${slot.cy}px`;
        haloRef.current.style.opacity = '1';
      }
    }
  }, [activeIndex, count, items, onNavigate]);

  if (!count) return null;

  return (
    <nav
      ref={rootRef}
      className="pa-piano-index"
      data-pt-conversation-index
      data-placement={placement}
      data-piano-magnetic
      aria-label={label}
    >
      <div
        ref={railRef}
        className="pa-piano-rail"
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={count - 1}
        aria-valuenow={activeIndex}
        onPointerMove={event => { if (event.pointerType === 'mouse') { clearCloseTimer(); setMagnetFromClientY(event.clientY); } }}
        onPointerEnter={event => { if (event.pointerType === 'mouse') setMagnetFromClientY(event.clientY); }}
        onPointerLeave={scheduleClose}
        onKeyDown={handleKeyDown}
      >
        <span ref={haloRef} className="pa-piano-halo" aria-hidden="true" />
        {items.map((item, index) => (
          <span
            key={item.id}
            ref={node => { keysRef.current[index] = node; }}
            className="pa-piano-key"
            data-index={index}
            data-current={index === activeIndex || undefined}
            onClick={() => onNavigate(item.id)}
          />
        ))}
      </div>

      <div
        ref={cardRef}
        className="pa-piano-card"
        role="tooltip"
        onPointerEnter={clearCloseTimer}
        onPointerLeave={scheduleClose}
      >
        <span className="pa-piano-card__caret" aria-hidden="true" />
        <div className="pa-piano-card__top">
          <span ref={cardChipRef} className="pa-piano-card__chip">TURN 01</span>
          <span ref={cardTimeRef} className="pa-piano-card__time" />
        </div>
        <div ref={cardQRef} className="pa-piano-card__q" />
        <div ref={cardARef} className="pa-piano-card__a" />
        <button
          type="button"
          className="pa-piano-card__go"
          onClick={() => {
            const index = activeIndexRef.current;
            const item = items[index];
            if (item) onNavigate(item.id);
          }}
        >
          跳转到该会话 ↵
        </button>
      </div>
    </nav>
  );
}
