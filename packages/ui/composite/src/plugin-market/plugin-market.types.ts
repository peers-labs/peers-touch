/**
 * Port contract for PluginMarketSurface (composite package public surface).
 *
 * The plugin market is a multi-view composite: the installed-apps launcher
 * (apps home), the catalog store (market grid + detail popover + install
 * confirmation), and the opened app runtime placeholder. All business data
 * flows in through {@link PluginMarketModel}; all side effects flow out through
 * {@link PluginMarketIntents}. The component owns ONLY UI-transient state:
 * current view, query, kind scope, menus/dialogs, install animation progress,
 * toasts, drag/press mechanics and inner fullscreen.
 *
 * The contract is intentionally a pure data bag: no seed/catalog modules,
 * storage handles, stores, runtime clients or framework types appear here.
 *
 * Promotion source: packages/prototypes/desktop/features/plugin-market
 * (MarketPane / MarketSurface.tsx + Market.tsx).
 */

import type { ReactNode } from 'react';
import type { CompositeTranslate } from '../i18n';

// ── Shared value objects ──────────────────────────────────────────────────

/** D-22 top-level category: Lynx UI applet or composable Agent bundle. */
export type PluginMarketKind = 'applet' | 'agent';

/** Short alias used by the colocated view components. */
export type MarketKind = PluginMarketKind;

/** Deterministic generated brand mark (solid color block + short glyph). */
export interface MarketMark {
  label: string;
  hue: number;
}

export interface MarketPermission {
  id: string;
  label: string;
}

export interface MarketNetworkInfo {
  required: boolean;
  detail: string;
}

export interface MarketPluginDetails {
  summary: string;
  requirements: string[];
  installSteps: string[];
  network: MarketNetworkInfo;
  security: string[];
}

/** Execution-level components an Agent plugin may compose. */
export type MarketComponentKind = 'skill' | 'mcp' | 'knowledge' | 'workspace';

export interface MarketAgentComponent {
  kind: MarketComponentKind;
  id: string;
  title: string;
  detail: string;
  meta?: string;
}

export interface MarketAgentComposition {
  components: MarketAgentComponent[];
}

/**
 * Rich catalog row. Structurally the prototype `MarketPlugin`; hosts map their
 * catalog payload into this view model. The optional `updateAvailable` seam is
 * reserved for the Desktop store phase (the current prototype has no update
 * action and the surface renders the update action only when it is true).
 */
export interface MarketPluginRow {
  id: string;
  name: string;
  tagline: string;
  version: string;
  author: string;
  official: boolean;
  category: PluginMarketKind;
  /** Free-text sub-group, e.g. 效率 / 技能包 / 完整 Agent. */
  group: string;
  mark: MarketMark;
  permissions: MarketPermission[];
  details: MarketPluginDetails;
  composition?: MarketAgentComposition;
  updateAvailable?: boolean;
  /** Installed version when the host knows it; drives an optional update action. */
  installedVersion?: string;
  /**
   * Host-owned install target for a catalog entry discovered inside a
   * registered source tap. The surface passes the whole row back to
   * `onInstall`; it does not interpret this field.
   */
  installLocator?: MarketPluginInstallLocator;
}

/** Host install coordinates for a plugin subdirectory inside a source tap. */
export interface MarketPluginInstallLocator {
  sourceId: string;
  subdir: string;
}

export type MarketSourceKind = 'official' | 'community' | 'custom';

export interface MarketSourceOption {
  id: string;
  name: string;
  url: string;
  kind: MarketSourceKind;
  trusted: boolean;
  logo: MarketMark;
}

export interface InstalledEntry {
  version: string;
  installedAt: number;
  /**
   * The plugin ships with the shell and is available without a download.
   * Built-ins still open, but their card carries a built-in tagline.
   */
  builtin?: boolean;
  /**
   * Whether the host offers removal. Defaults to true when omitted. Shell
   * built-ins set this to false so the card never offers an uninstall action
   * the host cannot fulfill.
   */
  removable?: boolean;
}

/** Host-owned installed record map (plugin id -> install metadata). */
export type InstalledMap = Record<string, InstalledEntry>;

/** Resolved launcher tile on the apps home, tolerant of catalog drift. */
export interface MarketLauncherCard {
  id: string;
  name: string;
  tagline: string;
  mark: MarketMark;
  official: boolean;
  version: string;
  category: PluginMarketKind;
}

/** Host-persisted per-app runtime facts shown by the app-run view. */
export interface MarketAppRuntimeState {
  /** Demo interaction counter persisted by the host (phase 2: real runtime). */
  count: number;
  /** Whether the plugin is pinned to the primary rail extension zone. */
  pinned: boolean;
}

/** Rail pin payload emitted through {@link PluginMarketIntents.onTogglePin}. */
export interface MarketPinInput {
  id: string;
  name: string;
  label: string;
  hue: number;
  category?: PluginMarketKind | string;
}

// ── Catalog loading ───────────────────────────────────────────────────────

export type MarketCatalogStatus = 'loading' | 'ready' | 'error';

export interface MarketCatalogModel {
  status: MarketCatalogStatus;
  /** Full source catalog; the surface filters by kind/query itself. */
  plugins: MarketPluginRow[];
}

// ── Spec / chrome copy data ──────────────────────────────────────────────

/**
 * Market integration spec values the host reads from the installed market
 * package (MARKET_SPEC in the prototype). Natural-language strings travel as
 * data here because they are product content; all fixed UI chrome copy goes
 * through `t`.
 */
export interface MarketSpecModel {
  name: string;
  version: string;
  author: string;
  tagline: string;
  searchPlaceholder: string;
}

// ── Root view model ──────────────────────────────────────────────────────

export type PluginMarketView = 'apps' | 'market';

export interface PluginMarketOpenRequest {
  id: string;
  /** Monotonic token so repeated requests for the same id still re-trigger. */
  nonce: number;
}

export interface PluginMarketModel {
  /** Product/spec content for the brand button and About card. */
  spec: MarketSpecModel;
  /** All switchable sources (defaults + host custom sources). */
  sources: MarketSourceOption[];
  /** Initial active source id; the surface keeps the active id in UI state. */
  defaultSourceId: string;
  /**
   * Host-authoritative active source echo. When it changes externally (e.g. a
   * source was just added and the host persisted/selected it, or Settings
   * changed the selection), the surface syncs its internal selection. User
   * menu changes flow out through `onSourceChange` and echo back here.
   */
  activeSourceId?: string;
  /** Catalog for the active source, owned/loaded by the host. */
  catalog: MarketCatalogModel;
  /** Installed records used for card/launcher state. */
  installed: InstalledMap;
  /** Resolved installed launcher cards per top-level kind. */
  launcher: {
    applets: MarketLauncherCard[];
    agents: MarketLauncherCard[];
  };
  /** Per-app runtime facts keyed by plugin id. */
  appRuntime?: Record<string, MarketAppRuntimeState>;
  /**
   * External "open app" requests (e.g. primary-rail pin click). The host
   * subscribes to its own cross-tree event bus and passes the latest request;
   * the surface reacts to `nonce` changes.
   */
  openRequest?: PluginMarketOpenRequest | null;
  /**
   * When true the surface renders the standalone catalog tab row + count
   * (legacy PluginMarket showTabBar mode). The North Star pane owns its tabs
   * in the sub-bar and leaves this false.
   */
  showCatalogBar?: boolean;
}

// ── Intents (all side-effects flow out) ───────────────────────────────────

export interface PluginMarketIntents {
  /** Apps-home primary add button / empty-state browse actions. */
  onBrowseMarket?(): void;
  /** Apps-home Agent tile activation (host switches to the Agent surface). */
  onOpenAgentHome?(): void;
  /**
   * A plugin tile/card asks to open. The surface also switches to its internal
   * app-run view; hosts may use this as the phase-2 route seam.
   */
  onOpenApp?(id: string): void;
  /** App-run back button. */
  onCloseApp?(): void;
  /** Market sub-bar back button (returns to apps home). */
  onBackToApps?(): void;
  /** Active source changed; host loads the matching catalog and persists it. */
  onSourceChange?(sourceId: string): void;
  /** Retry after a catalog load failure. */
  onRetryCatalog?(): void;
  /**
   * Perform the real install/implant. Resolve on success; reject on failure
   * so the surface can show the error toast. The surface runs the pure
   * presentation progress animation around this call.
   */
  onInstall?(plugin: MarketPluginRow): Promise<void> | void;
  /**
   * Confirm uninstall with the host-owned data-retention choice. The surface
   * owns the confirmation dialog and emits this only after confirmation.
   */
  onUninstall?(id: string, options: { deleteData: boolean }): void;
  /** Add a custom source. Return ok:false for invalid input; the surface
   *  keeps the dialog open and shows the invalid-address copy. */
  onAddSource?(name: string, url: string): Promise<{ ok: true; source: MarketSourceOption } | { ok: false }> | { ok: true; source: MarketSourceOption } | { ok: false };
  /** When provided, the add-source menu action delegates to host Settings. */
  onAddSourceInSettings?(): void;
  /** Long-press drag reorder of launcher tiles; host persists the order. */
  onReorderLauncher?(kind: PluginMarketKind, activeId: string, overId: string): void;
  /** App-run demo counter increment (host persists). */
  onIncrementAppCount?(id: string): void;
  /** Toggle primary-rail pin; host owns the pin store. */
  onTogglePin?(pin: MarketPinInput): void;
  /** Enter/exit the host window-level (system) fullscreen tier. */
  onSystemFullscreenChange?(active: boolean): void;
}

/** Host-injected translation function for all market chrome copy. */
export type PluginMarketTranslate = CompositeTranslate;

// ── Component props ──────────────────────────────────────────────────────

export interface PluginMarketSurfaceProps {
  model: PluginMarketModel;
  intents: PluginMarketIntents;
  t: CompositeTranslate;
  /** Initial top-level view; defaults to apps home. */
  initialView?: PluginMarketView;
  /**
   * Optional icon overrides keyed by the internal glyph name. When omitted the
   * surface uses its built-in inline SVG set (no icon library dependency).
   */
  icons?: Partial<Record<MarketIconName, ReactNode>>;
  /**
   * True when hosted inside the native Tauri shell. The top sub-bars then opt
   * into `data-tauri-drag-region="deep"` so their empty space moves the OS
   * window; interactive controls remain non-draggable. In web/mobile hosts
   * the attribute is omitted.
   */
  nativeChrome?: boolean;
  /**
   * Host seam for a real opened applet runtime. When provided for an app id,
   * the returned node fills the run view's content stage (below the canonical
   * SubBar) instead of the built-in count placeholder. The host owns loading
   * its bundle and bridge; the surface still owns back/fullscreen/pin chrome.
   */
  renderAppRuntime?: (meta: { id: string; name: string; version: string }) => ReactNode;
}

/** Glyph names backed by the internal inline SVG set. */
export type MarketIconName =
  | 'arrow-left' | 'arrow-left-right' | 'badge-check' | 'bot' | 'check'
  | 'link' | 'maximize' | 'minimize' | 'package-open' | 'pin' | 'pin-off'
  | 'plus' | 'search' | 'shield' | 'x' | 'download' | 'external' | 'trash'
  | 'refresh' | 'wifi-off' | 'wifi' | 'info' | 'device' | 'list'
  | 'fingerprint' | 'sparkles' | 'plug' | 'book' | 'sliders' | 'package';

export type { ReactNode };
