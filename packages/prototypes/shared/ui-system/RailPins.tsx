/**
 * RailPins — the primary-rail extension zone for pinned plugins.
 *
 * Pinned apps live in the middle of the 60px rail (between the primary nav
 * group and the bell/settings group). The zone is capped at 35% of the
 * remaining middle space; overflow scrolls with edge fades and no scrollbar /
 * border. Clicking a pin switches to the market rail tab and asks the mounted
 * MarketPane to open that app. Order is persisted and can be rearranged by
 * long-press drag, matching the launcher tile gesture.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import {
  reorderRailPins,
  removeRailPin,
  requestOpenRailPin,
  useRailPins,
} from '../../desktop/features/plugin-market/src/railPins';

const LONG_PRESS_MS = 420;
const MOVE_CANCEL_PX = 10;

export function RailPins({ onOpen }: { onOpen?: (id: string) => void }) {
  const pins = useRailPins();
  const zoneRef = useRef<HTMLDivElement>(null);
  const [maxHeight, setMaxHeight] = useState<number | undefined>(undefined);
  const [scroll, setScroll] = useState({ top: false, bottom: false });

  // Long-press drag reorder state (same gesture contract as launcher tiles).
  const pressTimer = useRef<number | null>(null);
  const pressOrigin = useRef<{ x: number; y: number } | null>(null);
  const dragIdRef = useRef<string | null>(null);
  const suppressClickRef = useRef(false);
  const [dragId, setDragId] = useState<string | null>(null);

  const updateScroll = () => {
    const el = zoneRef.current;
    if (!el) return;
    setScroll({
      top: el.scrollTop > 2,
      bottom: el.scrollTop + el.clientHeight < el.scrollHeight - 2,
    });
  };

  // Cap to 35% of the remaining middle space (the flex region between the
  // primary group and the bottom group).
  useLayoutEffect(() => {
    const zone = zoneRef.current;
    const middle = zone?.parentElement;
    if (!zone || !middle) return;
    const update = () => {
      setMaxHeight(Math.round(middle.clientHeight * 0.35));
      requestAnimationFrame(updateScroll);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(middle);
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pins.length]);

  // Compute the initial edge-fade state once layout/pins are known.
  useLayoutEffect(() => {
    updateScroll();
  }, [pins.length, maxHeight]);

  const clearPressTimer = () => {
    if (pressTimer.current !== null) {
      window.clearTimeout(pressTimer.current);
      pressTimer.current = null;
    }
  };

  const handlePointerMove = useCallback((event: PointerEvent) => {
    if (dragIdRef.current) {
      const over = document
        .elementFromPoint(event.clientX, event.clientY)
        ?.closest<HTMLElement>('.sk-rail-pin-entry[data-rail-pin-id]');
      const overId = over?.dataset.railPinId;
      if (overId) reorderRailPins(dragIdRef.current, overId);
      return;
    }
    const origin = pressOrigin.current;
    if (origin && Math.hypot(event.clientX - origin.x, event.clientY - origin.y) > MOVE_CANCEL_PX) {
      clearPressTimer();
      pressOrigin.current = null;
    }
  }, []);

  const handlePointerUp = useCallback(() => {
    const wasDragging = dragIdRef.current !== null;
    clearPressTimer();
    window.removeEventListener('pointermove', handlePointerMove);
    window.removeEventListener('pointerup', handlePointerUp);
    window.removeEventListener('pointercancel', handlePointerUp);
    if (wasDragging) suppressClickRef.current = true;
    dragIdRef.current = null;
    pressOrigin.current = null;
    setDragId(null);
  }, [handlePointerMove]);

  useEffect(() => () => {
    clearPressTimer();
    window.removeEventListener('pointermove', handlePointerMove);
    window.removeEventListener('pointerup', handlePointerUp);
    window.removeEventListener('pointercancel', handlePointerUp);
  }, [handlePointerMove, handlePointerUp]);

  const onPinPointerDown = (event: React.PointerEvent<HTMLButtonElement>, id: string) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    suppressClickRef.current = false;
    pressOrigin.current = { x: event.clientX, y: event.clientY };
    clearPressTimer();
    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    pressTimer.current = window.setTimeout(() => {
      dragIdRef.current = id;
      setDragId(id);
      suppressClickRef.current = true;
      try { navigator.vibrate?.(12); } catch { /* unsupported */ }
    }, LONG_PRESS_MS);
  };

  const onPinClick = (id: string) => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    requestOpenRailPin(id);
    onOpen?.(id);
  };

  if (pins.length === 0) return null;

  const mask = scroll.top && scroll.bottom
    ? 'linear-gradient(to bottom, transparent 0, #000 14px, #000 calc(100% - 14px), transparent 100%)'
    : scroll.top
      ? 'linear-gradient(to bottom, transparent 0, #000 14px, #000 100%)'
      : scroll.bottom
        ? 'linear-gradient(to bottom, #000 calc(100% - 14px), transparent 100%)'
        : undefined;

  return (
    <div
      ref={zoneRef}
      className="sk-rail-pins"
      data-rail-pins="true"
      style={{ maxHeight, WebkitMaskImage: mask, maskImage: mask }}
      onScroll={updateScroll}
      aria-label="已固定到一级菜单的插件，长按可拖动排序"
    >
      {pins.map((pin) => (
        <span
          className={`sk-rail-pin-entry${dragId === pin.id ? ' is-dragging' : ''}`}
          key={pin.id}
          data-rail-pin-id={pin.id}
        >
          <button
            type="button"
            className="sk-rail-pin"
            aria-label={`打开 ${pin.name}`}
            title={pin.name}
            aria-grabbed={dragId === pin.id || undefined}
            onPointerDown={(event) => onPinPointerDown(event, pin.id)}
            onClick={() => onPinClick(pin.id)}
          >
            <span
              className="sk-rail-pin-tile"
              style={{
                background: `linear-gradient(135deg, hsl(${pin.hue} 38% 42%), hsl(${pin.hue} 32% 30%))`,
              }}
            >
              {pin.label}
            </span>
          </button>
          <button
            type="button"
            className="sk-rail-pin-unpin"
            aria-label={`取消固定 ${pin.name}`}
            title="取消固定"
            onClick={(event) => { event.stopPropagation(); removeRailPin(pin.id); }}
          >
            <X size={9} strokeWidth={2.6} />
          </button>
        </span>
      ))}
    </div>
  );
}
