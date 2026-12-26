import { AppWindow, Bot, Cpu, Plug, Sparkles, Store, type LucideIcon } from 'lucide-react';

import type { InstalledRecord, PluginType } from '../../extensibility/api';

/**
 * Grouping + filtering for the installed-extensions browser.
 *
 * This is the production counterpart of the confirmed prototype IA: related
 * plugin types share one headed group, each group paginates independently so
 * paging never reflows sibling groups. The helpers are pure and unit-tested;
 * the component owns React state and the native actions.
 */

export type InstalledGroupKey =
  | 'applet'
  | 'agent'
  | 'skill'
  | 'mcp'
  | 'provider';

/** Fixed page size shared with the prototype; groups rarely exceed this. */
export const INSTALLED_PAGE_SIZE = 5;

/**
 * Display order mirrors the confirmed prototype rev50 (apps first, then
 * agent/skill/mcp/provider). A storefront is an app with the market
 * capability, so it belongs to the App group rather than its own category.
 */
export const INSTALLED_GROUP_ORDER: readonly InstalledGroupKey[] = [
  'applet',
  'agent',
  'skill',
  'mcp',
  'provider',
];

const TYPE_TO_GROUP: Record<PluginType, InstalledGroupKey> = {
  applet: 'applet',
  storefront: 'applet',
  agent: 'agent',
  skill: 'skill',
  mcp: 'mcp',
  provider: 'provider',
};

/**
 * A row in the unified installed-extensions inventory. UEA kernel records are
 * authoritative for installed packages; `builtin` rows are bundled/runtime
 * applets (Note/Atelier/Hello) that exist outside records.json and are
 * launchable but not uninstallable from this surface.
 */
export type InstalledDomain = 'uea' | 'skill' | 'mcp' | 'agent';

/**
 * A row in the unified installed-extensions inventory. UEA kernel records are
 * authoritative for installed packages; `builtin` rows are bundled/runtime
 * applets (Note/Atelier/Hello) that exist outside records.json and are
 * launchable but not uninstallable from this surface. `domain` marks entities
 * that live in a separate domain store (skill/mcp/agent); `domainId` is the
 * real id those domain actions need.
 */
export type InstalledExtensionRow = InstalledRecord & {
  readonly builtin?: boolean;
  readonly domain?: InstalledDomain;
  readonly domainId?: string;
};

/** Minimal domain item shape the projection accepts from the domain stores. */
export interface DomainInventoryItem {
  readonly id: string;
  readonly name: string;
  readonly version?: string;
  readonly enabled?: boolean;
}

export interface DomainInventoryInput {
  readonly skills?: readonly DomainInventoryItem[];
  readonly mcpServers?: readonly DomainInventoryItem[];
  readonly agents?: readonly DomainInventoryItem[];
}

function syntheticDomainRecord(
  domain: Exclude<InstalledDomain, 'uea'>,
  domainId: string,
  pluginType: PluginType,
  item: DomainInventoryItem,
  state: InstalledRecord['state'],
): InstalledExtensionRow {
  return {
    // Prefix so domain rows never collide with UEA ids in React keys/maps.
    id: `${domain}:${item.id}`,
    name: item.name,
    plugin_type: pluginType,
    version: item.version || '0.0.0',
    source_id: domain,
    revision: domain,
    dir: '',
    integrity: '',
    state,
    installed_at: 0,
    updated_at: 0,
    history: [],
    runtimes: [],
    domain,
    domainId,
  };
}

/**
 * Project the real Skill/MCP/Agent domain stores into the same grouped
 * inventory. These are first-party domain entities (not prototype samples);
 * their enable/disable/configure actions stay owned by their own stores.
 */
export function projectDomainRows(input: DomainInventoryInput): InstalledExtensionRow[] {
  const skills = (input.skills ?? []).map((item) =>
    syntheticDomainRecord('skill', item.id, 'skill', item, item.enabled ? 'enabled' : 'disabled'));
  const mcpServers = (input.mcpServers ?? []).map((item) =>
    syntheticDomainRecord('mcp', item.id, 'mcp', item, item.enabled ? 'enabled' : 'disabled'));
  // Agents are a roster with no enabled flag; they are always available and
  // the row action is "configure profile" rather than a lifecycle toggle.
  const agents = (input.agents ?? []).map((item) =>
    syntheticDomainRecord('agent', item.id, 'agent', item, 'enabled'));
  return [...skills, ...mcpServers, ...agents];
}

export function installedGroupKey(type: PluginType): InstalledGroupKey {
  return TYPE_TO_GROUP[type] ?? 'applet';
}

/**
 * A storefront is the market-capable app inside the App group. The internal
 * plugin_type stays `storefront` for routing/trust; the UI only shows a small
 * market marker, never a Storefront category.
 */
export function isMarketRecord(record: Pick<InstalledRecord, 'plugin_type'>): boolean {
  return record.plugin_type === 'storefront';
}

/**
 * Leading glyph for each type, shared by group headings and rows so the two
 * never drift. Mirrors the prototype: a storefront uses Store; the other
 * groups use AppWindow/Bot/Sparkles/Plug/Cpu.
 */
export const EXTENSION_TYPE_ICONS: Record<InstalledGroupKey | 'storefront', LucideIcon> = {
  applet: AppWindow,
  agent: Bot,
  skill: Sparkles,
  mcp: Plug,
  provider: Cpu,
  storefront: Store,
};

/** Resolve the row glyph key; a market row keeps the Store marker icon. */
export function extensionRowIconKey(
  record: Pick<InstalledRecord, 'plugin_type'>,
): InstalledGroupKey | 'storefront' {
  if (isMarketRecord(record)) return 'storefront';
  return installedGroupKey(record.plugin_type);
}

/** Minimal runtime-applet shape needed to fold built-ins into the inventory. */
export interface BuiltinAppletLike {
  readonly status?: string;
  readonly manifest: {
    readonly id: string;
    readonly name: string;
    readonly version?: string;
  };
}

/**
 * Merge authoritative UEA records with runtime applets that have no records
 * row (bundled Note/Atelier/Hello). UEA ids win so adopted dashboard/storefront
 * are not duplicated. Market apps are ordered first inside the App group;
 * built-ins are appended as open-only rows.
 */
export function mergeBuiltinApplets(
  records: readonly InstalledRecord[],
  runtimeApplets: readonly BuiltinAppletLike[],
): InstalledExtensionRow[] {
  const knownIds = new Set(records.map((record) => record.id));
  const market = records.filter(isMarketRecord);
  const rest = records.filter((record) => !isMarketRecord(record));
  const builtins: InstalledExtensionRow[] = runtimeApplets
    .filter((applet) => !knownIds.has(applet.manifest.id))
    .map((applet) => ({
      id: applet.manifest.id,
      name: applet.manifest.name,
      plugin_type: 'applet' as const,
      version: applet.manifest.version || '0.0.0',
      source_id: 'builtin',
      revision: 'builtin',
      dir: '',
      integrity: '',
      state: applet.status === 'disabled' ? ('disabled' as const) : ('enabled' as const),
      installed_at: 0,
      updated_at: 0,
      history: [],
      runtimes: [],
      builtin: true,
    }));
  return [...market, ...rest, ...builtins];
}

/** Case-insensitive match against the identity fields a user would search. */
export function matchesInstalledQuery(record: InstalledRecord, query: string): boolean {
  const term = query.trim().toLowerCase();
  if (!term) return true;
  return [record.name, record.id, record.version, record.plugin_type]
    .some((value) => value.toLowerCase().includes(term));
}

export interface InstalledGroup {
  readonly key: InstalledGroupKey;
  readonly records: readonly InstalledRecord[];
  readonly total: number;
  readonly enabledCount: number;
}

/**
 * Filter then group records in canonical order. Empty groups are omitted so a
 * search that matches one type does not render empty sibling cards.
 */
export function groupInstalledRecords(
  records: readonly InstalledRecord[],
  query = '',
): InstalledGroup[] {
  const filtered = records.filter((record) => matchesInstalledQuery(record, query));
  const buckets = new Map<InstalledGroupKey, InstalledRecord[]>();
  for (const key of INSTALLED_GROUP_ORDER) buckets.set(key, []);
  for (const record of filtered) {
    buckets.get(installedGroupKey(record.plugin_type))?.push(record);
  }
  const groups: InstalledGroup[] = [];
  for (const key of INSTALLED_GROUP_ORDER) {
    const groupRecords = buckets.get(key) ?? [];
    if (groupRecords.length === 0) continue;
    groups.push({
      key,
      records: groupRecords,
      total: groupRecords.length,
      enabledCount: groupRecords.filter((record) => record.state === 'enabled').length,
    });
  }
  return groups;
}

export function pageCount(total: number, pageSize = INSTALLED_PAGE_SIZE): number {
  return Math.max(1, Math.ceil(total / pageSize));
}

export function paginateRecords<T>(
  records: readonly T[],
  page: number,
  pageSize = INSTALLED_PAGE_SIZE,
): T[] {
  const count = pageCount(records.length, pageSize);
  const safePage = Math.min(Math.max(1, page), count);
  const start = (safePage - 1) * pageSize;
  return records.slice(start, start + pageSize);
}
