/**
 * Pure projection from Desktop extensibility records/sources into the
 * {@link PluginMarketSurface} view-model port.
 *
 * The native UEA records (`InstalledRecord`) and source records
 * (`SourceRecord`) are the authoritative local data source. The kernel does
 * not yet expose a shell-facing catalog listing of every plugin inside a
 * tap, so the catalog is projected from the installed inventory (plus the
 * canonical official storefront entry when it is absent). Fields the
 * records do not carry (tagline, permissions, details, composition) receive
 * explicit neutral fallbacks supplied by the host copy; this module never
 * invents business facts.
 */
import type {
  InstalledEntry,
  InstalledMap,
  MarketLauncherCard,
  MarketMark,
  MarketPluginRow,
  MarketSourceOption,
  PluginMarketKind,
} from '@peers-touch/ui-composite/plugin-market';
import type { InstalledRecord, PluginType, SourceRecord, StoreCatalogEntry } from '../../extensibility/api';
import {
  OFFICIAL_SOURCE_ID,
  OFFICIAL_STOREFRONT_PLUGIN_ID,
  isOfficialLocator,
} from '../settings/PluginSourcesSection';
import { STATION_DASHBOARD_APPLET_ID } from '../../services/stationDashboard';
import type { RuntimeAppletInfo, RuntimeAppletStatus } from '../../store/applets';

export { STATION_DASHBOARD_APPLET_ID };

/** Route id of the intrinsic Desktop plugin module (hash `#/plugins`). */
export const PLUGIN_MARKET_ROUTE = 'plugins' as const;

/**
 * One-shot source selection carried from Settings → Plugin sources into the
 * market page. The market adapter consumes it on mount so a source row's
 * "Open in market" button lands on that source instead of the first tap.
 */
let pendingMarketSourceId: string | null = null;

/** Request that the market open focused on `sourceId` on its next mount. */
export function requestMarketSource(sourceId: string): void {
  pendingMarketSourceId = sourceId;
}

/** Take and clear the pending source request (null when none was requested). */
export function consumeMarketSourceRequest(): string | null {
  const sourceId = pendingMarketSourceId;
  pendingMarketSourceId = null;
  return sourceId;
}

/** Kernel-owned canonical locator identity of the pinned official tap. */
export const OFFICIAL_SOURCE_LOCATOR_URL = 'https://github.com/peers-labs/peers-plugins.git';

/** Install location the shell can pass to `extensibility_install_from_source`. */
export interface PluginInstallLocator {
  readonly sourceId: string;
  readonly subdir: string;
}

/** Localized fallback strings the projection needs from the host. */
export interface MarketProjectionCopy {
  readonly installedTagline: string;
  /** Tagline for shell-shipped applets that are present without a download. */
  readonly builtinTagline: string;
  /** Tagline for catalog applets the user has not downloaded yet. */
  readonly availableTagline: string;
  readonly unknownAuthor: string;
  readonly groupApplet: string;
  readonly groupAgent: string;
  readonly officialStorefrontName: string;
  readonly officialStorefrontTagline: string;
  readonly officialAuthor: string;
}

/** A UEA record optionally folded with a bundled/runtime-only builtin row. */
export type ProjectablePluginRecord = InstalledRecord & {
  readonly builtin?: boolean;
  /** Raw manifest capability hint when the list projection can supply it.
   *  A store-protocol package may be a Lynx mini-program or a web page; the
   *  transport does not change its market-provider role. */
  readonly capabilities?: string[] | Record<string, boolean> | null;
};

/**
 * A store-protocol package is a *market provider*, not a launchable app tile.
 * It is recognised by the `storefront` plugin type or by a `store`/
 * `storefront` capability in its manifest, regardless of whether its payload is
 * Lynx or web. Such packages are presented through the market surface (the
 * top-right `+`), never as a normal Apps-home launcher card.
 */
export function isStoreProviderRecord(record: ProjectablePluginRecord): boolean {
  if (record.plugin_type === 'storefront') return true;
  const caps = record.capabilities;
  if (Array.isArray(caps)) {
    return caps.some((cap) => cap === 'store' || cap === 'storefront' || cap.startsWith('store.'));
  }
  if (caps && typeof caps === 'object') {
    const map = caps as Record<string, boolean>;
    return map.store === true || map.storefront === true;
  }
  return false;
}

/**
 * Map the kernel plugin type onto the composite's two top-level kinds.
 * `storefront` is still catalogued under the app bucket inside the market
 * surface; the launcher grid excludes store providers via
 * {@link isStoreProviderRecord}. skill/mcp/agent/provider are composable Agent
 * capabilities in the market's two-bucket model.
 */
export function marketKindForPluginType(type: PluginType): PluginMarketKind {
  return type === 'applet' || type === 'storefront' ? 'applet' : 'agent';
}

/** Deterministic generated brand mark (solid hue block + short glyph). */
export function marketMark(name: string, seed?: string): MarketMark {
  const label = (name.trim().charAt(0) || '?').toUpperCase();
  const key = seed ?? name;
  let hash = 0;
  for (let index = 0; index < key.length; index += 1) {
    hash = (hash * 31 + key.charCodeAt(index)) >>> 0;
  }
  return { label, hue: hash % 360 };
}

/** Official provenance: verifier tier L0 is authoritative; the pinned tap id
 *  is the conservative source heuristic when no tier was supplied. */
export function isOfficialRecord(record: ProjectablePluginRecord): boolean {
  if (record.trust_tier === 0) return true;
  return record.source_id === OFFICIAL_SOURCE_ID;
}

/** Project one native source record into the composite source option. */
export function projectMarketSource(source: SourceRecord): MarketSourceOption {
  const official = source.id === OFFICIAL_SOURCE_ID;
  return {
    id: source.id,
    name: source.name?.trim() || source.id,
    url: source.locator,
    kind: official ? 'official' : source.kind === 'local' ? 'custom' : 'community',
    trusted: official ? isOfficialLocator(source.locator) : false,
    logo: marketMark(source.name || source.locator, source.id),
  };
}

/**
 * Guarantee the surface always has at least one source (its header reads the
 * active source logo). When the kernel has no registered source the pinned
 * official tap is projected from its kernel-owned identity; this is a
 * view-model fallback, not a new data source.
 */
export function ensureOfficialSource(sources: readonly MarketSourceOption[]): MarketSourceOption[] {
  if (sources.some((source) => source.id === OFFICIAL_SOURCE_ID)) return [...sources];
  return [
    ...sources,
    {
      id: OFFICIAL_SOURCE_ID,
      name: 'peers-plugins',
      url: OFFICIAL_SOURCE_LOCATOR_URL,
      kind: 'official',
      trusted: true,
      logo: marketMark('Peers Plugins', OFFICIAL_SOURCE_ID),
    },
  ];
}

function fallbackDetails(tagline: string) {
  return {
    summary: tagline,
    // The records API does not carry manifest requirement/step/security
    // prose; leave the lists empty rather than inventing per-plugin facts.
    requirements: [] as string[],
    installSteps: [] as string[],
    network: { required: false, detail: '' },
    security: [] as string[],
  };
}

/** Project one installed record into a rich catalog row with safe fallbacks. */
export function projectRecordToRow(
  record: ProjectablePluginRecord,
  sourceName: string | undefined,
  copy: MarketProjectionCopy,
): MarketPluginRow {
  const name = record.name?.trim() || record.id;
  const kind = marketKindForPluginType(record.plugin_type);
  const tagline = copy.installedTagline;
  const version = record.version || '0.0.0';
  return {
    id: record.id,
    name,
    tagline,
    version,
    author: sourceName || copy.unknownAuthor,
    official: isOfficialRecord(record),
    category: kind,
    group: kind === 'applet' ? copy.groupApplet : copy.groupAgent,
    mark: marketMark(name, record.id),
    permissions: [],
    details: fallbackDetails(tagline),
    installedVersion: version,
  };
}

/**
 * The canonical official storefront package is a kernel-known install target
 * (mirrors the Settings one-click card). Project it as a catalog row only
 * while it is absent from the installed inventory, so the shell install
 * intent has a real `install_from_source` target.
 */
export function officialStorefrontRow(copy: MarketProjectionCopy): MarketPluginRow {
  const tagline = copy.officialStorefrontTagline;
  return {
    id: OFFICIAL_STOREFRONT_PLUGIN_ID,
    name: copy.officialStorefrontName,
    tagline,
    version: '0.0.0',
    author: copy.officialAuthor,
    official: true,
    category: 'applet',
    group: copy.groupApplet,
    mark: marketMark(copy.officialStorefrontName, OFFICIAL_STOREFRONT_PLUGIN_ID),
    permissions: [],
    details: fallbackDetails(tagline),
  };
}

/** Build the host-owned installed map consumed by card/launcher state. */
export function buildInstalledMap(records: readonly ProjectablePluginRecord[]): InstalledMap {
  const map: InstalledMap = {};
  for (const record of records) {
    map[record.id] = {
      version: record.version || '0.0.0',
      installedAt: record.installed_at || 0,
    };
  }
  return map;
}

/**
 * Runtime statuses whose bundle bytes are already present on this machine.
 * `available`/`revoked` are catalog-only entries that still require a
 * download (or a re-download), so they must not render as Open.
 */
export function isRuntimeAppletPresent(status: RuntimeAppletStatus): boolean {
  return status === 'installed' || status === 'active'
    || status === 'disabled' || status === 'update-available';
}

/** Project one runtime applet (bundled/local/Station catalog) into a row. */
export function runtimeAppletToRow(
  applet: RuntimeAppletInfo,
  copy: MarketProjectionCopy,
  present: boolean,
): MarketPluginRow {
  const manifest = applet.manifest;
  const name = manifest.name?.trim() || manifest.id;
  const version = manifest.version || '0.0.0';
  const description = manifest.description?.trim();
  const tagline = !present
    ? (description || copy.availableTagline)
    : applet.source === 'bundled-official'
      ? copy.builtinTagline
      : copy.installedTagline;
  return {
    id: manifest.id,
    name,
    tagline,
    version,
    author: manifest.author?.trim() || copy.unknownAuthor,
    official: applet.source === 'bundled-official',
    category: 'applet',
    group: copy.groupApplet,
    mark: marketMark(name, manifest.id),
    permissions: [],
    details: fallbackDetails(tagline),
    ...(present ? { installedVersion: version } : {}),
  };
}

/** Installed-map entry for a present runtime applet. */
export function runtimeInstalledEntry(applet: RuntimeAppletInfo): InstalledEntry {
  const builtin = applet.source === 'bundled-official';
  return {
    version: applet.manifest.version || '0.0.0',
    installedAt: applet.lastOpenedAt ?? 0,
    builtin,
    // Shell-shipped applets cannot be removed through the plugin store.
    removable: !builtin,
  };
}

export interface ProjectMarketCatalogInput {
  /** Authoritative UEA inventory; every record is installed and wins on id. */
  records: readonly ProjectablePluginRecord[];
  /** Source display names keyed by `source_id`. */
  sourceNames?: ReadonlyMap<string, string>;
  /**
   * Combined runtime applets: present entries (`applets`) plus catalog-only
   * entries (`catalogApplets`), each carrying its real lifecycle status.
   */
  runtimeApplets: readonly RuntimeAppletInfo[];
  /**
   * Read model over registered source taps (`store.listEntries`). Only
   * not-installed entries with a tap-relative `subdir` become Install rows;
   * installed entries are already represented by `records`.
   */
  sourceEntries?: readonly StoreCatalogEntry[];
  copy: MarketProjectionCopy;
}

export interface ProjectMarketCatalogResult {
  plugins: MarketPluginRow[];
  installed: InstalledMap;
}

const KNOWN_PLUGIN_TYPES: readonly PluginType[] = [
  'applet', 'storefront', 'skill', 'agent', 'mcp', 'provider',
];

function normalizePluginType(type: string): PluginType {
  return (KNOWN_PLUGIN_TYPES as readonly string[]).includes(type)
    ? type as PluginType
    : 'applet';
}

/** Project one not-installed source-tap entry into an Install row. */
export function sourceEntryToRow(
  entry: StoreCatalogEntry,
  sourceName: string | undefined,
  copy: MarketProjectionCopy,
): MarketPluginRow {
  const name = entry.name?.trim() || entry.id;
  const kind = marketKindForPluginType(normalizePluginType(entry.type));
  const tagline = entry.description?.trim() || copy.availableTagline;
  return {
    id: entry.id,
    name,
    tagline,
    version: entry.version || '0.0.0',
    author: sourceName || copy.unknownAuthor,
    official: entry.sourceId === OFFICIAL_SOURCE_ID,
    category: kind,
    group: kind === 'applet' ? copy.groupApplet : copy.groupAgent,
    mark: marketMark(name, entry.id),
    permissions: [],
    details: fallbackDetails(tagline),
    installLocator: { sourceId: entry.sourceId, subdir: entry.subdir ?? '' },
  };
}

/**
 * Project the truthful market catalog and installed map.
 *
 * Distinct states must not collapse into one "installed" bucket: UEA records
 * and present runtime applets are installed (Open); shell bundled applets are
 * additionally non-removable; catalog-only runtime applets and not-installed
 * source-tap entries stay out of the installed map so the card offers
 * Install → download → Open. UEA ids take precedence, then runtime ids, then
 * source-tap entries; the canonical storefront is appended only when absent.
 */
export function projectMarketCatalog(input: ProjectMarketCatalogInput): ProjectMarketCatalogResult {
  const { records, sourceNames, runtimeApplets, sourceEntries, copy } = input;
  const plugins: MarketPluginRow[] = [];
  const installed: InstalledMap = {};
  const emittedIds = new Set<string>();

  for (const record of records) {
    emittedIds.add(record.id);
    plugins.push(projectRecordToRow(record, sourceNames?.get(record.source_id), copy));
    installed[record.id] = {
      version: record.version || '0.0.0',
      installedAt: record.installed_at || 0,
    };
  }

  for (const applet of runtimeApplets) {
    const id = applet.manifest.id;
    if (!id || emittedIds.has(id)) continue;
    emittedIds.add(id);
    const present = isRuntimeAppletPresent(applet.status);
    plugins.push(runtimeAppletToRow(applet, copy, present));
    if (present) installed[id] = runtimeInstalledEntry(applet);
  }

  for (const entry of sourceEntries ?? []) {
    if (!entry?.id || emittedIds.has(entry.id) || entry.installed) continue;
    const subdir = entry.subdir?.trim();
    // Without a tap-relative subdir the installer cannot target the plugin;
    // skip rather than installing the whole tap root.
    if (!subdir) continue;
    emittedIds.add(entry.id);
    plugins.push(sourceEntryToRow(entry, sourceNames?.get(entry.sourceId), copy));
  }

  if (!emittedIds.has(OFFICIAL_STOREFRONT_PLUGIN_ID)) {
    plugins.push(officialStorefrontRow(copy));
  }

  return { plugins, installed };
}

/**
 * Ids that all resolve to the same Station dashboard runtime surface. The
 * resolved web card uses {@link STATION_DASHBOARD_APPLET_ID}; a UEA-installed
 * `peers.dashboard` record is the same destination and must not render twice.
 */
export const DASHBOARD_LAUNCHER_ALIAS_IDS: readonly string[] = [
  STATION_DASHBOARD_APPLET_ID,
  'peers.dashboard',
];

/**
 * Project installed records into ordered launcher cards per top-level kind.
 *
 * The Apps home is the user's installed-app launcher: every launchable applet
 * record (user-installed UEA applets plus shell-built-in applets merged by the
 * host) becomes a tile; store-provider packages are excluded because they open
 * the market rather than a runnable surface. Agent-kind records project into the
 * Agent tab. The Station dashboard is prepended separately by
 * {@link withDashboardLauncherCard} so its URL is resolved at runtime.
 */
export function buildLauncherCards(
  records: readonly ProjectablePluginRecord[],
  copy: MarketProjectionCopy,
): { applets: MarketLauncherCard[]; agents: MarketLauncherCard[] } {
  const applets: MarketLauncherCard[] = [];
  const agents: MarketLauncherCard[] = [];
  for (const record of records) {
    if (isStoreProviderRecord(record)) continue;
    const name = record.name?.trim() || record.id;
    const card: MarketLauncherCard = {
      id: record.id,
      name,
      tagline: copy.installedTagline,
      mark: marketMark(name, record.id),
      official: isOfficialRecord(record),
      version: record.version || '0.0.0',
      category: marketKindForPluginType(record.plugin_type),
    };
    if (card.category === 'agent') agents.push(card);
    else applets.push(card);
  }
  return { applets, agents };
}

/**
 * Prepend the resolved Station dashboard tile and collapse any record-backed
 * dashboard alias so the launcher never shows two cards for one dashboard.
 */
export function withDashboardLauncherCard(
  applets: readonly MarketLauncherCard[],
  dashboardCard: MarketLauncherCard,
): MarketLauncherCard[] {
  const aliases = new Set(DASHBOARD_LAUNCHER_ALIAS_IDS);
  return [dashboardCard, ...applets.filter((card) => !aliases.has(card.id))];
}

/** Stable brand mark for the intrinsic Station dashboard tile. */
export const DASHBOARD_LAUNCHER_MARK: MarketMark = { label: 'D', hue: 212 };

/**
 * Build the single Dashboard launcher card. It exists only when the host
 * resolved a reachable bound Station dashboard URL; the card itself carries
 * no URL (the runtime page re-resolves it) so a stale registry never embeds a
 * dead endpoint.
 */
export function buildDashboardLauncherCard(name: string, tagline: string): MarketLauncherCard {
  return {
    id: STATION_DASHBOARD_APPLET_ID,
    name,
    tagline,
    mark: DASHBOARD_LAUNCHER_MARK,
    official: true,
    version: '0.0.0',
    category: 'applet',
  };
}

/**
 * Resolve the real shell install locator for a catalog row when the host
 * knows one. Record-derived rows are already installed (the surface shows
 * Open/Uninstall for them), so the only installable projected row is the
 * canonical official storefront entry.
 */
export function installLocatorForRow(row: MarketPluginRow): PluginInstallLocator | null {
  if (row.id === OFFICIAL_STOREFRONT_PLUGIN_ID) {
    return { sourceId: OFFICIAL_SOURCE_ID, subdir: 'storefront' };
  }
  return null;
}
