import { describe, expect, it, vi } from 'vitest';

import { createDashboardController } from './dashboard-controller';
import type { DashboardGateway } from './dashboard-gateway';
import type { DashboardAccessContext } from './dashboard-model';

const access: DashboardAccessContext = {
  role: 'admin',
  trust: 'L0-official',
  declaredCapabilities: ['admin.overview.read', 'admin.plugins.read', 'admin.gateway.revoke', 'admin.plugins.uninstall'],
  scopes: ['admin.overview.read', 'admin.plugins.read', 'admin.gateway.revoke', 'admin.plugins.uninstall'],
};

function gateway(overrides: Partial<DashboardGateway> = {}): DashboardGateway & { revokeCalls: unknown[]; uninstallCalls: unknown[]; installCalls: unknown[] } {
  const revokeCalls: unknown[] = [];
  const uninstallCalls: unknown[] = [];
  const installCalls: unknown[] = [];
  const base: DashboardGateway = {
    overview: vi.fn(async () => ({
      stationId: 's', pluginCount: 1, enabledCount: 1, pendingConsentCount: 0, revokedTokenCount: 0,
    })),
    plugins: vi.fn(async () => [
      {
        id: 'peers.dashboard', name: 'Dashboard', version: '0.1.0', type: 'applet',
        state: 'enabled' as const, trust: 'L0-official', runtimeCount: 1, consentPending: 0,
      },
    ]),
    install: vi.fn(async (token: string, policy: unknown) => { installCalls.push([token, policy]); }),
    uninstall: vi.fn(async (token: string, pluginId: string) => { uninstallCalls.push([token, pluginId]); }),
    revoke: vi.fn(async (token: string, input: unknown) => { revokeCalls.push([token, input]); }),
  };
  return { ...base, ...overrides, revokeCalls, uninstallCalls, installCalls } as DashboardGateway & {
    revokeCalls: unknown[]; uninstallCalls: unknown[]; installCalls: unknown[];
  };
}

describe('createDashboardController', () => {
  it('loads into ready state and notifies subscribers', async () => {
    const gw = gateway();
    const controller = createDashboardController(gw, () => 'tok', access);
    const states: number[] = [];
    const unsubscribe = controller.subscribe((s) => states.push(s.page.status === 'loading' ? 0 : 1));
    await controller.refresh();
    expect(controller.getState().page.status).toBe('ready');
    expect(states).toContain(1);
    unsubscribe();
  });

  it('revokes with pluginId+version resolved from the loaded row then refreshes', async () => {
    const gw = gateway();
    const controller = createDashboardController(gw, () => 'tok', access);
    await controller.refresh();
    await controller.revoke('peers.dashboard');
    expect(gw.revokeCalls[0]).toEqual(['tok', { pluginId: 'peers.dashboard', pluginVersion: '0.1.0' }]);
    expect(controller.getState().busyPluginId).toBeNull();
    expect(controller.getState().actionError).toBeNull();
  });

  it('uninstalls by plugin id', async () => {
    const gw = gateway();
    const controller = createDashboardController(gw, () => 'tok', access);
    await controller.refresh();
    await controller.uninstall('peers.dashboard');
    expect(gw.uninstallCalls[0]).toEqual(['tok', 'peers.dashboard']);
  });

  it('installs a policy with the token then refreshes and clears busy state', async () => {
    const gw = gateway();
    const controller = createDashboardController(gw, () => 'tok', access);
    const policy = {
      pluginId: 'peers.new', pluginVersion: '1.0.0', installationId: 'inst-new',
      install: { exists: true, enabled: true, consent: true },
    };
    await controller.install(policy);
    expect(gw.installCalls[0]).toEqual(['tok', policy]);
    expect(controller.getState().busyPluginId).toBeNull();
    expect(controller.getState().actionError).toBeNull();
  });

  it('captures install failure as actionError without throwing', async () => {
    const gw = gateway({ install: vi.fn(async () => { throw new Error('400 invalid_policy'); }) });
    const controller = createDashboardController(gw, () => 'tok', access);
    await controller.install({ pluginId: 'p', pluginVersion: '1', installationId: 'i' });
    expect(controller.getState().actionError).toContain('invalid_policy');
    expect(controller.getState().busyPluginId).toBeNull();
  });

  it('captures action failure as actionError without throwing or fake success', async () => {
    const gw = gateway({
      revoke: vi.fn(async () => { throw new Error('403 role_forbidden'); }),
    });
    const controller = createDashboardController(gw, () => 'tok', access);
    await controller.refresh();
    await controller.revoke('peers.dashboard');
    expect(controller.getState().actionError).toContain('role_forbidden');
    expect(controller.getState().busyPluginId).toBeNull();
  });

  it('surfaces load failure as an error page state', async () => {
    const gw = gateway({
      overview: vi.fn(async () => { throw new Error('network down'); }),
    });
    const controller = createDashboardController(gw, () => 'tok', access);
    await controller.refresh();
    const page = controller.getState().page;
    expect(page.status).toBe('error');
    if (page.status === 'error') expect(page.message).toContain('network down');
  });
});
