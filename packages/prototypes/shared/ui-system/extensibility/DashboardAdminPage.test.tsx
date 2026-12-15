import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import { DashboardAdminPage, loadDashboardPage } from './DashboardAdminPage';
import type { DashboardGateway } from './dashboard-gateway';
import type { DashboardLabels } from './DashboardAdminView';
import type { DashboardAccessContext } from './dashboard-model';

const labels: DashboardLabels = {
  title: 'Dashboard', subtitle: 'sub', deniedTitle: 'Denied', deniedBody: 'no',
  cardPlugins: 'Plugins', cardEnabled: 'Enabled', cardConsent: 'Consent', cardRevoked: 'Revoked',
  overviewHeading: 'Overview', pluginsHeading: 'Plugins', consentHeading: 'Consent',
  emptyPlugins: 'Empty', columnPlugin: 'P', columnVersion: 'V', columnType: 'T',
  columnState: 'S', columnTrust: 'Trust', columnRuntimes: 'R',
  actionRevoke: 'Revoke', actionUninstall: 'Uninstall',
  stateInstalled: 'Installed', stateEnabled: 'Enabled', stateDisabled: 'Disabled',
};

const access: DashboardAccessContext = {
  role: 'admin', trust: 'L0-official',
  declaredCapabilities: ['admin.overview.read', 'admin.plugins.read', 'admin.gateway.revoke'],
  scopes: ['admin.overview.read', 'admin.plugins.read', 'admin.gateway.revoke'],
};

function gateway(partial: Partial<DashboardGateway> = {}): DashboardGateway {
  return {
    overview: vi.fn(async () => ({
      stationId: 's', pluginCount: 1, enabledCount: 1, pendingConsentCount: 0, revokedTokenCount: 0,
    })),
    plugins: vi.fn(async () => [
      {
        id: 'peers.dashboard', name: 'Dashboard', version: '0.1.0', type: 'applet',
        state: 'enabled', trust: 'L0-official', runtimeCount: 1, consentPending: 0,
      },
    ]),
    uninstall: vi.fn(async () => {}),
    revoke: vi.fn(async () => {}),
    ...partial,
  };
}

describe('loadDashboardPage', () => {
  it('loads and projects overview + plugins into ready state', async () => {
    const state = await loadDashboardPage(gateway(), 'tok', access);
    expect(state.status).toBe('ready');
    if (state.status !== 'ready') throw new Error('expected ready');
    expect(state.view.canManage).toBe(true);
    expect(state.view.plugins.map((p) => p.id)).toEqual(['peers.dashboard']);
  });

  it('returns an explicit error state without partial data when a call fails', async () => {
    const gw = gateway({ overview: vi.fn(async () => { throw new Error('401 unauthorized'); }) });
    const state = await loadDashboardPage(gw, 'bad', access);
    expect(state.status).toBe('error');
    if (state.status !== 'error') throw new Error('expected error');
    expect(state.message).toContain('401');
  });

  it('projects a member into the denied view model', async () => {
    const memberAccess = { ...access, role: 'member' as const, scopes: [] };
    const state = await loadDashboardPage(gateway(), 't', memberAccess);
    if (state.status !== 'ready') throw new Error('expected ready');
    expect(state.view.canManage).toBe(false);
  });
});

describe('DashboardAdminPage', () => {
  it('renders loading and error states', () => {
    const loading = renderToStaticMarkup(
      <DashboardAdminPage state={{ status: 'loading' }} labels={labels} errorLabel="Failed" />,
    );
    expect(loading).toContain('data-pt-dashboard-loading');

    const retry = vi.fn();
    const error = renderToStaticMarkup(
      <DashboardAdminPage
        state={{ status: 'error', message: 'boom' }}
        labels={labels}
        errorLabel="Failed to load"
        retryLabel="Retry"
        onRetry={retry}
      />,
    );
    expect(error).toContain('data-pt-dashboard-error');
    expect(error).toContain('Failed to load');
    expect(error).toContain('boom');
    expect(error).toContain('data-pt-dashboard-retry');
  });

  it('renders the ready admin view with actions', () => {
    const state = { status: 'ready' as const, view: {
      role: 'admin' as const, canManage: true,
      permissions: { canReadOverview: true, canReadPlugins: true, canInstall: false, canUninstall: true, canRevoke: true },
      overview: null, plugins: [], consentQueue: [],
    } };
    const html = renderToStaticMarkup(
      <DashboardAdminPage state={state} labels={labels} errorLabel="Failed" />,
    );
    expect(html).toContain('data-pt-dashboard');
    expect(html).toContain('Empty');
  });
});
