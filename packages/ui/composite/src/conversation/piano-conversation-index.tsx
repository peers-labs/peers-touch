import { Popover, Icon } from '@peers-touch/ui';
import {
  useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState,
  type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent,
} from 'react';

import type { ConversationIndexItem } from './conversation-index';
import './piano-conversation-index.css';

/**
 * Piano-magnetic conversation request rail.
 *
 * Port of the confirmed prototype geometry: a centre-packed dash column whose
 * clear seam is clamped to [4, 7] px. The pack occupies at most 60% of the
 * lane height; when the turns no longer fit at the minimum gap the track
 * translates to follow the committed active turn and the outer dashes fade
 * through the rail mask.
 *
 * Visual emphasis follows the committed scroll-spy index unless the pointer is
 * engaged, in which case the hovered dash owns the magnet. State is kept in
 * React for discrete focus/open/engagement transitions while the pointer halo
 * is written straight to its node so pointer movement never renders the list.
 */

export const PIANO_THICK = 2;
export const PIANO_GAP_MIN = 4;
export const PIANO_GAP_MAX = 7;
export const PIANO_BAND_RATIO = 0.6;
export const PIANO_BASE_W = 8;
export const PIANO_MAX_W = 15;
// Idle nubs stay readable at normal scale: long enough to read as a key column
// and thick enough to carry the current-turn cue, but still quieter than the
// engaged/hover dashes.
export const PIANO_IDLE_W = 4.5;
export const PIANO_IDLE_CURRENT_W = 9;
export const PIANO_IDLE_H = 1.7;
export const PIANO_BASE_H = 2;
export const PIANO_MAX_H = 3.2;
/** Keep the rail expanded for this long after a turn change. */
export const PIANO_SCROLL_PULSE_MS = 1100;
/** Tight index-unit magnet radius around the active/hovered turn. */
export const PIANO_MAGNET_RADIUS = 2.1;
/** Prototype measurement fallback for layouts that report zero height (SSR/jsdom). */
export const PIANO_DEFAULT_VIEWPORT_H = 320;
/** Grace period moving between rail and preview card. */
export const PIANO_HOVER_CLOSE_DELAY_MS = 200;

const clampNumber = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

export interface PianoRailMetrics {
  /** Clear gap between adjacent dashes after clamping the fit gap. */
  gap: number;
  /** Centre-to-centre distance: thickness + clear gap. */
  pitch: number;
  /** Height of the fully packed dash column. */
  trackHeight: number;
  /** Height available to the centre band before gap clamping. */
  bandHeight: number;
  /** Pixel radius of the pointer halo / proximity falloff. */
  pointerRadius: number;
}

/**
 * Derive the fixed piano geometry for a count and lane height.
 *
 * The fit gap would exactly fill the centre band; sparse histories therefore
 * clamp to GAP_MAX and dense ones to GAP_MIN. Every derived length stays
 * finite for zero/negative input so SSR and unmeasured layouts never emit NaN.
 */
export function pianoRailMetrics(count: number, viewportH: number): PianoRailMetrics {
  const n = Number.isFinite(count) ? Math.max(0, Math.trunc(count)) : 0;
  const h = Number.isFinite(viewportH) && viewportH > 0 ? viewportH : 0;
  const bandHeight = h * PIANO_BAND_RATIO;
  const fitGap = n > 1 ? (bandHeight - n * PIANO_THICK) / (n - 1) : PIANO_GAP_MAX;
  const gap = clampNumber(fitGap, PIANO_GAP_MIN, PIANO_GAP_MAX);
  const pitch = PIANO_THICK + gap;
  const trackHeight = n > 0 ? n * PIANO_THICK + (n - 1) * gap : 0;
  const pointerRadius = clampNumber(pitch * 3, 18, 26);
  return { gap, pitch, trackHeight, bandHeight, pointerRadius };
}

/**
 * Translate the pack so the active dash is centred when overflowing. When the
 * whole pack fits the viewport it is always centre-packed. The result is
 * clamped to [H - trackHeight, 0] so the track never reveals empty space.
 */
export function pianoTrackY(
  index: number,
  metrics: PianoRailMetrics,
  viewportH: number,
): number {
  const h = Number.isFinite(viewportH) ? viewportH : 0;
  const i = Number.isFinite(index) ? Math.max(0, Math.trunc(index)) : 0;
  if (metrics.trackHeight <= h) return (h - metrics.trackHeight) / 2;
  const activeCenter = i * metrics.pitch + PIANO_THICK / 2;
  const desired = h / 2 - activeCenter;
  return clampNumber(desired, h - metrics.trackHeight, 0);
}

/** Proximity falloff shared by the scroll and pointer magnets. */
function pianoProximity(indexDistance: number): number {
  return Math.pow(Math.max(0, 1 - indexDistance / PIANO_MAGNET_RADIUS), 1.4);
}

export interface PianoConversationRailProps {
  items: readonly ConversationIndexItem[];
  activeId?: string | null;
  onNavigate: (id: string) => void;
  /** Accessible name for the rail. */
  label: string;
  /** Side the preview card opens toward. */
  placement?: 'left' | 'right';
  disabled?: boolean;
  /** Localized visible label for the preview card go action. */
  navigateLabel?: string;
  /** Localized chip formatter; receives the 1-based turn number. */
  turnLabel?: (turnNumber: number) => string;
  /** Forward wheel deltas to the transcript scroller. */
  onWheelScroll?: (deltaY: number) => void;
}

/**
 * Opt-in piano rail. The outer <nav data-pt-conversation-index> contract is
 * owned by ConversationIndex; this renders the slider rail plus its portal
 * preview card.
 */
export function PianoConversationRail({
  items, activeId, onNavigate, label, placement = 'right', disabled = false,
  navigateLabel, turnLabel, onWheelScroll,
}: PianoConversationRailProps) {
  const count = items.length;
  const railRef = useRef<HTMLDivElement | null>(null);
  const haloRef = useRef<HTMLSpanElement | null>(null);
  const keyRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const cursorRef = useRef<number | null>(null);
  const pointerInsideRef = useRef(false);
  const pulseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pulseUntilRef = useRef(0);

  const [viewportH, setViewportH] = useState(PIANO_DEFAULT_VIEWPORT_H);
  // The mount pulse mirrors the prototype: the rail starts expanded.
  const [engaged, setEngaged] = useState(true);
  const [cardOpen, setCardOpen] = useState(false);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);

  const activeIndex = useMemo(() => {
    const found = items.findIndex(item => item.id === activeId);
    return found >= 0 ? found : 0;
  }, [items, activeId]);

  const metrics = useMemo(
    () => pianoRailMetrics(count, viewportH),
    [count, viewportH],
  );
  const trackY = useMemo(
    () => pianoTrackY(activeIndex, metrics, viewportH),
    [activeIndex, metrics, viewportH],
  );

  // Measure the live lane height; jsdom/SSR report 0 and keep the fallback so
  // geometry and tests stay deterministic.
  useLayoutEffect(() => {
    const rail = railRef.current;
    if (!rail) return;
    const update = () => {
      const height = rail.clientHeight;
      if (height > 0) setViewportH(height);
    };
    update();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', update);
      return () => window.removeEventListener('resize', update);
    }
    const observer = new ResizeObserver(update);
    observer.observe(rail);
    return () => observer.disconnect();
  }, []);

  // A committed turn change means the transcript moved: pulse the expanded
  // state for ~1100ms, then collapse unless the pointer owns the rail.
  useEffect(() => {
    pulseUntilRef.current = performance.now() + PIANO_SCROLL_PULSE_MS;
    setEngaged(true);
    if (pulseTimer.current !== null) clearTimeout(pulseTimer.current);
    pulseTimer.current = setTimeout(() => {
      pulseTimer.current = null;
      if (!pointerInsideRef.current) setEngaged(false);
    }, PIANO_SCROLL_PULSE_MS);
    return () => {
      if (pulseTimer.current !== null) clearTimeout(pulseTimer.current);
    };
  }, [activeIndex]);

  useEffect(() => () => {
    if (closeTimer.current !== null) clearTimeout(closeTimer.current);
    if (pulseTimer.current !== null) clearTimeout(pulseTimer.current);
  }, []);

  const clearCloseTimer = useCallback(() => {
    if (closeTimer.current !== null) {
      clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  }, []);

  const scheduleClose = useCallback(() => {
    clearCloseTimer();
    closeTimer.current = setTimeout(() => {
      closeTimer.current = null;
      pointerInsideRef.current = false;
      setCardOpen(false);
      setHoverIndex(null);
      // A scroll pulse may still own expansion; otherwise collapse to nubs.
      if (performance.now() >= pulseUntilRef.current) setEngaged(false);
    }, PIANO_HOVER_CLOSE_DELAY_MS);
  }, [clearCloseTimer]);

  const navigate = useCallback((index: number) => {
    if (disabled) return;
    const clamped = Math.max(0, Math.min(count - 1, index));
    const item = items[clamped];
    if (item) onNavigate(item.id);
  }, [count, disabled, items, onNavigate]);

  // Non-passive wheel forwarding only exists when the host wants to scrub the
  // transcript; preventDefault is required to stop the page scrolling too.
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

  const updateHalo = useCallback((clientY: number) => {
    const rail = railRef.current;
    const halo = haloRef.current;
    if (!rail || !halo) return;
    const rect = rail.getBoundingClientRect();
    halo.style.top = `${clientY - rect.top}px`;
    halo.style.opacity = '1';
  }, []);

  const indexFromClientY = useCallback((clientY: number): number => {
    const rail = railRef.current;
    if (!rail || count === 0) return activeIndex;
    const rect = rail.getBoundingClientRect();
    const localY = clientY - rect.top;
    const raw = (localY - trackY - PIANO_THICK / 2) / metrics.pitch;
    return Math.max(0, Math.min(count - 1, Math.round(raw)));
  }, [activeIndex, count, metrics.pitch, trackY]);

  const handlePointerMove = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled || event.pointerType !== 'mouse') return;
    clearCloseTimer();
    updateHalo(event.clientY);
    const index = indexFromClientY(event.clientY);
    setHoverIndex(previous => (previous === index ? previous : index));
    pointerInsideRef.current = true;
    setEngaged(true);
    setCardOpen(true);
  }, [clearCloseTimer, disabled, indexFromClientY, updateHalo]);

  const handlePointerEnter = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled || event.pointerType !== 'mouse') return;
    clearCloseTimer();
    pointerInsideRef.current = true;
    setEngaged(true);
    setCardOpen(true);
    updateHalo(event.clientY);
    const index = indexFromClientY(event.clientY);
    setHoverIndex(previous => (previous === index ? previous : index));
  }, [clearCloseTimer, disabled, indexFromClientY, updateHalo]);

  const handleKeyDown = useCallback((event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing || disabled) return;
    const current = cursorRef.current ?? activeIndex;
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowRight':
        event.preventDefault();
        cursorRef.current = Math.min(count - 1, current + 1);
        navigate(cursorRef.current);
        return;
      case 'ArrowUp':
      case 'ArrowLeft':
        event.preventDefault();
        cursorRef.current = Math.max(0, current - 1);
        navigate(cursorRef.current);
        return;
      case 'Home':
        event.preventDefault();
        cursorRef.current = 0;
        navigate(0);
        return;
      case 'End':
        event.preventDefault();
        cursorRef.current = count - 1;
        navigate(count - 1);
        return;
      case 'Enter':
      case ' ':
        event.preventDefault();
        navigate(current);
        return;
      default:
        return;
    }
  }, [activeIndex, count, disabled, navigate]);

  const handleDashClick = useCallback((index: number, event: React.MouseEvent<HTMLSpanElement>) => {
    // Stop the Popover trigger's own click-to-toggle so a dash click navigates
    // instead of flipping the preview card.
    event.stopPropagation();
    navigate(index);
  }, [navigate]);

  // Clicks on the rail/track/gap resolve through the same geometry as hover.
  // Dash clicks carry their exact bound index and stop propagation; the
  // closest guard only covers a key-originated event that still reaches here.
  const handleRailClick = useCallback((event: ReactMouseEvent<HTMLDivElement>) => {
    if (disabled) return;
    if ((event.target as HTMLElement | null)?.closest?.('.pt-piano-key')) return;
    navigate(indexFromClientY(event.clientY));
  }, [disabled, indexFromClientY, navigate]);

  const previewIndex = hoverIndex ?? activeIndex;
  const previewItem = items[previewIndex];
  const positionAnchor = hoverIndex !== null ? keyRefs.current[hoverIndex] : null;
  const chipText = turnLabel
    ? turnLabel(previewIndex + 1)
    : String(previewIndex + 1).padStart(2, '0');

  if (!count) return null;

  const haloDiameter = metrics.pointerRadius * 2;

  const card = (
    <div
      className="pt-piano-card"
      onPointerEnter={clearCloseTimer}
      onPointerLeave={scheduleClose}
    >
      <span className="pt-piano-card__caret" aria-hidden="true" />
      <div className="pt-piano-card__top">
        <span className="pt-piano-card__chip">{chipText}</span>
      </div>
      <div className="pt-piano-card__q">{previewItem?.label ?? ''}</div>
      {previewItem?.description ? (
        <div className="pt-piano-card__a">{previewItem.description}</div>
      ) : null}
      <button
        type="button"
        className="pt-piano-card__go"
        aria-label={navigateLabel ?? label}
        onClick={() => {
          clearCloseTimer();
          setCardOpen(false);
          setHoverIndex(null);
          navigate(previewIndex);
        }}
      >
        {navigateLabel ? <span className="pt-piano-card__go-label">{navigateLabel}</span> : null}
        <Icon iconId="corner-up-left" size={14} aria-hidden="true" />
      </button>
    </div>
  );

  return (
    <Popover
      open={cardOpen}
      onOpenChange={next => {
        setCardOpen(next);
        if (!next) {
          pointerInsideRef.current = false;
          setHoverIndex(null);
        }
      }}
      placement={placement}
      label={label}
      className="pt-piano-card-popover"
      appearance="glass"
      centerAlong
      gap={8}
      positionAnchor={positionAnchor}
      content={card}
    >
      <div
        ref={railRef}
        className="pt-conversation-index-rail pt-piano-rail"
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={label}
        aria-orientation="vertical"
        aria-valuemin={0}
        aria-valuemax={count - 1}
        aria-valuenow={activeIndex}
        aria-disabled={disabled || undefined}
        data-pt-conversation-index-target={activeId ?? undefined}
        data-pt-piano-state={engaged ? 'engaged' : 'idle'}
        onPointerEnter={handlePointerEnter}
        onPointerMove={handlePointerMove}
        onPointerLeave={scheduleClose}
        onKeyDown={handleKeyDown}
        onClick={handleRailClick}
      >
        <span
          ref={haloRef}
          className="pt-piano-halo"
          aria-hidden="true"
          style={{
            width: `${haloDiameter}px`,
            height: `${haloDiameter}px`,
            margin: `${-metrics.pointerRadius}px 0 0 ${-metrics.pointerRadius}px`,
          }}
        />
        <div
          className="pt-piano-track"
          style={{ transform: `translate3d(0, ${trackY.toFixed(2)}px, 0)` }}
        >
          {items.map((item, index) => {
            const isCurrent = index === activeIndex;
            const magnetIndex = hoverIndex ?? activeIndex;
            const lift = pianoProximity(Math.abs(index - magnetIndex)) * (engaged ? 1 : 0);
            const idleWidth = isCurrent ? PIANO_IDLE_CURRENT_W : PIANO_IDLE_W;
            const restingWidth = idleWidth + (PIANO_BASE_W - idleWidth) * (engaged ? 1 : 0);
            const restingHeight = PIANO_IDLE_H + (PIANO_BASE_H - PIANO_IDLE_H) * (engaged ? 1 : 0);
            const width = restingWidth + (PIANO_MAX_W - PIANO_BASE_W) * lift;
            const height = restingHeight + (PIANO_MAX_H - PIANO_BASE_H) * lift;
            const centerY = index * metrics.pitch + PIANO_THICK / 2;
            return (
              <span
                key={item.id}
                ref={node => { keyRefs.current[index] = node; }}
                className={[
                  'pt-piano-key',
                  isCurrent ? 'pt-piano-key--current' : '',
                  lift > 0.18 ? 'pt-piano-key--hot' : '',
                  lift > 0.72 ? 'pt-piano-key--top' : '',
                ].filter(Boolean).join(' ')}
                data-index={index}
                data-current={isCurrent || undefined}
                style={{
                  top: `${centerY.toFixed(2)}px`,
                  width: `${width.toFixed(2)}px`,
                  height: `${height.toFixed(2)}px`,
                  transform: `translateY(-50%) scaleY(${(1 + 0.12 * lift).toFixed(3)})`,
                }}
                onPointerEnter={event => {
                  if (disabled || event.pointerType !== 'mouse') return;
                  clearCloseTimer();
                  pointerInsideRef.current = true;
                  setEngaged(true);
                  setCardOpen(true);
                  setHoverIndex(previous => (previous === index ? previous : index));
                }}
                onClick={event => handleDashClick(index, event)}
              />
            );
          })}
        </div>
      </div>
    </Popover>
  );
}
