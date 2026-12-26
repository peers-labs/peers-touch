import { useSyncExternalStore } from 'react';

/**
 * Pinned applets that live in the primary rail's extension zone.
 *
 * Promoted from the North Star prototype's
 * `packages/prototypes/desktop/features/plugin-market/src/railPins.ts`
 * (storage key `pt.prototype.rail.pins.v1`). The production shell owns the
 * rail and the runtime header owns the pin action, so this tiny framework
 * agnostic store is the single source of truth and persists across reloads.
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

const PINS_KEY = 'pt.desktop.rail.pins.v1';
const PINS_EVENT = 'pt:rail-pins-change';

function readPins(): RailPin[] {
  try {
    const raw = JSON.parse(window.localStorage.getItem(PINS_KEY) ?? '[]');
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
  try {
    window.dispatchEvent(new Event(PINS_EVENT));
  } catch {
    // Non-browser/test environments have no window target.
  }
}

export function getRailPins(): RailPin[] {
  return cache;
}

export function isRailPinned(id: string): boolean {
  return cache.some((p) => p.id === id);
}

export function subscribeRailPins(fn: () => void): () => void {
  listeners.add(fn);
  const onStorage = (e: StorageEvent) => {
    if (e.key === PINS_KEY) emitChange();
  };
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
  try {
    window.localStorage.setItem(PINS_KEY, JSON.stringify(next));
  } catch {
    // Storage unavailable: the in-memory cache still updates for this session.
  }
  emitChange();
  return !exists;
}

export function removeRailPin(id: string) {
  if (!cache.some((p) => p.id === id)) return;
  try {
    window.localStorage.setItem(PINS_KEY, JSON.stringify(cache.filter((p) => p.id !== id)));
  } catch {
    // Ignore storage failures; emit so in-memory state still refreshes.
  }
  emitChange();
}

export function useRailPins(): RailPin[] {
  return useSyncExternalStore(subscribeRailPins, getRailPins, getRailPins);
}

export function useIsRailPinned(id: string): boolean {
  const pins = useRailPins();
  return pins.some((p) => p.id === id);
}

/** Stable HSL hue for an app id so rail marks match the header mark. */
export function railPinHue(id: string): number {
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  return hash % 360;
}
