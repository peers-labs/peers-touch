/**
 * Prototype-only host preference for the plugin/store rail entry (D21).
 *
 * The same value is observed by the North Star shell rail (entry visibility)
 * and the Settings → Plugins governance section (the toggle). It is a
 * device-local prototype affordance backed by localStorage; production lands
 * in the host settings projection, not this module.
 */
import { useSyncExternalStore } from 'react';

const ENTRY_VISIBLE_KEY = 'pt-proto.plugins.entryVisible';
const DEFAULT_STOREFRONT_KEY = 'pt-proto.plugins.defaultStorefront';

export const DEFAULT_STOREFRONT_ID = 'peers.storefront';

export interface PluginEntryPref {
  entryVisible: boolean;
  defaultStorefront: string;
}

function readSnapshot(): PluginEntryPref {
  if (typeof localStorage === 'undefined') {
    return { entryVisible: true, defaultStorefront: DEFAULT_STOREFRONT_ID };
  }
  let entryVisible = true;
  try {
    const raw = localStorage.getItem(ENTRY_VISIBLE_KEY);
    if (raw !== null) entryVisible = raw === '1';
  } catch {
    // Storage unavailable (private mode / sandbox): keep the default.
  }
  let defaultStorefront = DEFAULT_STOREFRONT_ID;
  try {
    defaultStorefront = localStorage.getItem(DEFAULT_STOREFRONT_KEY) || DEFAULT_STOREFRONT_ID;
  } catch {
    // keep default
  }
  return { entryVisible, defaultStorefront };
}

let snapshot: PluginEntryPref = readSnapshot();
const listeners = new Set<() => void>();

function commit(next: PluginEntryPref): void {
  snapshot = next;
  listeners.forEach((listener) => listener());
}

export const pluginEntryPref = {
  getSnapshot: (): PluginEntryPref => snapshot,
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  setEntryVisible(entryVisible: boolean): void {
    try {
      localStorage.setItem(ENTRY_VISIBLE_KEY, entryVisible ? '1' : '0');
    } catch {
      // ignore persistence failure; in-memory state still updates
    }
    commit({ ...snapshot, entryVisible });
  },
  setDefaultStorefront(defaultStorefront: string): void {
    try {
      localStorage.setItem(DEFAULT_STOREFRONT_KEY, defaultStorefront);
    } catch {
      // ignore
    }
    commit({ ...snapshot, defaultStorefront });
  },
};

export function usePluginEntryPref(): PluginEntryPref {
  return useSyncExternalStore(
    pluginEntryPref.subscribe,
    pluginEntryPref.getSnapshot,
    pluginEntryPref.getSnapshot,
  );
}
