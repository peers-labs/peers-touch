import { describe, expect, it, vi } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  bridgeRequester,
  catalogPolicyToPluginRow,
  createDashboardGateway,
  DashboardGatewayError,
  DASHBOARD_PATHS,
  type GatewayHttpCall,
} from './dashboard-gateway';

function recordingRequester(response: { status: number; data: unknown }) {
  const calls: GatewayHttpCall[] = [];
  const requester = vi.fn(async (call: GatewayHttpCall) => {
    calls.push(call);
    return response;
  });
  return { requester, calls };
}

describe('createDashboardGateway', () => {
  it('loads overview via GET with the delegated token and canonical path', async () => {
    const { requester, calls } = recordingRequester({
      status: 200,
      data: { stationId: 's', pluginCount: 1, enabledCount: 1, pendingConsentCount: 0, revokedTokenCount: 0 },
    });
    const gw = createDashboardGateway(requester);
    const overview = await gw.overview('dtok');
    expect(calls[0]).toMatchObject({ method: 'GET', path: DASHBOARD_PATHS.overview, delegatedToken: 'dtok' });
    expect(overview.pluginCount).toBe(1);
  });

  it('normalises a non-array plugins payload to an empty list', async () => {
    const { requester } = recordingRequester({ status: 200, data: {} });
    const gw = createDashboardGateway(requester);
    await expect(gw.plugins('t')).resolves.toEqual([]);
  });

  it('posts uninstall with the plugin id and revoke with the granular input', async () => {
    const { requester, calls } = recordingRequester({ status: 200, data: { ok: true } });
    const gw = createDashboardGateway(requester);
    await gw.uninstall('t', 'peers.x');
    await gw.revoke('t', { installationId: 'inst-1' });
    expect(calls[0]).toMatchObject({ method: 'POST', path: DASHBOARD_PATHS.uninstall, body: { pluginId: 'peers.x' } });
    expect(calls[1]).toMatchObject({ method: 'POST', path: DASHBOARD_PATHS.revoke, body: { installationId: 'inst-1' } });
  });

  it('posts install policy and installation-scoped uninstall to canonical paths', async () => {
    const { requester, calls } = recordingRequester({ status: 200, data: { allowed: true } });
    const gw = createDashboardGateway(requester);
    const policy = {
      pluginId: 'peers.x', pluginVersion: '1.0.0', installationId: 'inst-x', trust: 1,
      capabilities: { 'notes.read': true },
      rules: [{ method: 'GET', pathTemplate: '/v1/x/{id}' }],
      install: { exists: true, enabled: true, consent: true },
    };
    await gw.install('t', policy);
    await gw.uninstall('t', 'peers.x', 'inst-x');
    expect(calls[0]).toMatchObject({ method: 'POST', path: DASHBOARD_PATHS.install, body: policy });
    expect(calls[1]).toMatchObject({
      method: 'POST', path: DASHBOARD_PATHS.uninstall,
      body: { pluginId: 'peers.x', installationId: 'inst-x' },
    });
  });

  it('throws a typed error on non-2xx without fabricating success', async () => {
    const { requester } = recordingRequester({ status: 403, data: { code: 'token_revoked', reason: 'revoked' } });
    const gw = createDashboardGateway(requester);
    await expect(gw.overview('t')).rejects.toBeInstanceOf(DashboardGatewayError);
    await expect(gw.overview('t')).rejects.toMatchObject({ status: 403, code: 'token_revoked' });
  });
});

describe('bridgeRequester', () => {
  it('binds the call to the station-resolved plugin-gateway service', async () => {
    const bridge = { request: vi.fn(async () => ({ status: 200, data: { ok: true } })) };
    const requester = bridgeRequester(bridge);
    await requester({ method: 'POST', path: DASHBOARD_PATHS.revoke, body: { jti: 'j' }, delegatedToken: 'tok' });
    expect(bridge.request).toHaveBeenCalledWith({
      service: 'plugin-gateway',
      path: DASHBOARD_PATHS.revoke,
      method: 'POST',
      body: { jti: 'j' },
      delegatedToken: 'tok',
    });
  });
});

describe('Station envelope contract', () => {
  it('unwraps the Go overview envelope { allowed, overview }', async () => {
    const { requester } = recordingRequester({
      status: 200,
      data: { allowed: true, overview: { stationId: 's', pluginCount: 3, enabledCount: 2, pendingConsentCount: 1, revokedTokenCount: 4 } },
    });
    const gw = createDashboardGateway(requester);
    const overview = await gw.overview('t');
    expect(overview.pluginCount).toBe(3);
    expect(overview.revokedTokenCount).toBe(4);
  });

  it('maps numeric TrustTier catalog policies to view rows', () => {
    const row = catalogPolicyToPluginRow({
      pluginId: 'peers.dashboard',
      pluginVersion: '0.1.0',
      installationId: 'inst-d',
      trust: 0,
      capabilities: ['admin.overview.read'],
      install: { exists: true, enabled: true, consent: false },
    });
    expect(row).toMatchObject({
      id: 'peers.dashboard',
      version: '0.1.0',
      state: 'enabled',
      trust: 'L0-official',
      consentPending: 1,
    });
  });

  it('maps disabled/non-consented policies and tolerates string trust', async () => {
    const { requester } = recordingRequester({
      status: 200,
      data: {
        allowed: true,
        plugins: [
          {
            pluginId: 'p.community', pluginVersion: '0.2.0', installationId: 'i',
            trust: 'L3-untrusted', capabilities: [],
            install: { exists: true, enabled: false, consent: true },
          },
        ],
      },
    });
    const rows = await createDashboardGateway(requester).plugins('t');
    expect(rows[0].state).toBe('disabled');
    expect(rows[0].trust).toBe('L3-untrusted');
    expect(rows[0].consentPending).toBe(0);
  });

  it('returns [] when the envelope has no plugins array', async () => {
    const { requester } = recordingRequester({ status: 200, data: { allowed: true } });
    await expect(createDashboardGateway(requester).plugins('t')).resolves.toEqual([]);
  });

  it('keeps admin paths aligned with the Go hertzadapter routes', () => {
    const repoRoot = resolve(process.cwd(), '../../../../');
    const adminGo = resolve(
      repoRoot,
      'apps/station/app/subserver/extensibility/gateway/hertzadapter/admin.go',
    );
    if (!existsSync(adminGo)) return; // external checkout layout guard
    const source = readFileSync(adminGo, 'utf8');
    expect(source).toContain(`"${DASHBOARD_PATHS.overview}"`);
    expect(source).toContain(`"${DASHBOARD_PATHS.plugins}"`);
    expect(source).toContain(`"${DASHBOARD_PATHS.install}"`);
    expect(source).toContain(`"${DASHBOARD_PATHS.uninstall}"`);
    expect(source).toContain(`"${DASHBOARD_PATHS.revoke}"`);
  });
});
