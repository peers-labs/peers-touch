import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { CORE_PAGE_LIST, isDesktopAppletAvailable, resolveAvailablePage } from '../types/navigation';

const SELECTED_ONLY_MODULES = ['channels', 'cron', 'oss', 'command-menu'] as const;
const AI_SETTINGS_MODULES = ['discover', 'memory'] as const;
const SETTINGS_ONLY_MODULES = [...SELECTED_ONLY_MODULES, ...AI_SETTINGS_MODULES] as const;

function moduleSource(moduleId: string): string {
  return readFileSync(new URL(`./${moduleId}.ts`, import.meta.url), 'utf8');
}

function desktopSource(relativePath: string): string {
  return readFileSync(new URL(`../${relativePath}`, import.meta.url), 'utf8');
}

describe('Desktop navigation ownership', () => {
  it.each(SELECTED_ONLY_MODULES)('%s is a selected-only Settings module', (moduleId) => {
    const source = moduleSource(moduleId);

    expect(source).toContain(`id: '${moduleId}'`);
    expect(source).toMatch(/\bsettingsPanel:/);
    expect(source).toContain("sectionHostPolicy: { cache: 'selected-only' }");
    expect(source).not.toMatch(/\bpage:/);
    expect(source).not.toMatch(/\bsidebarEntry:/);
  });

  it.each(AI_SETTINGS_MODULES)('%s is owned only by Settings > AI', (moduleId) => {
    const source = moduleSource(moduleId);

    expect(source).toContain(`id: '${moduleId}'`);
    expect(source).toMatch(/\bsettingsPanel:/);
    expect(source).toMatch(/\bsettingsEntry:/);
    expect(source).toContain("sectionHostPolicy: { cache: 'selected-only' }");
    expect(source).not.toMatch(/\bpage:/);
    expect(source).not.toMatch(/\bsidebarEntry:/);
  });

  it('keeps every Settings module out of page and primary-nav ownership', () => {
    const combinedSource = SETTINGS_ONLY_MODULES.map(moduleSource).join('\n');

    expect(combinedSource).not.toMatch(/\bsidebarEntry:/);
    expect(combinedSource).not.toMatch(/\bpage:/);
  });

  it('keeps the primary rail fixed and rejects dynamic injection', () => {
    const sideNav = desktopSource('components/AppSideNav.tsx');
    const registry = desktopSource('modules/registry.ts');
    const pageIds = [...sideNav.matchAll(/<PrimaryNavAnchor pageId="([^"]+)"/g)]
      .map((match) => match[1]);

    // Owner-mandated primary rail order (2026-12-23 unified-rail landing):
    // search, 小派/Peer (dedicated locked surface that now hosts BOTH the task
    // and Agents perspectives), 会话/Chat, social/Moments, then Settings
    // pinned at the bottom. The standalone 智能体/Agent first-level anchor
    // was removed; the generic `agent` route stays reachable via deep link,
    // command palette and shortcuts (option (a) cut).
    expect(pageIds).toEqual(['search', 'peer', 'chat', 'moments', 'settings']);
    // 小派 remains the source-locked monochrome P brand mark.
    expect(sideNav).toContain('pageId="peer"');
    expect(sideNav).toContain("actionId=\"primary-nav.peer\"");
    expect(sideNav).toContain('data-pt-peer-mark');
    expect(sideNav).toContain('M9 1 H27');
    // The first-level agent anchor / bot tile are gone from the rail.
    expect(sideNav).not.toContain('<PrimaryNavAnchor pageId="agent"');
    expect(sideNav).not.toContain('actionId="primary-nav.agent"');
    expect(sideNav).not.toContain('pinnedAgents');
    expect(sideNav).not.toContain('pinnedApplets');
    expect(sideNav).not.toContain('getModulesWithSidebar');
    expect(registry).not.toContain('SidebarEntry');
    expect(registry).not.toContain('getModulesWithSidebar');
    expect(registry).not.toContain('getModulesWithPages');
  });

  it('returns restored orchestration routes to Agent Chat', () => {
    expect(resolveAvailablePage('agent-orchestration')).toBe('agent');
    expect(isDesktopAppletAvailable('peers.note')).toBe(true);
    expect(resolveAvailablePage('applet:peers.note')).toBe('applet:peers.note');
    expect(resolveAvailablePage('settings')).toBe('settings');
  });

  it('keeps hidden capabilities routable without standalone Marketplace, Memory or Applets grid pages', () => {
    expect(CORE_PAGE_LIST).not.toContain('notes');
    expect(CORE_PAGE_LIST).not.toContain('marketplace');
    expect(CORE_PAGE_LIST).not.toContain('memory');
    // The legacy applet grid launcher was removed; applets open as applet:<id>
    // surfaces owned by Settings → Extensions / the storefront.
    expect(CORE_PAGE_LIST).not.toContain('applets');
    expect(CORE_PAGE_LIST).toContain('moments');
  });

  it('groups all migrated utilities under their Settings owners', () => {
    const source = desktopSource('pages/SettingsPage.tsx');
    const groups = new Map([...source.matchAll(
      /key: '(ai|channels|advanced)',[\s\S]*?sectionKeys: \[([^\]]+)\]/g,
    )].map((match) => [
      match[1],
      [...match[2].matchAll(/'([^']+)'/g)].map((section) => section[1]),
    ]));

    expect(groups.get('ai')).toEqual([
      'models', 'discover', 'knowledge', 'memory', 'skills', 'mcp', 'voice', 'cron', 'agent-growth', 'hooks',
    ]);
    expect(groups.get('channels')).toEqual(['channels', 'connections', 'bots']);
    expect(groups.get('advanced')).toEqual([
      'network', 'storage', 'oss', 'logs', 'tools', 'command-menu', 'extensions', 'extension-diagnostics', 'help',
    ]);
  });

  it('models Applets as the App subgroup of Extensions, not a sibling section', () => {
    const settingsSource = desktopSource('pages/SettingsPage.tsx');
    const extensionsSource = desktopSource('components/settings/ExtensionsSettingsTab.tsx');
    const groupsSource = desktopSource('components/settings/installedGroups.ts');

    // The standalone Advanced → Applets section is gone from the section table.
    expect(settingsSource).not.toMatch(/key: 'applets'/);
    expect(settingsSource).not.toContain('AppletsSettingsTab');
    // rev50: the duplicate standalone Applets card block was removed; applets are
    // the `applet` group inside the single unified installed-extensions browser.
    expect(extensionsSource).not.toContain('AppletsSettingsSection');
    expect(extensionsSource).toContain('ExtensionsInstalledPanel');
    // A storefront is the market-capable app and folds into the same App group.
    expect(groupsSource).toContain("storefront: 'applet'");
  });

  it('allows one governed rail plugin slot without changing the five primary anchors', () => {
    const sideNav = desktopSource('components/AppSideNav.tsx');
    const pluginEntryStore = desktopSource('store/pluginEntry.ts');

    // The fixed primary order stays exactly the five owner-locked anchors
    // after the standalone agent anchor was folded into the unified Peer rail.
    const pageIds = [...sideNav.matchAll(/<PrimaryNavAnchor pageId="([^"]+)"/g)]
      .map((match) => match[1]);
    expect(pageIds).toEqual(['search', 'peer', 'chat', 'moments', 'settings']);

    // The D21 store entry is a separate preference-gated slot. It opens the
    // intrinsic in-shell Plugin module (the promoted React market), never the
    // standalone Lynx storefront applet and never a seventh PrimaryNavAnchor.
    expect(sideNav).toContain('data-pt-rail-plugin-entry');
    expect(sideNav).toContain('data-plugin-store-entry="true"');
    expect(sideNav).toContain('usePluginEntryStore');
    expect(sideNav).toContain('navigateTo(PLUGIN_MARKET_ROUTE)');
    expect(sideNav).not.toContain('navigateTo(`applet:${OFFICIAL_STOREFRONT_PLUGIN_ID}`)');
    expect(pluginEntryStore).toContain('peers-plugin-entry-visible');
    expect(sideNav).not.toContain('pageId="applets"');

    // The intrinsic module is a first-class core route and kernel page.
    expect(CORE_PAGE_LIST).toContain('plugins');
    const registry = desktopSource('pages/registry.ts');
    const descriptor = desktopSource('pages/PluginMarketPage.descriptor.tsx');
    expect(registry).toContain('registerPluginMarketPage()');
    expect(descriptor).toContain("id: 'plugins'");
    expect(descriptor).toContain('PluginMarketPageContainer');
  });

  it('routes owned resources into Settings and rejects removed module routes', () => {
    const hashRouter = desktopSource('hooks/useHashRouter.ts');
    const navigation = desktopSource('hooks/useNavigation.ts');

    expect(hashRouter).not.toContain('getModule');
    expect(hashRouter).not.toContain('parseDocIdFromHash');
    expect(navigation).toContain("setSettingsNav({ tab: 'cron' })");
    expect(navigation).toContain("setSettingsNav({ tab: 'channels' })");
    expect(navigation).toContain("setSettingsNav({ tab: 'discover' })");
    expect(navigation).toContain("setPage(DEFAULT_READY_PAGE)");
  });

  it('keeps removed entries and the duplicate palette out of shell ownership', () => {
    const pageRouter = desktopSource('components/PageRouter.tsx');
    const sideNav = desktopSource('components/AppSideNav.tsx');
    const commandMenu = desktopSource('hooks/useCommandMenuItems.ts');

    expect(pageRouter).not.toContain('NotesPage');
    expect(pageRouter).not.toContain("case 'notes'");
    expect(pageRouter).not.toContain('getModule');
    expect(sideNav).not.toContain('commandPaletteOpen');
    expect(sideNav).not.toContain('layout.command.openPaletteWithShortcut');
    expect(sideNav).not.toContain('pageId="evaluation"');
    expect(sideNav).not.toContain('pageId="marketplace"');
    expect(sideNav).not.toContain('pageId="applets"');
    expect(commandMenu).not.toContain("page: 'evaluation'");
    expect(commandMenu).not.toContain("page: 'marketplace'");
  });
});
