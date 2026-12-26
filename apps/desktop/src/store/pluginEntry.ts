// Plugin entry visibility preference — device-local UI preference.
//
// The single bottom-rail extension entry is shown by default and can be hidden
// from Settings → Extensions. Hiding it only removes the rail entry; the
// framework, the intrinsic Plugins home and installed plugins remain reachable
// from Settings → Extensions. This is a device preference, not a
// Station/account projection, so it is persisted in localStorage and is safe to
// read during SSR.
//
// Visibility is the only gate this store owns: the entry exists whether or not
// a storefront/market plugin is installed. The caller resolves the destination
// (intrinsic Plugins home / enabled storefront surface / Settings → Extensions).

import { createDesktopStore } from './createDesktopStore';
import { log } from '../utils/logger';

const STORAGE_KEY = 'peers-plugin-entry-visible';
const DEFAULT_STORE_KEY = 'peers-plugin-default-store';
const DEFAULT_ENTRY_VISIBLE = true;
const DEFAULT_STOREFRONT_ID = 'peers.storefront';

function readInitialVisible(): boolean {
  if (typeof localStorage === 'undefined') return DEFAULT_ENTRY_VISIBLE;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === null) return DEFAULT_ENTRY_VISIBLE;
    return raw === '1' || raw === 'true';
  } catch (error) {
    log.warn('pluginEntry', 'Failed to read plugin entry preference', error);
    return DEFAULT_ENTRY_VISIBLE;
  }
}

function persistVisible(visible: boolean): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY, visible ? '1' : '0');
  } catch (error) {
    log.warn('pluginEntry', 'Failed to persist plugin entry preference', error);
  }
}

function readDefaultStorefront(): string {
  if (typeof localStorage === 'undefined') return DEFAULT_STOREFRONT_ID;
  try {
    return localStorage.getItem(DEFAULT_STORE_KEY) || DEFAULT_STOREFRONT_ID;
  } catch (error) {
    log.warn('pluginEntry', 'Failed to read default store preference', error);
    return DEFAULT_STOREFRONT_ID;
  }
}

function persistDefaultStorefront(storefrontId: string): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(DEFAULT_STORE_KEY, storefrontId);
  } catch (error) {
    log.warn('pluginEntry', 'Failed to persist default store preference', error);
  }
}

interface PluginEntryState {
  /** Whether the rail extension entry is visible; independent of storefront install state. */
  entryVisible: boolean;
  setEntryVisible: (visible: boolean) => void;
  /** Storefront surface the rail entry opens when several stores are installed. */
  defaultStorefrontId: string;
  setDefaultStorefrontId: (storefrontId: string) => void;
}

export const usePluginEntryStore = createDesktopStore<PluginEntryState>(
  'pluginEntry',
  (set) => ({
    entryVisible: readInitialVisible(),
    setEntryVisible: (visible) => {
      set({ entryVisible: visible });
      persistVisible(visible);
    },
    defaultStorefrontId: readDefaultStorefront(),
    setDefaultStorefrontId: (storefrontId) => {
      set({ defaultStorefrontId: storefrontId });
      persistDefaultStorefront(storefrontId);
    },
  }),
);
