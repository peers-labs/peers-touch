/**
 * Privileged admin capability policy (UEA C6 / R4).
 *
 * The Dashboard applet (`peers.dashboard`) and the Station Web Dashboard are
 * high-trust surfaces. Access requires ALL of:
 *   - an official (L0) signed plugin,
 *   - an owner/admin underlying Station role,
 *   - an explicit `admin.*` capability grant in the manifest,
 *   - a gateway token carrying the matching narrow scope.
 *
 * This is the shared Desktop/Mobile projection; the Station gateway
 * (`gateway.Authorizer` with RequiredRole + EPTrustCeiling) remains the
 * enforcement authority.
 */

import { EXTENSION_POINTS } from './types';
import type { TrustTier } from './types';

export const ADMIN_CAPABILITIES = [
  'admin.overview.read',
  'admin.plugins.read',
  'admin.plugins.install',
  'admin.plugins.uninstall',
  'admin.gateway.revoke',
] as const;

export type AdminCapability = (typeof ADMIN_CAPABILITIES)[number];

/** Minimum Station role rank that may use admin surfaces. */
export type AdminRole = 'owner' | 'admin';

const ROLE_RANK: Record<string, number> = { owner: 2, admin: 1, member: 0, anonymous: -1 };

export interface AdminAccessInput {
  role: string;
  trust: TrustTier | string;
  declaredCapabilities: readonly string[];
  scopes: readonly string[];
}

export type AdminAccessDecision =
  | { allowed: true }
  | { allowed: false; reason: 'role' | 'trust' | 'capability' | 'scope' };

function isOfficialTrust(trust: TrustTier | string): boolean {
  return trust === 'L0-official' || trust === 0 || trust === '0';
}

/**
 * Decide whether a caller may exercise a specific admin capability. The
 * capability must be both declared by the manifest and present in the
 * delegated token's narrow scopes.
 */
export function authorizeAdminCapability(
  capability: AdminCapability | string,
  input: AdminAccessInput,
): AdminAccessDecision {
  if ((ROLE_RANK[input.role] ?? -1) < ROLE_RANK.admin) {
    return { allowed: false, reason: 'role' };
  }
  if (!isOfficialTrust(input.trust)) {
    return { allowed: false, reason: 'trust' };
  }
  if (!input.declaredCapabilities.includes(capability)) {
    return { allowed: false, reason: 'capability' };
  }
  if (!input.scopes.includes(capability)) {
    return { allowed: false, reason: 'scope' };
  }
  return { allowed: true };
}

/** The EP id the dashboard binds to for the admin management surface. */
export const DASHBOARD_EP = EXTENSION_POINTS.APPLET_SURFACE;

/** True when a capability belongs to the privileged admin family. */
export function isAdminCapability(capability: string): boolean {
  return (ADMIN_CAPABILITIES as readonly string[]).includes(capability);
}
