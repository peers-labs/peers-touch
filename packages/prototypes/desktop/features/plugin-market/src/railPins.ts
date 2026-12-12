import { useSyncExternalStore } from 'react';

/**
 * Pinned plugins that live in the primary rail's extension zone.
 *
 * The rail is owned by the North Star host (DesignDirections) while the pin
 * action lives in the plugin-market feature, so this tiny framework-agnostic
 * store is the single source of truth and also carries a cross-tree "open app"
 * request (the rail click switches the rail tab and asks MarketPane to open).
 */

export interface RailPin {
  id: string;
  name: string;
  /** Single glyph shown in the rail tile. */
  label: string;
  /** HSL hue for the brand gradient tile. */
  hue: number;
  category?: string;
}

const PINS_KEY = 'pt.prototype.rail.pins.v1';
const PINS_EVENT = 'pt:rail-pins-change';
const OPEN_EVENT = 'pt:open-rail-pin';

function readPins(): RailPin[] {
  try {
    const raw = JSON.parse(localStorage.getItem(PINS_KEY) ?? '[]');
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((p): p is RailPin => !!p && typeof p.id === 'string' && typeof p.name === 'string')
      .map((p) => ({
        id: p.id,
        name: p.name,
        label: p.label ?? (p.name.trim().charAt(0) || 'A').toUpperCase(),
        hue: typeof p.hue === 'number' ? p.hue : 152,
        category: p.category,
      }));
  } catch {
    return [];
  }
}

let cache: RailPin[] = readPins();
const listeners = new Set<() => void>();

function emitChange() {
  cache = readPins();
  listeners.forEach((fn) => fn());
  try { window.dispatchEvent(new Event(PINS_EVENT)); } catch { /* no window */ }
}

export function getRailPins(): RailPin[] {
  return cache;
}

export function isRailPinned(id: string): boolean {
  return cache.some((p) => p.id === id);
}

export function subscribeRailPins(fn: () => void): () => void {
  listeners.add(fn);
  const onStorage = (e: StorageEvent) => { if (e.key === PINS_KEY) emitChange(); };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(fn);
    window.removeEventListener('storage', onStorage);
  };
}

/** Toggle a pin. Returns the resulting pinned state. */
export function toggleRailPin(pin: RailPin): boolean {
  const exists = cache.some((p) => p.id === pin.id);
  const next = exists ? cache.filter((p) => p.id !== pin.id) : [...cache, pin];
  try { localStorage.setItem(PINS_KEY, JSON.stringify(next)); } catch { /* ignore */ }
  emitChange();
  return !exists;
}

export function removeRailPin(id: string) {
  if (!cache.some((p) => p.id === id)) return;
  try { localStorage.setItem(PINS_KEY, JSON.stringify(cache.filter((p) => p.id !== id))); } catch { /* ignore */ }
  emitChange();
}

/** Move `activeId` onto `overId`'s slot (long-press drag reorder). */
export function reorderRailPins(activeId: string, overId: string) {
  if (activeId === overId) return;
  const from = cache.findIndex((p) => p.id === activeId);
  const to = cache.findIndex((p) => p.id === overId);
  if (from < 0 || to < 0) return;
  const next = [...cache];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  try { localStorage.setItem(PINS_KEY, JSON.stringify(next)); } catch { /* ignore */ }
  cache = next;
  listeners.forEach((fn) => fn());
  try { window.dispatchEvent(new Event(PINS_EVENT)); } catch { /* no window */ }
}

export function useRailPins(): RailPin[] {
  return useSyncExternalStore(subscribeRailPins, getRailPins, getRailPins);
}

export function useIsRailPinned(id: string): boolean {
  const pins = useRailPins();
  return pins.some((p) => p.id === id);
}

/** Ask the mounted MarketPane to open a specific plugin app. */
export function requestOpenRailPin(id: string) {
  try {
    window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: { id, nonce: Date.now() } }));
  } catch { /* ignore */ }
}

export function subscribeOpenRailPin(fn: (id: string) => void): () => void {
  const handler = (event: Event) => {
    const id = (event as CustomEvent<{ id?: string }>).detail?.id;
    if (id) fn(id);
  };
  window.addEventListener(OPEN_EVENT, handler);
  return () => window.removeEventListener(OPEN_EVENT, handler);
}
