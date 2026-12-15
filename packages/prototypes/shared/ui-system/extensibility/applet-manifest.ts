/**
 * B1 applet manifest unification (UEA C3).
 *
 * A B1 applet ships two complementary descriptors:
 *  - `plugin.json` — the canonical `peers.plugin/v1` package identity used by
 *    the install kernel, catalog and conformance;
 *  - `applet.manifest.json` — the bridge/runtime descriptor (entries, load
 *    targets, dotted permissions, services, platform permissions).
 *
 * This module aligns them into one {@link UnifiedAppletBinding}. Identity
 * (id/version) MUST agree; the bridge descriptor supplies runtime detail while
 * the plugin descriptor remains the package authority. The mapping is pure and
 * shared by Desktop and Mobile web surfaces.
 */

import { checkPermission, normalizePermission, type PermissionCheck } from './applet-capabilities';

const PLUGIN_SCHEMA_V1 = 'peers.plugin/v1';

export interface PluginManifestLike {
  schema?: unknown;
  id?: unknown;
  type?: unknown;
  name?: unknown;
  version?: unknown;
  description?: unknown;
  capabilities?: unknown;
  agentBinding?: unknown;
}

export interface AppletManifestLike {
  id?: unknown;
  name?: unknown;
  version?: unknown;
  description?: unknown;
  targets?: unknown;
  entries?: unknown;
  load?: unknown;
  bridge?: unknown;
  permissions?: unknown;
  capabilities?: unknown;
  services?: unknown;
  skills?: unknown;
  platformPermissions?: unknown;
  /** D14 additive declaration: { agentRef, consent } or { ref, requireConsent }. */
  agentBinding?: unknown;
}

/** D14 applet→Agent explicit binding as declared by the package. */
export interface DeclaredAgentBinding {
  /** Capability id or the literal `default`. */
  agentRef: string;
  /** Whether the package requires an explicit user consent grant. */
  requireConsent: boolean;
}

export interface UnifiedAppletBinding {
  id: string;
  name: string;
  version: string;
  description?: string;
  pluginType: 'applet' | 'storefront';
  targets: string[];
  entries: Record<string, string>;
  permissions: string[];
  permissionChecks: PermissionCheck[];
  /** Permissions the shared vocabulary could not classify (review queue). */
  unverifiedPermissions: string[];
  platformPermissions: string[];
  services: unknown[];
  skills: unknown[];
  declaredCapabilities: string[];
  agentBinding?: DeclaredAgentBinding;
  /** True when plugin.json and applet.manifest.json identity disagree. */
  identityAligned: boolean;
}

export class AppletManifestError extends Error {
  constructor(
    message: string,
    readonly code:
      | 'bad-schema'
      | 'missing-identity'
      | 'identity-mismatch'
      | 'bad-agent-binding',
  ) {
    super(message);
    this.name = 'AppletManifestError';
  }
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

function recordOfStrings(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object') return {};
  const result: Record<string, string> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (typeof item === 'string') result[key] = item;
  }
  return result;
}

/** Parse and validate the D14 agentBinding declaration (fail-closed shape). */
export function parseAgentBinding(value: unknown): DeclaredAgentBinding | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'object') {
    throw new AppletManifestError('agentBinding must be an object', 'bad-agent-binding');
  }
  const record = value as Record<string, unknown>;
  const agentRef =
    typeof record.agentRef === 'string'
      ? record.agentRef
      : typeof record.ref === 'string'
        ? record.ref
        : undefined;
  if (!agentRef || !agentRef.trim()) {
    throw new AppletManifestError('agentBinding.agentRef is required', 'bad-agent-binding');
  }
  const requireConsent =
    typeof record.requireConsent === 'boolean'
      ? record.requireConsent
      : typeof record.consent === 'boolean'
        ? record.consent
        : true;
  return { agentRef: agentRef.trim(), requireConsent };
}

/**
 * Align the two descriptors. Throws on schema/identity violations so a
 * mismatched package can never be registered as a B1 binding.
 */
export function unifyAppletManifests(
  plugin: PluginManifestLike,
  applet: AppletManifestLike,
): UnifiedAppletBinding {
  if (plugin.schema !== PLUGIN_SCHEMA_V1) {
    throw new AppletManifestError(
      `unsupported plugin schema: ${String(plugin.schema)}`,
      'bad-schema',
    );
  }
  const pluginId = typeof plugin.id === 'string' ? plugin.id : undefined;
  const pluginVersion = typeof plugin.version === 'string' ? plugin.version : undefined;
  const appletId = typeof applet.id === 'string' ? applet.id : undefined;
  const appletVersion = typeof applet.version === 'string' ? applet.version : undefined;
  if (!pluginId || !pluginVersion || !appletId || !appletVersion) {
    throw new AppletManifestError('both descriptors require id and version', 'missing-identity');
  }
  if (pluginId !== appletId || pluginVersion !== appletVersion) {
    throw new AppletManifestError(
      `identity mismatch: plugin ${pluginId}@${pluginVersion} vs applet ${appletId}@${appletVersion}`,
      'identity-mismatch',
    );
  }
  const pluginType = plugin.type === 'storefront' ? 'storefront' : 'applet';
  if (plugin.type !== 'applet' && plugin.type !== 'storefront') {
    throw new AppletManifestError(
      `B1 mapper requires applet/storefront, got ${String(plugin.type)}`,
      'bad-schema',
    );
  }

  const rawPermissions = stringArray(applet.permissions).map(normalizePermission);
  const permissions = [...new Set(rawPermissions)].sort();
  const permissionChecks = permissions.map(checkPermission);
  const unverifiedPermissions = permissionChecks
    .filter((check) => check.status !== 'known')
    .map((check) => check.method);

  const agentBinding = parseAgentBinding(applet.agentBinding ?? plugin.agentBinding);

  return {
    id: pluginId,
    name:
      typeof plugin.name === 'string' && plugin.name
        ? plugin.name
        : (typeof applet.name === 'string' ? applet.name : pluginId),
    version: pluginVersion,
    description:
      typeof plugin.description === 'string'
        ? plugin.description
        : typeof applet.description === 'string'
          ? applet.description
          : undefined,
    pluginType,
    targets: stringArray(applet.targets),
    entries: recordOfStrings(applet.entries),
    permissions,
    permissionChecks,
    unverifiedPermissions,
    platformPermissions: stringArray(applet.platformPermissions),
    services: Array.isArray(applet.services) ? applet.services : [],
    skills: Array.isArray(applet.skills) ? applet.skills : [],
    declaredCapabilities: stringArray(plugin.capabilities),
    agentBinding,
    identityAligned: true,
  };
}
