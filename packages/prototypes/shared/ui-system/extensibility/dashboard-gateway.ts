/**
 * D15 admin gateway client for the peers.dashboard lynx-web adapter (UEA C6).
 *
 * The applet never calls fetch()/a raw URL: every request goes through the
 * sandboxed applet `network.request` bridge to the manifest-declared,
 * station-resolved `plugin-gateway` service. The short-lived delegated token
 * is attached by the host bridge; this module only models the call contract
 * and normalises errors. The Station gateway remains the enforcement authority.
 */

import type { OverviewSnapshot, PluginRow, TrustTier } from './dashboard-model';

/** Canonical admin paths — must stay aligned with peers.dashboard manifest. */
export const DASHBOARD_PATHS = {
  overview: '/api/v1/extensibility/overview',
  plugins: '/api/v1/extensibility/plugins',
  install: '/api/v1/extensibility/plugins/install',
  uninstall: '/api/v1/extensibility/plugins/uninstall',
  revoke: '/api/v1/extensibility/revocations',
} as const;

export const PLUGIN_GATEWAY_SERVICE = 'plugin-gateway';

/** Transport-neutral HTTP call; the host adapter binds this to network.request. */
export interface GatewayHttpCall {
  method: 'GET' | 'POST';
  path: string;
  body?: unknown;
  /** Delegated capability token (never the user's long-lived Station JWT). */
  delegatedToken: string;
}

export interface GatewayHttpResponse<T = unknown> {
  status: number;
  data: T;
}

export type GatewayRequester = (call: GatewayHttpCall) => Promise<GatewayHttpResponse>;

/**
 * The applet bridge surface. The real host implementation performs the
 * station-resolved service lookup and applies the manifest path allowlist.
 */
export interface AppletNetworkBridge {
  request<T = unknown>(input: {
    service: string;
    path: string;
    method: 'GET' | 'POST';
    body?: unknown;
    /** Host attaches the delegated token for the gateway service. */
    delegatedToken?: string;
  }): Promise<{ status: number; data: T }>;
}

/** Adapt the applet network bridge to the transport-neutral requester port. */
export function bridgeRequester(bridge: AppletNetworkBridge): GatewayRequester {
  return (call) =>
    bridge.request({
      service: PLUGIN_GATEWAY_SERVICE,
      path: call.path,
      method: call.method,
      body: call.body,
      delegatedToken: call.delegatedToken,
    });
}

export class DashboardGatewayError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'DashboardGatewayError';
    this.status = status;
    this.code = code;
  }
}

/**
 * Wire projection of one catalog policy as emitted by the Station gateway
 * (`gateway.CatalogPolicy`). Trust is the numeric TrustTier (0=L0 … 3=L3).
 */
export interface CatalogPolicyWire {
  pluginId: string;
  pluginVersion: string;
  installationId: string;
  trust: number | TrustTier | string;
  capabilities: string[];
  install: {
    installationId?: string;
    exists: boolean;
    enabled: boolean;
    consent: boolean;
  };
}

const TRUST_NUMBER_TO_TIER: Record<number, TrustTier> = {
  0: 'L0-official',
  1: 'L1-verified',
  2: 'L2-community',
  3: 'L3-untrusted',
};

/** Map the Station catalog policy wire shape into the dashboard view row. */
export function catalogPolicyToPluginRow(policy: CatalogPolicyWire): PluginRow {
  const rawTrust = policy.trust;
  const trust: TrustTier | string =
    typeof rawTrust === 'number' ? TRUST_NUMBER_TO_TIER[rawTrust] ?? 'L3-untrusted' : rawTrust;
  return {
    id: policy.pluginId,
    name: policy.pluginId,
    version: policy.pluginVersion,
    type: 'applet',
    state: policy.install?.enabled ? 'enabled' : policy.install?.exists ? 'disabled' : 'installed',
    trust,
    runtimeCount: 0,
    consentPending: policy.install?.consent ? 0 : 1,
  };
}

interface OverviewEnvelope {
  allowed?: boolean;
  overview?: OverviewSnapshot;
}
interface PluginsEnvelope {
  allowed?: boolean;
  plugins?: CatalogPolicyWire[];
}

export interface RevokeInput {
  /** One of jti / installationId / pluginVersion granularities (D15). */
  jti?: string;
  installationId?: string;
  pluginId?: string;
  pluginVersion?: string;
}

/**
 * Trusted admin/Host registration payload for POST /plugins/install. Mirrors
 * the Station gateway installPolicyRequest; trust is numeric 0..3 and omitted
 * server-side falls back to L3 (fail-safe).
 */
export interface InstallPolicyInput {
  pluginId: string;
  pluginVersion: string;
  installationId: string;
  trust?: number;
  capabilities?: Record<string, boolean>;
  capabilityRoles?: Record<string, string>;
  rules?: Array<{ method: string; pathTemplate: string }>;
  install?: {
    exists?: boolean;
    enabled?: boolean;
    consent?: boolean;
    installationId?: string;
  };
}

export interface DashboardGateway {
  overview(token: string): Promise<OverviewSnapshot>;
  plugins(token: string): Promise<PluginRow[]>;
  install(token: string, policy: InstallPolicyInput): Promise<void>;
  uninstall(token: string, pluginId: string, installationId?: string): Promise<void>;
  revoke(token: string, input: RevokeInput): Promise<void>;
}

function ensureOk<T>(response: GatewayHttpResponse<T>, action: string): T {
  if (response.status < 200 || response.status >= 300) {
    const data = response.data as { code?: string; reason?: string } | null;
    throw new DashboardGatewayError(
      response.status,
      data?.code ?? 'gateway_error',
      `${action} failed: ${data?.reason ?? response.status}`,
    );
  }
  return response.data;
}

/** Build the dashboard gateway over an injected requester (bridge or test). */
export function createDashboardGateway(requester: GatewayRequester): DashboardGateway {
  return {
    async overview(token) {
      const res = await requester({ method: 'GET', path: DASHBOARD_PATHS.overview, delegatedToken: token });
      const data = ensureOk<OverviewEnvelope | OverviewSnapshot>(res, 'overview');
      // Real server envelopes { allowed, overview }; tolerate a bare snapshot.
      const envelope = data as OverviewEnvelope;
      if (envelope.overview) return envelope.overview;
      return data as OverviewSnapshot;
    },
    async plugins(token) {
      const res = await requester({ method: 'GET', path: DASHBOARD_PATHS.plugins, delegatedToken: token });
      const data = ensureOk<PluginsEnvelope | CatalogPolicyWire[]>(res, 'plugins');
      if (Array.isArray(data)) return data.map(catalogPolicyToPluginRow);
      return (data.plugins ?? []).map(catalogPolicyToPluginRow);
    },
    async install(token, policy) {
      const res = await requester({
        method: 'POST',
        path: DASHBOARD_PATHS.install,
        body: policy,
        delegatedToken: token,
      });
      ensureOk(res, 'install');
    },
    async uninstall(token, pluginId, installationId) {
      const body: { pluginId: string; installationId?: string } = { pluginId };
      if (installationId) body.installationId = installationId;
      const res = await requester({
        method: 'POST',
        path: DASHBOARD_PATHS.uninstall,
        body,
        delegatedToken: token,
      });
      ensureOk(res, 'uninstall');
    },
    async revoke(token, input) {
      const res = await requester({
        method: 'POST',
        path: DASHBOARD_PATHS.revoke,
        body: input,
        delegatedToken: token,
      });
      ensureOk(res, 'revoke');
    },
  };
}
