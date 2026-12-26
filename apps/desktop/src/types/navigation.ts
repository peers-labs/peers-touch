import type { AccountIdentity } from '../services/desktop_api';

export type { AccountIdentity };

const CORE_PAGES = [
  'home',
  'chat',
  'peer',
  'agent',
  'moments',
  'settings',
  // Intrinsic Desktop plugin module: the promoted React plugin market
  // (apps home + catalog). The rail plugin entry routes here instead of
  // opening the standalone Lynx storefront applet. The old `applets` grid is
  // gone; legacy `#/applets` hashes redirect via resolveLegacySegment.
  'plugins',
  'evaluation',
  'agent-profile',
  'agent-orchestration',
  'agent-groups',
  'custom-plugins',
  'tasks',
] as const;

export type CorePage = (typeof CORE_PAGES)[number];
export type Page = CorePage | `applet:${string}`;
// Cold launch lands on the dedicated 小派/Peer conversation surface.
// `peer` is the locked personal-assistant surface; `agent` remains the
// generic multi-agent workbench. This is the single default decision point
// consumed by the hash router and the identity boot restore; renderer
// reloads still restore the last active page.
export const DEFAULT_READY_PAGE: Page = 'peer';

// There are currently no withheld desktop applets. Keep the predicate as the
// single availability gate for future applet policy.
export function isDesktopAppletAvailable(_appletId: string): boolean {
  return true;
}

// Raw hash segments from removed surfaces that still need a destination.
// These are not CorePages: the old AppletsPage grid (`#/applets`) was deleted
// and replaced by the intrinsic `plugins` module. `peers.dashboard` is a
// first-class Lynx `applet:<id>` route and is deliberately absent here.
const LEGACY_SEGMENT_ALIASES: Record<string, Page> = {
  applets: 'plugins',
};

export function resolveLegacySegment(segment: string): Page | null {
  return LEGACY_SEGMENT_ALIASES[segment] ?? null;
}

export function resolveAvailablePage(page: Page): Page {
  // The generic multi-agent orchestration surface restores to Agent Chat.
  if (page === 'agent-orchestration') {
    return 'agent';
  }
  return page;
}

export function isCorePageOrKnown(segment: string): segment is Page {
  if ((CORE_PAGES as readonly string[]).includes(segment)) return true;
  if (segment.startsWith('applet:')) return true;
  return false;
}

export const CORE_PAGE_LIST = CORE_PAGES;

export interface SettingsNavState {
  tab?: string;
  highlightId?: string;
}

/** Onboarding / picker card user — distinct from `AccountIdentity` (device registry row). */
// TODO(unified-actor): align naming and fields with AccountIdentity where possible.
export interface SessionUser {
  name: string;
  email: string;
  /** Canonical avatar identity (Station path / external URL / data URI). */
  avatar?: string;
  /** Materialized local avatar file used as the decode fast lane. */
  avatarLocalPath?: string;
  /** Typed native avatar state from the latest authoritative sync. */
  avatarState?: 'ready' | 'absent' | 'failed';
  /** Canonical profile revision driving same-URL content swaps. */
  profileRevision?: number;
  /** Account identity ID (e.g. "password:abc" or "github:123"). Present for restorable accounts. */
  accountId?: string;
  /** Whether this account has a PIN set. */
  hasPin?: boolean;
  /** Whether this account has a restorable session (encrypted or plaintext). */
  hasSession?: boolean;
  /** Login provider (e.g. "password", "github"). */
  provider?: string;
}

export type AppState = 'onboarding' | 'resuming' | 'ready';

export interface AppLifecycle {
  state: AppState;
  authenticated: boolean;
  restoredUser: SessionUser | null;
  knownAccounts: SessionUser[];
  dataReady: boolean;
  /**
   * Set while the window is parked on the PIN gate by an idle/lock event.
   * The login card uses it to open the PIN entry directly for this account
   * instead of making the user pick it from the account list again.
   */
  lockedAccountId: string | null;
  completeLogin: () => Promise<void>;
  loginWithPassword: (account: string, password: string) => Promise<void>;
  /** Production login-card password edge: close through the identity runtime. */
  freshPasswordAuthenticated: () => Promise<void>;
  loginWithOAuthBridge: () => Promise<void>;
  switchAccount: (accountId: string) => Promise<void>;
  unlockWithPin: (accountId: string, pin: string) => Promise<void>;
  /** Park the window on the PIN gate after a system lock/sleep event. */
  lockForIdle: (input: {
    accountId: string | null;
    pinRequired: boolean;
    reason: string;
  }) => Promise<void>;
  /** Clear the idle-lock marker once the login card consumed it. */
  clearLockMarker: () => void;
  refreshCurrentProfile: (fallbackAvatar?: string) => Promise<void>;
  beginPinRecovery: (recoveryId: string, targetLocalAccountId: string, provider: string) => void;
  cancelPinRecovery: () => void;
  completePinRecovery: () => Promise<void>;
}

export interface HashRouter {
  page: Page;
  setPage: (page: Page) => void;
  setProfilePage: (agentName: string) => void;
  resetToDefaultPage: () => void;
  profileAgentName: string;
  setProfileAgentName: (name: string) => void;
}

export interface Navigation {
  settingsNav: SettingsNavState;
  navigateTo: (page: Page) => void;
  navigateToAgentSurface: (agentName: string, surface: 'chat' | 'profile') => void;
  navigateToSettings: (tab: string, highlightId?: string) => void;
}
