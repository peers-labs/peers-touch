import { describe, expect, it, vi } from 'vitest';

vi.mock('../settings/PluginSourcesSection', () => ({
  OFFICIAL_SOURCE_ID: 'peers-plugins',
  OFFICIAL_STOREFRONT_PLUGIN_ID: 'peers.storefront',
  isOfficialLocator: (locator: string) =>
    locator.includes('github.com/peers-labs/peers-plugins'),
}));

import {
  PLUGIN_MARKET_ROUTE,
  STATION_DASHBOARD_APPLET_ID,
  consumeMarketSourceRequest,
  requestMarketSource,
  buildDashboardLauncherCard,
  buildInstalledMap,
  buildLauncherCards,
  ensureOfficialSource,
  installLocatorForRow,
  isRuntimeAppletPresent,
  isStoreProviderRecord,
  marketKindForPluginType,
  marketMark,
  officialStorefrontRow,
  projectMarketCatalog,
  projectMarketSource,
  projectRecordToRow,
  runtimeAppletToRow,
  runtimeInstalledEntry,
  withDashboardLauncherCard,
  type MarketProjectionCopy,
  type ProjectablePluginRecord,
} from './pluginMarketProjection';
import type { SourceRecord } from '../../extensibility/api';
import type { RuntimeAppletInfo } from '../../store/applets';
import type { MarketPluginRow } from '@peers-touch/ui-composite/plugin-market';

const copy: MarketProjectionCopy = {
  installedTagline: 'Installed plugin',
  builtinTagline: 'Built-in app',
  availableTagline: 'Available to install',
  unknownAuthor: 'Unknown source',
  groupApplet: 'Apps',
  groupAgent: 'Agent plugins',
  officialStorefrontName: 'Plugin Storefront',
  officialStorefrontTagline: 'Official storefront',
  officialAuthor: 'Peers Touch',
};

function record(overrides: Partial<ProjectablePluginRecord> = {}): ProjectablePluginRecord {
  return {
    id: 'peers.note',
    name: 'Note',
    plugin_type: 'applet',
    version: '0.2.0',
    source_id: 'peers-plugins',
    revision: 'abc',
    dir: '/tmp/note',
    integrity: 'sha256:x',
    state: 'enabled',
    installed_at: 123,
    updated_at: 124,
    history: [],
    runtimes: [],
    trust_tier: 0,
    ...overrides,
  };
}

function source(overrides: Partial<SourceRecord> = {}): SourceRecord {
  return {
    id: 'peers-plugins',
    name: 'Peers Plugins',
    locator: 'https://github.com/peers-labs/peers-plugins.git',
    kind: 'git',
    reference: null,
    enabled: true,
    added_at: 1,
    ...overrides,
  };
}

describe('plugin market projection', () => {
  it('uses the intrinsic plugins route id', () => {
    expect(PLUGIN_MARKET_ROUTE).toBe('plugins');
  });

  it('hands a Settings source request to the next market mount exactly once', () => {
    requestMarketSource('s-local');
    expect(consumeMarketSourceRequest()).toBe('s-local');
    expect(consumeMarketSourceRequest()).toBeNull();
  });

  it('maps kernel plugin types onto the two composite kinds', () => {
    expect(marketKindForPluginType('applet')).toBe('applet');
    expect(marketKindForPluginType('storefront')).toBe('applet');
    expect(marketKindForPluginType('agent')).toBe('agent');
    expect(marketKindForPluginType('skill')).toBe('agent');
    expect(marketKindForPluginType('mcp')).toBe('agent');
    expect(marketKindForPluginType('provider')).toBe('agent');
  });

  it('derives a deterministic mark from the name', () => {
    const a = marketMark('Note', 'peers.note');
    const b = marketMark('Note', 'peers.note');
    expect(a).toEqual(b);
    expect(a.label).toBe('N');
    expect(a.hue).toBeGreaterThanOrEqual(0);
    expect(a.hue).toBeLessThan(360);
    expect(marketMark('  ', 'x').label).toBe('?');
  });

  it('projects sources with official/community/custom kinds and trust', () => {
    const official = projectMarketSource(source());
    expect(official.kind).toBe('official');
    expect(official.trusted).toBe(true);
    expect(official.url).toContain('peers-plugins');

    const community = projectMarketSource(source({
      id: 'team-tap',
      locator: 'https://github.com/team/plugins.git',
    }));
    expect(community.kind).toBe('community');
    expect(community.trusted).toBe(false);

    const local = projectMarketSource(source({ id: 'local', kind: 'local', locator: '/srv/tap' }));
    expect(local.kind).toBe('custom');
    expect(local.url).toBe('/srv/tap');
  });

  it('guarantees an official source option and dedupes existing ids', () => {
    const seeded = ensureOfficialSource([projectMarketSource(source())]);
    expect(seeded).toHaveLength(1);
    expect(seeded[0].id).toBe('peers-plugins');

    const empty = ensureOfficialSource([]);
    expect(empty).toHaveLength(1);
    expect(empty[0]).toMatchObject({ id: 'peers-plugins', kind: 'official', trusted: true });
  });

  it('projects records into rows with honest fallbacks', () => {
    const row = projectRecordToRow(record(), 'Peers Plugins', copy);
    expect(row).toMatchObject({
      id: 'peers.note',
      name: 'Note',
      version: '0.2.0',
      author: 'Peers Plugins',
      official: true,
      category: 'applet',
      group: 'Apps',
      installedVersion: '0.2.0',
    });
    expect(row.permissions).toEqual([]);
    expect(row.details.requirements).toEqual([]);
    expect(row.details.security).toEqual([]);
    expect(row.details.network.required).toBe(false);
    expect(row.mark.label).toBe('N');
  });

  it('falls back to unknown author and 0.0.0 for sparse records', () => {
    const row = projectRecordToRow(record({ name: '', version: '', trust_tier: 3, source_id: 'other' }), undefined, copy);
    expect(row.name).toBe('peers.note');
    expect(row.version).toBe('0.0.0');
    expect(row.author).toBe('Unknown source');
    expect(row.official).toBe(false);
  });

  it('projects installed applets to the launcher and agents to the Agent tab', () => {
    const rows = [
      record(),
      record({ id: 'peers.skill', plugin_type: 'skill', name: 'Skill' }),
    ];
    expect(buildInstalledMap(rows)).toEqual({
      'peers.note': { version: '0.2.0', installedAt: 123 },
      'peers.skill': { version: '0.2.0', installedAt: 123 },
    });
    const launcher = buildLauncherCards(rows, copy);
    // Installed launchable applets (incl. shell-built-in merged records) show
    // as launcher tiles; the adapter prepends the resolved Dashboard card.
    expect(launcher.applets.map((card) => card.id)).toEqual(['peers.note']);
    expect(launcher.agents.map((card) => card.id)).toEqual(['peers.skill']);
  });

  it('builds the stable station.dashboard launcher card', () => {
    const card = buildDashboardLauncherCard('Dashboard', 'Station console');
    expect(card.id).toBe(STATION_DASHBOARD_APPLET_ID);
    expect(card.id).toBe('station.dashboard');
    expect(card.name).toBe('Dashboard');
    expect(card.category).toBe('applet');
    expect(card.official).toBe(true);
    expect(card.mark.label).toBe('D');
    expect(card.mark.hue).toBeGreaterThanOrEqual(0);
    expect(card.mark.hue).toBeLessThan(360);
  });

  it('recognises store-protocol providers independent of transport', () => {
    expect(isStoreProviderRecord(record({ plugin_type: 'storefront' }))).toBe(true);
    // A web/Lynx package typed as applet but declaring the store capability is
    // still a market provider.
    expect(isStoreProviderRecord(record({
      plugin_type: 'applet',
      capabilities: ['store', 'store.read'],
    }))).toBe(true);
    expect(isStoreProviderRecord(record({
      plugin_type: 'applet',
      capabilities: { store: true },
    }))).toBe(true);
    // Ordinary launchable apps are not stores.
    expect(isStoreProviderRecord(record())).toBe(false);
    expect(isStoreProviderRecord(record({ capabilities: ['storage'] }))).toBe(false);
  });

  it('keeps store providers out of the Apps-home launcher while retaining ordinary apps', () => {
    const rows = [
      record(),
      record({ id: 'peers.storefront', name: 'Peers Plugin Store', plugin_type: 'storefront' }),
      record({ id: 'community.webstore', name: 'Web Store', plugin_type: 'applet', capabilities: ['store'] }),
      record({ id: 'peers.vocab', name: 'Vocab', plugin_type: 'applet' }),
    ];
    const launcher = buildLauncherCards(rows, copy);
    expect(launcher.applets.map((card) => card.id)).toEqual(['peers.note', 'peers.vocab']);
  });

  it('prepends the Dashboard card and de-duplicates the peers.dashboard alias', () => {
    const dashboard = buildDashboardLauncherCard('Dashboard', 'Station console');
    const applets = [
      { id: 'peers.dashboard', name: 'Dashboard', tagline: 'dash', official: true, version: '1', mark: { label: 'P', hue: 0 }, category: 'applet' as const },
      { id: 'peers.vocab', name: 'Vocab', tagline: 'vocab', official: false, version: '1', mark: { label: 'V', hue: 1 }, category: 'applet' as const },
    ];
    const merged = withDashboardLauncherCard(applets, dashboard);
    expect(merged.map((card) => card.id)).toEqual(['station.dashboard', 'peers.vocab']);
  });

  it('projects the canonical storefront row as an installable official entry', () => {
    const row = officialStorefrontRow(copy);
    expect(row.id).toBe('peers.storefront');
    expect(row.official).toBe(true);
    expect(row.category).toBe('applet');
    expect(installLocatorForRow(row)).toEqual({ sourceId: 'peers-plugins', subdir: 'storefront' });
  });

  it('only resolves install locators for rows the shell can install', () => {
    const generic: MarketPluginRow = officialStorefrontRow(copy);
    expect(installLocatorForRow(generic)).not.toBeNull();
    const other = { ...generic, id: 'community.foo' };
    expect(installLocatorForRow(other)).toBeNull();
  });

  function runtimeApplet(overrides: Partial<RuntimeAppletInfo> = {}): RuntimeAppletInfo {
    return {
      manifest: {
        id: 'peers.vocab',
        name: 'Vocab',
        version: '1.0.0',
        description: 'Learn words',
        author: 'Peers',
      } as RuntimeAppletInfo['manifest'],
      status: 'available',
      source: 'station',
      ...overrides,
    };
  }

  it('classifies runtime statuses by whether bytes are present', () => {
    expect(isRuntimeAppletPresent('available')).toBe(false);
    expect(isRuntimeAppletPresent('revoked')).toBe(false);
    expect(isRuntimeAppletPresent('installed')).toBe(true);
    expect(isRuntimeAppletPresent('active')).toBe(true);
    expect(isRuntimeAppletPresent('disabled')).toBe(true);
    expect(isRuntimeAppletPresent('update-available')).toBe(true);
  });

  it('projects a download-only catalog applet as installable, not installed', () => {
    const applet = runtimeApplet({ status: 'available', source: 'station' });
    const row = runtimeAppletToRow(applet, copy, false);
    expect(row.tagline).toBe('Learn words');
    expect(row.installedVersion).toBeUndefined();
    expect(runtimeInstalledEntry({ ...applet, status: 'installed' }).removable).toBe(true);
  });

  it('labels shell-bundled applets as built-in and non-removable', () => {
    const note = runtimeApplet({
      manifest: { id: 'peers.note', name: 'Note', version: '0.3.0' } as RuntimeAppletInfo['manifest'],
      status: 'installed',
      source: 'bundled-official',
    });
    const row = runtimeAppletToRow(note, copy, true);
    expect(row.tagline).toBe('Built-in app');
    expect(row.official).toBe(true);
    expect(runtimeInstalledEntry(note)).toMatchObject({ builtin: true, removable: false });
  });

  it('keeps uninstalled catalog entries out of the installed map and marks builtins', () => {
    const result = projectMarketCatalog({
      records: [
        record({ id: 'peers.storefront', name: 'Peers Plugin Store', plugin_type: 'storefront' }),
        record({ id: 'peers.dashboard', name: 'Peers Dashboard', plugin_type: 'applet' }),
      ],
      runtimeApplets: [
        runtimeApplet({
          manifest: { id: 'peers.note', name: 'Note', version: '0.3.0' } as RuntimeAppletInfo['manifest'],
          status: 'installed',
          source: 'bundled-official',
        }),
        runtimeApplet({
          manifest: { id: 'hello-lynx', name: 'Hello Lynx', version: '0.1.0' } as RuntimeAppletInfo['manifest'],
          status: 'installed',
          source: 'bundled-official',
        }),
        runtimeApplet({ status: 'available', source: 'station' }),
      ],
      copy,
    });

    // UEA records are installed and removable by default.
    expect(result.installed['peers.storefront']).toMatchObject({ version: '0.2.0' });
    expect(result.installed['peers.dashboard']).toBeDefined();
    // Bundled built-ins are present but cannot be removed.
    expect(result.installed['peers.note']).toMatchObject({ builtin: true, removable: false });
    expect(result.installed['hello-lynx']).toMatchObject({ builtin: true, removable: false });
    // The download-only vocab entry must NOT be in the installed map.
    expect(result.installed['peers.vocab']).toBeUndefined();

    const vocabRow = result.plugins.find((plugin) => plugin.id === 'peers.vocab');
    expect(vocabRow).toBeDefined();
    expect(vocabRow?.tagline).toBe('Learn words');
    // Storefront already owned by a record, so no synthetic duplicate.
    expect(result.plugins.filter((plugin) => plugin.id === 'peers.storefront')).toHaveLength(1);
  });

  it('appends the installable official storefront only when absent everywhere', () => {
    const empty = projectMarketCatalog({ records: [], runtimeApplets: [], copy });
    expect(empty.plugins.some((plugin) => plugin.id === 'peers.storefront')).toBe(true);
    expect(empty.installed['peers.storefront']).toBeUndefined();

    const withRuntime = projectMarketCatalog({
      records: [],
      runtimeApplets: [runtimeApplet({
        manifest: { id: 'peers.storefront', name: 'Store' } as RuntimeAppletInfo['manifest'],
        status: 'available',
        source: 'station',
      })],
      copy,
    });
    expect(withRuntime.plugins.filter((plugin) => plugin.id === 'peers.storefront')).toHaveLength(1);
  });

  function sourceEntry(overrides: Partial<import('../../extensibility/api').StoreCatalogEntry> = {}) {
    return {
      id: 'peers.vocab',
      type: 'applet',
      name: 'Vocab',
      description: 'Learn words',
      version: '0.1.0',
      sourceId: 's-local',
      revision: 'rev1',
      installed: false,
      updateAvailable: false,
      permissions: [],
      subdir: 'applets/peers.vocab',
      ...overrides,
    };
  }

  it('projects not-installed source tap entries as Install rows with a real locator', () => {
    const result = projectMarketCatalog({
      records: [],
      runtimeApplets: [],
      sourceEntries: [sourceEntry()],
      sourceNames: new Map([['s-local', 'Our Peers Plugins']]),
      copy,
    });
    const row = result.plugins.find((plugin) => plugin.id === 'peers.vocab');
    expect(row).toBeDefined();
    expect(row?.tagline).toBe('Learn words');
    expect(row?.author).toBe('Our Peers Plugins');
    expect(row?.installLocator).toEqual({ sourceId: 's-local', subdir: 'applets/peers.vocab' });
    // Not installed -> no Open entry.
    expect(result.installed['peers.vocab']).toBeUndefined();
  });

  it('does not duplicate installed source entries or entries without a subdir', () => {
    const result = projectMarketCatalog({
      records: [record({ id: 'peers.vocab', name: 'Vocab' })],
      runtimeApplets: [],
      sourceEntries: [
        sourceEntry({ installed: true }),
        sourceEntry({ id: 'peers.nosub', subdir: undefined }),
        sourceEntry({ id: 'peers.hello', subdir: 'applets/peers.hello' }),
      ],
      copy,
    });
    expect(result.plugins.filter((plugin) => plugin.id === 'peers.vocab')).toHaveLength(1);
    expect(result.plugins.some((plugin) => plugin.id === 'peers.nosub')).toBe(false);
    expect(result.plugins.some((plugin) => plugin.id === 'peers.hello')).toBe(true);
  });

  it('maps source skill/mcp entries to the agent bucket', () => {
    const result = projectMarketCatalog({
      records: [],
      runtimeApplets: [],
      sourceEntries: [sourceEntry({ id: 'peers.commit', type: 'skill', subdir: 'skills/peers.commit' })],
      copy,
    });
    expect(result.plugins.find((plugin) => plugin.id === 'peers.commit')?.category).toBe('agent');
  });
});
