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
  /** Forward wheel events over the rail to the transcript scroller. */
  onWheelScroll?: (deltaY: number) => void;
}

/**
 * Compact centre-packed request rail (prototype candidate).
 *
 * Geometry is deliberately simple and fixed-gap:
 *  - clear gap between dashes stays within [GAP_MIN, GAP_MAX] px;
 *  - the whole pack is always centred ("向中心挤");
 *  - the pack is allowed to occupy at most BAND_RATIO of the lane height,
 *    i.e. it extends no more than 30% above/below the centre;
 *  - when there are too many turns to fit that band at the minimum gap, the
 *    track translates to follow the active turn and the outer dashes fade via
 *    the rail mask ("超出部分虚化 + 滚动").
 *
 * The active turn is driven by transcript scroll (activeId); it is emphasised
 * by width and carries a proximity magnet so scrolling always shows "which
 * turn am I on". Pointer hover only previews a card and never owns selection.
 */
const THICK = 2; // dash thickness (quiet indicator)
const GAP_MIN = 4; // smallest clear gap between dashes
const GAP_MAX = 7; // largest clear gap between dashes
const BAND_RATIO = 0.6; // max share of lane height for the solid centre band
const BASE_W = 8; // resting dash length (short)
const MAX_W = 15; // active / nearest dash length (still compact)
const IDLE_W = 3; // collapsed length when idle (~1/3)
const IDLE_CURRENT_W = 6.5; // the current-turn nub stays horizontally longer
const BASE_H = 2;
const MAX_H = 3.2;
const IDLE_H = 1.1; // collapsed thickness when idle
const LIFT_SPRING = 0.24;
const OFFSET_SPRING = 0.16;
const CARD_SPRING = 0.28;
const ENGAGE_SPRING = 0.14;
const SCROLL_PULSE_MS = 1100;
const INDEX_RADIUS = 2.1; // tight scroll magnet: current + immediate neighbours

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

interface RailMetrics {
  gap: number;
  pitch: number;
  trackHeight: number;
  pointerRadius: number;
}

const reduceMotion = () =>
  typeof window !== 'undefined' &&
  window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export function PianoRequestIndex({
  items, activeId, onNavigate, label, placement = 'right', onWheelScroll,
}: PianoRequestIndexProps) {
  const rootRef = useRef<HTMLElement | null>(null);
  const railRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const keysRef = useRef<Array<HTMLSpanElement | null>>([]);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const cardQRef = useRef<HTMLDivElement | null>(null);
  const cardARef = useRef<HTMLDivElement | null>(null);
  const cardTimeRef = useRef<HTMLSpanElement | null>(null);
  const cardChipRef = useRef<HTMLSpanElement | null>(null);
  const haloRef = useRef<HTMLSpanElement | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const count = items.length;
  const geometry = useRef<Array<{ cy: number; lift: number }>>([]);
  const metricsRef = useRef<RailMetrics>({ gap: GAP_MAX, pitch: THICK + GAP_MAX, trackHeight: 0, pointerRadius: 26 });
  const magnetY = useRef<number | null>(null);
  const offset = useRef(0);
  const cardY = useRef(0);
  const engage = useRef(0); // 0 = collapsed idle nubs, 1 = full indicator
  const scrollPulseUntil = useRef(0);
  const activeIndexRef = useRef(0);
  const cursorIndex = useRef<number | null>(null);

  const activeIndex = useMemo(() => {
    const found = items.findIndex(item => item.id === activeId);
    return found >= 0 ? found : 0;
  }, [items, activeId]);

  useEffect(() => { activeIndexRef.current = activeIndex; }, [activeIndex]);

  // A turn change means the transcript scrolled: keep the rail expanded for a
  // short pulse, then let it collapse back to quiet idle nubs.
  useEffect(() => {
    scrollPulseUntil.current = performance.now() + SCROLL_PULSE_MS;
  }, [activeIndex]);

  // Build per-key geometry slots once per item count.
  useEffect(() => {
    geometry.current = items.map(() => ({ cy: 0, lift: 0 }));
    keysRef.current = keysRef.current.slice(0, items.length);
  }, [items.length]);

  const layout = useCallback(() => {
    const rail = railRef.current;
    if (!rail) return;
    const h = rail.clientHeight || 320;
    const n = Math.max(1, count);
    const bandHeight = h * BAND_RATIO;
    // Gap that would make the pack exactly fill the centre band; clamp to the
    // allowed seam range so a handful of turns stays tight and centred.
    const fitGap = n > 1 ? (bandHeight - n * THICK) / (n - 1) : GAP_MAX;
    const gap = clamp(fitGap, GAP_MIN, GAP_MAX);
    const pitch = THICK + gap;
    const trackHeight = n * THICK + (n - 1) * gap;
    const metrics: RailMetrics = {
      gap,
      pitch,
      trackHeight,
      pointerRadius: clamp(pitch * 3, 18, 26),
    };
    metricsRef.current = metrics;

    geometry.current.forEach((slot, i) => { slot.cy = i * pitch + THICK / 2; });
    keysRef.current.forEach((key, i) => {
      if (key) key.style.top = `${geometry.current[i]?.cy ?? 0}px`;
    });

    if (haloRef.current) {
      const diameter = metrics.pointerRadius * 2;
      haloRef.current.style.width = `${diameter}px`;
      haloRef.current.style.height = `${diameter}px`;
      haloRef.current.style.margin = `${-metrics.pointerRadius}px 0 0 ${-metrics.pointerRadius}px`;
    }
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

  // Keep the track offset correct when the active turn jumps (navigation).
  useEffect(() => {
    layout();
  }, [activeIndex, layout]);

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
    }, 160);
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

  // Non-passive wheel forwarding so the rail can scrub the transcript without
  // also scrolling the portal page.
  useEffect(() => {
    const rail = railRef.current;
    if (!rail || !onWheelScroll) return;
    const handleWheel = (event: WheelEvent) => {
      event.preventDefault();
      onWheelScroll(event.deltaY);
    };
    rail.addEventListener('wheel', handleWheel, { passive: false });
    return () => rail.removeEventListener('wheel', handleWheel);
  }, [onWheelScroll]);

  // Animation loop: scroll-driven width magnet + centre-following track.
  useEffect(() => {
    let frame = 0;
    const tick = () => {
      if (!rootRef.current?.isConnected) return;
      const reduce = reduceMotion();
      const geom = geometry.current;
      const m = metricsRef.current;
      const h = railRef.current?.clientHeight || 320;
      const activeIdx = activeIndexRef.current;

      // Track translation: centre the whole pack when it fits, otherwise
      // follow the active turn and clamp to the overflow range.
      let targetOffset: number;
      if (m.trackHeight <= h) {
        targetOffset = (h - m.trackHeight) / 2;
      } else {
        const activeCenter = (activeIdx * m.pitch) + THICK / 2;
        const desired = h / 2 - activeCenter;
        targetOffset = clamp(desired, h - m.trackHeight, 0);
      }
      offset.current += (targetOffset - offset.current) * (reduce ? 1 : OFFSET_SPRING);
      if (trackRef.current) {
        trackRef.current.style.transform = `translate3d(0, ${offset.current.toFixed(2)}px, 0)`;
      }

      let pointerBest = -1;
      let pointerBestLift = 0;
      // While the pointer is on the rail it owns the magnet so the scroll
      // current bar does not leave a second, disconnected focal point.
      const pointerEngaged = magnetY.current !== null;

      // Expand on hover or shortly after a scroll-driven turn change; otherwise
      // collapse to tiny idle nubs so the rail never competes with content.
      const engagedTarget = pointerEngaged || performance.now() < scrollPulseUntil.current ? 1 : 0;
      engage.current += (engagedTarget - engage.current) * (reduce ? 1 : ENGAGE_SPRING);
      const engagement = engage.current;

      geom.forEach((slot, i) => {
        // Scroll magnet: a smooth width falloff around the active turn. This is
        // what makes the current position legible while the transcript scrolls.
        const indexDistance = Math.abs(i - activeIdx);
        const scrollProximity = Math.max(0, 1 - indexDistance / INDEX_RADIUS);
        const scrollTarget = Math.pow(scrollProximity, 1.4);

        // Pointer magnet in rail viewport coordinates.
        let pointerTarget = 0;
        if (magnetY.current !== null) {
          const viewCenter = slot.cy + offset.current;
          const distance = Math.abs(viewCenter - magnetY.current);
          const proximity = Math.max(0, 1 - distance / m.pointerRadius);
          pointerTarget = Math.pow(proximity, 1.5);
          if (pointerTarget > pointerBestLift) {
            pointerBestLift = pointerTarget;
            pointerBest = i;
          }
        }

        const target = pointerEngaged ? pointerTarget : scrollTarget;
        slot.lift += (target - slot.lift) * (reduce ? 1 : LIFT_SPRING);
        const lift = slot.lift * engagement;
        const key = keysRef.current[i];
        if (key) {
          const isCurrent = i === activeIdx;
          // Idle nubs -> full dashes; the current turn stays horizontally longer
          // so position is readable while collapsed (length, not thickness).
          const idleWidth = isCurrent ? IDLE_CURRENT_W : IDLE_W;
          const restingWidth = idleWidth + (BASE_W - idleWidth) * engagement;
          const restingHeight = IDLE_H + (BASE_H - IDLE_H) * engagement;
          const width = restingWidth + (MAX_W - BASE_W) * lift;
          const height = restingHeight + (MAX_H - BASE_H) * lift;
          key.style.width = `${width.toFixed(2)}px`;
          key.style.height = `${height.toFixed(2)}px`;
          key.style.transform = `translateY(-50%) scaleY(${1 + 0.12 * lift})`;
          key.classList.toggle('pa-piano-key--current', isCurrent);
          key.classList.toggle('pa-piano-key--hot', lift > 0.18);
          key.classList.toggle('pa-piano-key--top', lift > 0.72);
        }
      });

      // Preview card is pointer-only; scroll never pops it open.
      const card = cardRef.current;
      if (card) {
        const pointerActive = magnetY.current !== null && pointerBest >= 0 && pointerBestLift > 0.12;
        if (pointerActive) {
          const item = items[pointerBest];
          if (item) {
            if (cardQRef.current) cardQRef.current.textContent = item.label;
            if (cardARef.current) cardARef.current.textContent = item.description ?? '';
            if (cardTimeRef.current) cardTimeRef.current.textContent = item.timeLabel ?? '';
            if (cardChipRef.current) cardChipRef.current.textContent = `TURN ${String(pointerBest + 1).padStart(2, '0')}`;
          }
          const targetY = (geom[pointerBest]?.cy ?? 0) + offset.current;
          cardY.current += (targetY - cardY.current) * (reduce ? 1 : CARD_SPRING);
          card.style.top = `${cardY.current}px`;
          card.classList.add('is-on');
          rootRef.current?.setAttribute('data-active-index', String(activeIdx));
        } else {
          card.classList.remove('is-on');
        }
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [items]);

  useEffect(() => () => clearCloseTimer(), [clearCloseTimer]);

  const navigateIndex = useCallback((index: number) => {
    const item = items[index];
    if (item) onNavigate(item.id);
  }, [items, onNavigate]);

  const handleKeyDown = useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
      event.preventDefault();
      cursorIndex.current = Math.min(count - 1, (cursorIndex.current ?? activeIndex) + 1);
      navigateIndex(cursorIndex.current);
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
      event.preventDefault();
      cursorIndex.current = Math.max(0, (cursorIndex.current ?? activeIndex) - 1);
      navigateIndex(cursorIndex.current);
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      navigateIndex(cursorIndex.current ?? activeIndexRef.current);
    }
  }, [activeIndex, count, navigateIndex]);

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
        <div ref={trackRef} className="pa-piano-track">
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
          onClick={() => navigateIndex(activeIndexRef.current)}
        >
          跳转到该会话 ↵
        </button>
      </div>
    </nav>
  );
}
