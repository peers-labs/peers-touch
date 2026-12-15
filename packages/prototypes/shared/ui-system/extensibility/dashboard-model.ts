/**
 * peers.dashboard — framework-agnostic view model for the R4 privileged
 * management surface (UEA C6).
 *
 * The lynx-web adapter (`DashboardAdminView`) renders these projections. The
 * model has no React/Lynx dependency so the access and grouping rules stay
 * hermetic and testable. Every management action is gated by the same four-fold
 * rule as the Station gateway (role + L0 trust + manifest capability +
 * delegated scope); the gateway remains the enforcement authority and the UI
 * only hides actions it would reject.
 */

import { authorizeAdminCapability } from './admin-scope';
import type { TrustTier } from './types';

export type DashboardRole = 'owner' | 'admin' | 'member' | 'anonymous';

export interface OverviewSnapshot {
  stationId: string;
  pluginCount: number;
  enabledCount: number;
  pendingConsentCount: number;
  revokedTokenCount: number;
}

export interface PluginRow {
  id: string;
  name: string;
  version: string;
  type: string;
  state: 'installed' | 'enabled' | 'disabled';
  trust: TrustTier | string;
  runtimeCount: number;
  consentPending: number;
}

/** Per-action visibility derived from the delegated token's grants. */
export interface DashboardActionPermissions {
  canReadOverview: boolean;
  canReadPlugins: boolean;
  canInstall: boolean;
  canUninstall: boolean;
  canRevoke: boolean;
}

export interface DashboardViewModel {
  role: DashboardRole;
  /** True for owner/admin regardless of the narrow token scopes. */
  canManage: boolean;
  permissions: DashboardActionPermissions;
  overview: OverviewSnapshot | null;
  plugins: PluginRow[];
  /** Plugins requiring per-binding consent, surfaced on the management page. */
  consentQueue: PluginRow[];
}

export interface DashboardAccessContext {
  role: DashboardRole;
  trust: TrustTier | string;
  declaredCapabilities: readonly string[];
  /** Scopes carried by the short-lived delegated gateway token. */
  scopes: readonly string[];
}

function can(capability: string, access: DashboardAccessContext): boolean {
  return authorizeAdminCapability(capability, access).allowed;
}

/**
 * Project gateway data into the rendered view model. Fails closed: a missing
 * access context or a non-admin role yields no management permissions.
 */
export function projectDashboard(
  access: DashboardAccessContext,
  overview: OverviewSnapshot | null,
  plugins: readonly PluginRow[],
): DashboardViewModel {
  const role: DashboardRole = access.role ?? 'anonymous';
  const canManage = role === 'owner' || role === 'admin';
  const permissions: DashboardActionPermissions = {
    canReadOverview: can('admin.overview.read', access),
    canReadPlugins: can('admin.plugins.read', access),
    canInstall: can('admin.plugins.install', access),
    canUninstall: can('admin.plugins.uninstall', access),
    canRevoke: can('admin.gateway.revoke', access),
  };
  const sorted = [...plugins].sort((a, b) => a.id.localeCompare(b.id));
  return {
    role,
    canManage,
    permissions,
    overview,
    plugins: sorted,
    consentQueue: sorted.filter((plugin) => plugin.consentPending > 0),
  };
}

export interface OverviewCard {
  key: string;
  labelKey: 'plugins' | 'enabled' | 'consent' | 'revoked';
  value: number;
}

export function overviewCards(overview: OverviewSnapshot | null): OverviewCard[] {
  if (!overview) return [];
  return [
    { key: 'plugins', labelKey: 'plugins', value: overview.pluginCount },
    { key: 'enabled', labelKey: 'enabled', value: overview.enabledCount },
    { key: 'consent', labelKey: 'consent', value: overview.pendingConsentCount },
    { key: 'revoked', labelKey: 'revoked', value: overview.revokedTokenCount },
  ];
}
