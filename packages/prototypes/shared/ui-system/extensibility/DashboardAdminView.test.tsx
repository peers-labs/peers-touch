import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { DashboardAdminView, PluginTable, type DashboardLabels } from './DashboardAdminView';
import { projectDashboard, type DashboardAccessContext, type PluginRow } from './dashboard-model';

const labels: DashboardLabels = {
  title: 'Dashboard',
  subtitle: 'Station plugin administration',
  deniedTitle: 'Admin access required',
  deniedBody: 'Your role or delegated scope cannot manage plugins.',
  cardPlugins: 'Plugins',
  cardEnabled: 'Enabled',
  cardConsent: 'Consent pending',
  cardRevoked: 'Revoked tokens',
  overviewHeading: 'Overview',
  pluginsHeading: 'Plugins',
  consentHeading: 'Consent queue',
  emptyPlugins: 'No plugins installed.',
  columnPlugin: 'Plugin',
  columnVersion: 'Version',
  columnType: 'Type',
  columnState: 'State',
  columnTrust: 'Trust',
  columnRuntimes: 'Runtimes',
  actionRevoke: 'Revoke',
  actionUninstall: 'Uninstall',
  stateInstalled: 'Installed',
  stateEnabled: 'Enabled',
  stateDisabled: 'Disabled',
};

const allScopes = [
  'admin.overview.read',
  'admin.plugins.read',
  'admin.plugins.install',
  'admin.plugins.uninstall',
  'admin.gateway.revoke',
];

const plugins: PluginRow[] = [
  { id: 'peers.dashboard', name: 'Dashboard', version: '0.1.0', type: 'applet', state: 'enabled', trust: 'L0-official', runtimeCount: 1, consentPending: 0 },
  { id: 'peers.vocab', name: 'Vocab', version: '0.1.0', type: 'applet', state: 'installed', trust: 'L0-official', runtimeCount: 3, consentPending: 2 },
];

const overview = { stationId: 'st-1', pluginCount: 2, enabledCount: 1, pendingConsentCount: 2, revokedTokenCount: 0 };

function access(overrides: Partial<DashboardAccessContext> = {}): DashboardAccessContext {
  return {
    role: 'admin',
    trust: 'L0-official',
    declaredCapabilities: allScopes,
    scopes: allScopes,
    ...overrides,
  };
}

function findByAttr(node: ReactElement | null | undefined, key: string, value: string): ReactElement | null {
  if (!node || typeof node !== 'object') return null;
  const props = node.props as Record<string, unknown>;
  if (props && props[key] === value) return node;
  const children = props?.children;
  const list = Array.isArray(children) ? children : [children];
  for (const child of list) {
    if (child && typeof child === 'object' && 'type' in (child as object)) {
      const found = findByAttr(child as ReactElement, key, value);
      if (found) return found;
    }
  }
  return null;
}

describe('DashboardAdminView lynx-web adapter', () => {
  it('renders a fail-closed denied panel for members with no management controls', () => {
    const view = projectDashboard(access({ role: 'member' }), overview, plugins);
    const html = renderToStaticMarkup(<DashboardAdminView view={view} labels={labels} />);
    expect(html).toContain('data-pt-dashboard-denied');
    expect(html).toContain('Admin access required');
    expect(html).not.toContain('data-pt-dashboard-revoke');
    expect(html).not.toContain('data-pt-dashboard-uninstall');
    expect(html).not.toContain('data-pt-dashboard-table');
  });

  it('renders the denied panel for anonymous callers', () => {
    const view = projectDashboard(access({ role: 'anonymous' }), overview, plugins);
    const html = renderToStaticMarkup(<DashboardAdminView view={view} labels={labels} />);
    expect(html).toContain('data-pt-dashboard-denied');
    expect(html).not.toContain('data-pt-dashboard-overview');
    expect(html).not.toContain('data-pt-dashboard-table');
  });

  it('renders overview cards, plugin rows and the consent queue for owner/admin', () => {
    const view = projectDashboard(access({ role: 'owner' }), overview, plugins);
    const html = renderToStaticMarkup(<DashboardAdminView view={view} labels={labels} />);
    expect(html).toContain('data-pt-dashboard');
    expect(html).toContain('data-pt-dashboard-card="plugins"');
    expect(html).toContain('data-pt-dashboard-plugin="peers.vocab"');
    expect(html).toContain('data-pt-dashboard-consent="peers.vocab"');
    expect(html).toContain('Vocab');
  });

  it('hides revoke controls when the delegated scope omits admin.gateway.revoke', () => {
    const scopes = allScopes.filter((s) => s !== 'admin.gateway.revoke');
    const view = projectDashboard(access({ scopes }), overview, plugins);
    const html = renderToStaticMarkup(
      <DashboardAdminView view={view} labels={labels} onRevoke={() => {}} onUninstall={() => {}} />,
    );
    expect(html).not.toContain('data-pt-dashboard-revoke=');
    expect(html).toContain('data-pt-dashboard-uninstall="peers.vocab"');
  });

  it('hides the whole table when plugins.read scope is absent', () => {
    const scopes = allScopes.filter((s) => s !== 'admin.plugins.read');
    const view = projectDashboard(access({ scopes }), overview, plugins);
    const html = renderToStaticMarkup(<DashboardAdminView view={view} labels={labels} />);
    expect(html).not.toContain('data-pt-dashboard-table');
  });

  it('wires revoke and uninstall clicks to the emitted intents', () => {
    const view = projectDashboard(access(), overview, plugins);
    const onRevoke = vi.fn();
    const onUninstall = vi.fn();
    // PluginTable is the row owner; invoke it directly so its element tree is
    // fully materialised without a DOM/test-renderer dependency.
    const element = PluginTable({
      plugins: view.plugins,
      labels,
      permissions: view.permissions,
      onRevoke,
      onUninstall,
    });

    const revoke = findByAttr(element, 'data-pt-dashboard-revoke', 'peers.vocab');
    expect(revoke).not.toBeNull();
    (revoke?.props as { onClick: () => void }).onClick();
    expect(onRevoke).toHaveBeenCalledWith('peers.vocab');

    const uninstall = findByAttr(element, 'data-pt-dashboard-uninstall', 'peers.vocab');
    expect(uninstall).not.toBeNull();
    (uninstall?.props as { onClick: () => void }).onClick();
    expect(onUninstall).toHaveBeenCalledWith('peers.vocab');
  });
});
