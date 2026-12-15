import { describe, expect, it } from 'vitest';

import { overviewCards, projectDashboard, type DashboardAccessContext, type PluginRow } from './dashboard-model';

const allAdminScopes = [
  'admin.overview.read',
  'admin.plugins.read',
  'admin.plugins.install',
  'admin.plugins.uninstall',
  'admin.gateway.revoke',
];

const adminAccess: DashboardAccessContext = {
  role: 'admin',
  trust: 'L0-official',
  declaredCapabilities: allAdminScopes,
  scopes: allAdminScopes,
};

const plugins: PluginRow[] = [
  { id: 'peers.zeta', name: 'Zeta', version: '0.2.0', type: 'applet', state: 'enabled', trust: 'L1-verified', runtimeCount: 2, consentPending: 0 },
  { id: 'peers.alpha', name: 'Alpha', version: '0.1.0', type: 'applet', state: 'installed', trust: 'L0-official', runtimeCount: 3, consentPending: 2 },
];

const overview = { stationId: 'st-1', pluginCount: 2, enabledCount: 1, pendingConsentCount: 2, revokedTokenCount: 4 };

describe('projectDashboard admin gating', () => {
  it('denies management for member/anonymous even with admin capabilities declared', () => {
    for (const role of ['member', 'anonymous'] as const) {
      const view = projectDashboard({ ...adminAccess, role }, overview, plugins);
      expect(view.canManage).toBe(false);
      expect(view.permissions.canRevoke).toBe(false);
      expect(view.permissions.canUninstall).toBe(false);
      expect(view.permissions.canReadOverview).toBe(false);
    }
  });

  it('allows owner/admin when role + L0 trust + declaration + scope all match', () => {
    const view = projectDashboard(adminAccess, overview, plugins);
    expect(view.canManage).toBe(true);
    expect(view.permissions).toMatchObject({
      canReadOverview: true,
      canReadPlugins: true,
      canInstall: true,
      canUninstall: true,
      canRevoke: true,
    });
  });

  it('fails closed when trust is not official L0', () => {
    const view = projectDashboard({ ...adminAccess, trust: 'L2-community' }, overview, plugins);
    expect(view.canManage).toBe(true); // role gate still passes for rendering
    expect(view.permissions.canReadOverview).toBe(false);
    expect(view.permissions.canRevoke).toBe(false);
  });

  it('hides revoke when the delegated token lacks the revoke scope', () => {
    const scopes = allAdminScopes.filter((s) => s !== 'admin.gateway.revoke');
    const view = projectDashboard({ ...adminAccess, scopes }, overview, plugins);
    expect(view.permissions.canRevoke).toBe(false);
    expect(view.permissions.canUninstall).toBe(true);
  });

  it('hides uninstall when the manifest does not declare it', () => {
    const declared = allAdminScopes.filter((s) => s !== 'admin.plugins.uninstall');
    const view = projectDashboard({ ...adminAccess, declaredCapabilities: declared }, overview, plugins);
    expect(view.permissions.canUninstall).toBe(false);
  });

  it('sorts plugins by id and builds the consent queue', () => {
    const view = projectDashboard(adminAccess, overview, plugins);
    expect(view.plugins.map((p) => p.id)).toEqual(['peers.alpha', 'peers.zeta']);
    expect(view.consentQueue.map((p) => p.id)).toEqual(['peers.alpha']);
  });

  it('overviewCards maps snapshot to labelled cards', () => {
    expect(overviewCards(overview).map((c) => c.key)).toEqual(['plugins', 'enabled', 'consent', 'revoked']);
    expect(overviewCards(null)).toEqual([]);
  });
});
