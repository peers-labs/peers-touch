import type { ComponentType } from 'react';

// Dashboard protojson uses UseProtoNames. These values are wire identities,
// also used as locale key suffixes; hosts must not translate them into numbers.
export const ProviderPluginKind = {
  Unspecified: 'PROVIDER_PLUGIN_KIND_UNSPECIFIED',
  Model: 'PROVIDER_PLUGIN_KIND_MODEL',
  Runtime: 'PROVIDER_PLUGIN_KIND_RUNTIME',
} as const;
export type ProviderPluginKind = (typeof ProviderPluginKind)[keyof typeof ProviderPluginKind];
export const ProviderPluginStatus = {
  Unspecified: 'PROVIDER_PLUGIN_STATUS_UNSPECIFIED',
  Staged: 'PROVIDER_PLUGIN_STATUS_STAGED',
  Probing: 'PROVIDER_PLUGIN_STATUS_PROBING',
  Active: 'PROVIDER_PLUGIN_STATUS_ACTIVE',
  Degraded: 'PROVIDER_PLUGIN_STATUS_DEGRADED',
  Disabled: 'PROVIDER_PLUGIN_STATUS_DISABLED',
  Failed: 'PROVIDER_PLUGIN_STATUS_FAILED',
} as const;
export type ProviderPluginStatus = (typeof ProviderPluginStatus)[keyof typeof ProviderPluginStatus];
export const ProviderPluginErrorCategory = {
  None: 'PROVIDER_PLUGIN_ERROR_NONE',
  ManifestInvalid: 'PROVIDER_PLUGIN_ERROR_MANIFEST_INVALID',
  ArchiveUnsafe: 'PROVIDER_PLUGIN_ERROR_ARCHIVE_UNSAFE',
  PackageMissing: 'PROVIDER_PLUGIN_ERROR_PACKAGE_MISSING',
  SpawnFailed: 'PROVIDER_PLUGIN_ERROR_SPAWN_FAILED',
  HandshakeFailed: 'PROVIDER_PLUGIN_ERROR_HANDSHAKE_FAILED',
  IdentityMismatch: 'PROVIDER_PLUGIN_ERROR_IDENTITY_MISMATCH',
  CapabilityRejected: 'PROVIDER_PLUGIN_ERROR_CAPABILITY_REJECTED',
  ProtocolUnsupported: 'PROVIDER_PLUGIN_ERROR_PROTOCOL_UNSUPPORTED',
  CrashBudgetExhausted: 'PROVIDER_PLUGIN_ERROR_CRASH_BUDGET_EXHAUSTED',
  RegistrationFailed: 'PROVIDER_PLUGIN_ERROR_REGISTRATION_FAILED',
  Interrupted: 'PROVIDER_PLUGIN_ERROR_INTERRUPTED',
  // PPL-D11 startup enrollment rejection; the bounded kind travels in
  // ProviderPluginVersionInfo.last_error_reason (enrollment_<kind>).
  Enrollment: 'PROVIDER_PLUGIN_ERROR_ENROLLMENT',
} as const;
export type ProviderPluginErrorCategory =
  (typeof ProviderPluginErrorCategory)[keyof typeof ProviderPluginErrorCategory];

// PPL-D11 derived enrollment projection. Wire values are protojson
// UseProtoNames fully-qualified enum names, like every other enum here.
export const ProviderPluginEnrollmentState = {
  Unspecified: 'PROVIDER_PLUGIN_ENROLLMENT_STATE_UNSPECIFIED',
  Legacy: 'PROVIDER_PLUGIN_ENROLLMENT_LEGACY',
  Pending: 'PROVIDER_PLUGIN_ENROLLMENT_PENDING',
  Enrolled: 'PROVIDER_PLUGIN_ENROLLMENT_ENROLLED',
  Revoked: 'PROVIDER_PLUGIN_ENROLLMENT_REVOKED',
} as const;
export type ProviderPluginEnrollmentState =
  (typeof ProviderPluginEnrollmentState)[keyof typeof ProviderPluginEnrollmentState];

export interface ProviderPluginVersionInfo {
  plugin_id: string;
  version: string;
  kind: ProviderPluginKind;
  status: ProviderPluginStatus;
  capabilities: string[];
  protocols: string[];
  name: string;
  sha256: string;
  installed_at_unix: number | string;
  activated_at_unix: number | string;
  restart_count: number;
  last_error: ProviderPluginErrorCategory;
  // PPL-D11 enrollment projection (proto fields 13-16). Optional so older
  // control planes and wire fixtures without the append still type-check.
  enrollment_required?: boolean;
  enrolled_at_unix?: number | string;
  enrollment_state?: ProviderPluginEnrollmentState;
  // Bounded category string, e.g. "enrollment_revoked"; never free text.
  last_error_reason?: string;
}
export interface ProviderPluginGroup {
  plugin_id: string;
  active_version: string;
  versions: ProviderPluginVersionInfo[];
}
export interface ProviderPluginInstallJob {
  job_id: string;
  phase: string;
  progress_percent: number;
  plugin_id: string;
  version: string;
  error: ProviderPluginErrorCategory;
  error_message: string;
}
export type ProviderPluginAction = 'activate' | 'restart' | 'uninstall';
export interface ProviderPluginManagerState {
  groups: ProviderPluginGroup[];
  loading: boolean;
  error: string | null;
  job: ProviderPluginInstallJob | null;
  uploading: boolean;
  busyId: string | null;
}
export interface ProviderPluginManagerActions {
  refresh(): void;
  upload(file: File): void;
  act(action: ProviderPluginAction, group: ProviderPluginGroup, version: ProviderPluginVersionInfo): Promise<unknown>;
  deactivate(group: ProviderPluginGroup): void;
  dismissJob(): void;
}

// PPL-D11 enrollment token metadata. The `status` field is the persisted
// lowercase domain string (active|rotated|revoked), not a proto enum.
export type ProviderPluginEnrollmentTokenStatus = 'active' | 'rotated' | 'revoked';

export interface ProviderPluginEnrollmentTokenInfo {
  token_id: string;
  token_prefix: string;
  status: ProviderPluginEnrollmentTokenStatus | string;
  plugin_id: string;
  version: string;
  installation_id: string;
  created_at_unix: number | string;
  last_used_at_unix: number | string;
  grace_until_unix: number | string;
  revoked_at_unix: number | string;
  key_version: string;
}

// Issue/Rotate/List locate a generation by the unambiguous installation_id
// or by the plugin_id + version pair.
export interface ProviderPluginEnrollmentLocator {
  installation_id?: string;
  plugin_id?: string;
  version?: string;
}

export interface ProviderPluginEnrollmentIssueResponse {
  token: ProviderPluginEnrollmentTokenInfo;
  // Returned exactly once by Issue/Rotate; never persisted or logged.
  plaintext_token: string;
}

export interface ProviderPluginEnrollmentRotateResponse {
  token: ProviderPluginEnrollmentTokenInfo;
  previous?: ProviderPluginEnrollmentTokenInfo;
  plaintext_token: string;
}

export interface ProviderPluginEnrollmentListRequest extends ProviderPluginEnrollmentLocator {
  include_rotated?: boolean;
}

export interface ProviderPluginEnrollmentRevokeRequest {
  token_id?: string;
  installation_id?: string;
  reason?: string;
}

// Bounded enrollment error kinds from design §5.5, both bare ("revoked") and
// persisted category ("enrollment_revoked") forms are accepted.
export type ProviderPluginEnrollmentReasonKind =
  | 'invalid'
  | 'revoked'
  | 'timeout'
  | 'unsupported'
  | 'unavailable';

const ENROLLMENT_REASON_KINDS: readonly ProviderPluginEnrollmentReasonKind[] = [
  'invalid',
  'revoked',
  'timeout',
  'unsupported',
  'unavailable',
];

export function enrollmentReasonKind(reason?: string | null): ProviderPluginEnrollmentReasonKind | null {
  if (!reason) return null;
  const normalized = reason.trim().replace(/^enrollment_/, '');
  return (ENROLLMENT_REASON_KINDS as readonly string[]).includes(normalized)
    ? (normalized as ProviderPluginEnrollmentReasonKind)
    : null;
}

// Maps a persisted last_error_reason category to its locale key under
// providerPlugin.enrollment.reason.*. Unknown/empty reasons fall back to the
// generic actionable enrollment error copy.
export function enrollmentReasonKey(reason?: string | null): string {
  const kind = enrollmentReasonKind(reason);
  return `providerPlugin.enrollment.reason.${kind ?? 'unknown'}`;
}

// True for the FAILED_PRECONDITION/409 Issue response that means an active
// token already exists and the administrator should Rotate instead.
export function isEnrollmentConflict(error: unknown): boolean {
  const status = (error as { response?: { status?: number } } | null)?.response?.status;
  return status === 409;
}

// The host-owned token workspace seam. The shared surface owns the row tags,
// legacy count, reason copy, toggle and expansion placement; the host owns
// enrollment request lifetime and may render its own token administration
// panel (for example a legacy workspace) behind this contract.
export interface ProviderPluginEnrollmentAccessoryProps {
  pluginId: string;
  version: string;
  // Explicit unambiguous generation locator when the caller knows it.
  installationId?: string;
}
export type ProviderPluginEnrollmentAccessory =
  ComponentType<ProviderPluginEnrollmentAccessoryProps>;
