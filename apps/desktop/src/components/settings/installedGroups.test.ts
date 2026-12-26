import { describe, expect, it } from 'vitest';

import {
  EXTENSION_TYPE_ICONS,
  extensionRowIconKey,
  groupInstalledRecords,
  installedGroupKey,
  isMarketRecord,
  mergeBuiltinApplets,
  INSTALLED_PAGE_SIZE,
  matchesInstalledQuery,
  pageCount,
  paginateRecords,
  projectDomainRows,
} from './installedGroups';
import type { InstalledRecord } from '../../extensibility/api';

function record(overrides: Partial<InstalledRecord> = {}): InstalledRecord {
  return {
    id: 'peers.x',
    name: 'X',
    plugin_type: 'applet',
    version: '1.0.0',
    source_id: 'src',
    revision: 'rev',
    dir: 'dir',
    integrity: 'sha256:abc',
    state: 'enabled',
    installed_at: 1,
    updated_at: 1,
    history: [],
    runtimes: [],
    ...overrides,
  };
}

describe('installedGroups', () => {
  it('maps every plugin type to a group key', () => {
    expect(installedGroupKey('applet')).toBe('applet');
    // rev50: a storefront is the market-capable app, not a separate category.
    expect(installedGroupKey('storefront')).toBe('applet');
    expect(installedGroupKey('agent')).toBe('agent');
    expect(installedGroupKey('skill')).toBe('skill');
    expect(installedGroupKey('mcp')).toBe('mcp');
    expect(installedGroupKey('provider')).toBe('provider');
  });

  it('flags storefront records as market apps', () => {
    expect(isMarketRecord(record({ plugin_type: 'storefront' }))).toBe(true);
    expect(isMarketRecord(record({ plugin_type: 'applet' }))).toBe(false);
  });

  it('resolves a distinct row glyph per type and a Store glyph for market rows', () => {
    expect(extensionRowIconKey(record({ plugin_type: 'applet' }))).toBe('applet');
    expect(extensionRowIconKey(record({ plugin_type: 'agent' }))).toBe('agent');
    expect(extensionRowIconKey(record({ plugin_type: 'skill' }))).toBe('skill');
    expect(extensionRowIconKey(record({ plugin_type: 'mcp' }))).toBe('mcp');
    expect(extensionRowIconKey(record({ plugin_type: 'provider' }))).toBe('provider');
    expect(extensionRowIconKey(record({ plugin_type: 'storefront' }))).toBe('storefront');
    for (const key of ['applet', 'agent', 'skill', 'mcp', 'provider', 'storefront'] as const) {
      expect(EXTENSION_TYPE_ICONS[key]).toBeTruthy();
    }
  });

  it('groups a storefront together with applets under the App group', () => {
    const groups = groupInstalledRecords([
      record({ id: 'peers.storefront', plugin_type: 'storefront' }),
      record({ id: 'peers.dashboard', plugin_type: 'applet' }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].key).toBe('applet');
    expect(groups[0].records.map(r => r.id)).toEqual(['peers.storefront', 'peers.dashboard']);
  });

  it('matches name, id, version and type case-insensitively', () => {
    const item = record({ name: 'Code Review', id: 'skill.code-review', plugin_type: 'skill', version: '0.8.4' });
    expect(matchesInstalledQuery(item, 'code review')).toBe(true);
    expect(matchesInstalledQuery(item, 'SKILL')).toBe(true);
    expect(matchesInstalledQuery(item, '0.8')).toBe(true);
    expect(matchesInstalledQuery(item, 'nope')).toBe(false);
    expect(matchesInstalledQuery(item, '  ')).toBe(true);
  });

  it('groups records in canonical order and omits empty groups', () => {
    const groups = groupInstalledRecords([
      record({ id: 'mcp.fs', plugin_type: 'mcp' }),
      record({ id: 'app.a', plugin_type: 'applet' }),
      record({ id: 'skill.x', plugin_type: 'skill' }),
    ]);
    expect(groups.map(g => g.key)).toEqual(['applet', 'skill', 'mcp']);
    expect(groups[0]).toMatchObject({ key: 'applet', total: 1, enabledCount: 1 });
  });

  it('filters before grouping so non-matching groups disappear', () => {
    const groups = groupInstalledRecords([
      record({ id: 'mcp.fs', plugin_type: 'mcp' }),
      record({ id: 'skill.x', plugin_type: 'skill' }),
    ], 'mcp');
    expect(groups).toHaveLength(1);
    expect(groups[0].key).toBe('mcp');
    expect(groups[0].records.map(r => r.id)).toEqual(['mcp.fs']);
  });

  it('computes page counts and clamps out-of-range pages', () => {
    expect(pageCount(0)).toBe(1);
    expect(pageCount(INSTALLED_PAGE_SIZE)).toBe(1);
    expect(pageCount(INSTALLED_PAGE_SIZE + 1)).toBe(2);
    const items = Array.from({ length: 7 }, (_, i) => i);
    expect(paginateRecords(items, 1)).toHaveLength(5);
    expect(paginateRecords(items, 2)).toEqual([5, 6]);
    expect(paginateRecords(items, 99)).toEqual([5, 6]);
  });

  it('merges built-in applets, dedupes adopted ids and orders market first', () => {
    const rows = mergeBuiltinApplets(
      [
        record({ id: 'peers.dashboard', plugin_type: 'applet' }),
        record({ id: 'peers.storefront', plugin_type: 'storefront' }),
      ],
      [
        { status: 'installed', manifest: { id: 'peers.storefront', name: 'Store', version: '0.4.0' } },
        { status: 'installed', manifest: { id: 'peers.note', name: 'Note', version: '0.1.0' } },
        { status: 'disabled', manifest: { id: 'peers.files', name: 'Files', version: '0.3.0' } },
      ],
    );
    expect(rows.map(r => r.id)).toEqual(['peers.storefront', 'peers.dashboard', 'peers.note', 'peers.files']);
    const note = rows.find(r => r.id === 'peers.note');
    expect(note?.builtin).toBe(true);
    expect(note?.state).toBe('enabled');
    const files = rows.find(r => r.id === 'peers.files');
    expect(files?.state).toBe('disabled');
    // Adopted storefront from the runtime catalog is not duplicated.
    expect(rows.filter(r => r.id === 'peers.storefront')).toHaveLength(1);
  });

  it('projects real skill/mcp/agent domains into grouped rows with prefixed ids', () => {
    const rows = projectDomainRows({
      skills: [{ id: 'skill-1', name: 'Meeting Notes', version: '1.0.0', enabled: true }],
      mcpServers: [{ id: 'filesystem', name: 'Filesystem MCP', enabled: false }],
      agents: [{ id: 'agent-a', name: '小派', version: '3' }],
    });
    expect(rows.map((r) => [r.id, r.plugin_type, r.domain, r.domainId, r.state])).toEqual([
      ['skill:skill-1', 'skill', 'skill', 'skill-1', 'enabled'],
      ['mcp:filesystem', 'mcp', 'mcp', 'filesystem', 'disabled'],
      ['agent:agent-a', 'agent', 'agent', 'agent-a', 'enabled'],
    ]);
    // Every projected row routes to the correct inventory group.
    expect(rows.map((r) => installedGroupKey(r.plugin_type))).toEqual(['skill', 'mcp', 'agent']);
  });

  it('returns no domain rows when the domain stores are empty', () => {
    expect(projectDomainRows({})).toEqual([]);
  });
});
