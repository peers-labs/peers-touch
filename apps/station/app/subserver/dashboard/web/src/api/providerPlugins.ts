import client, { controlPlanePost } from './client';

// The dashboard control plane marshals Agent protos with protojson
// UseProtoNames, so enum fields arrive as their fully-qualified proto names
// (e.g. "PROVIDER_PLUGIN_STATUS_ACTIVE"), matching every other dashboard API.
// These const maps double as the wire contract and the i18n key suffixes.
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
} as const;
export type ProviderPluginErrorCategory =
  (typeof ProviderPluginErrorCategory)[keyof typeof ProviderPluginErrorCategory];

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

// Relative to the axios instance baseURL (/dashboard/api); controlPlanePost
// and client.post both resolve through it, so a full /dashboard/api prefix
// here would be doubled into /dashboard/api/dashboard/api/....
const BASE = '/ai/provider-plugin';

export const providerPluginsApi = {
  async list(): Promise<ProviderPluginGroup[]> {
    const data = await controlPlanePost<{ plugins: ProviderPluginGroup[] }>(`${BASE}/list`, {});
    return data.plugins ?? [];
  },

  async job(jobId: string): Promise<ProviderPluginInstallJob> {
    const data = await controlPlanePost<{ job: ProviderPluginInstallJob }>(`${BASE}/install/status`, {
      job_id: jobId,
    });
    return data.job;
  },

  activate(pluginId: string, version: string) {
    return controlPlanePost(`${BASE}/activate`, { plugin_id: pluginId, version });
  },

  deactivate(pluginId: string) {
    return controlPlanePost(`${BASE}/deactivate`, { plugin_id: pluginId });
  },

  restart(pluginId: string, version?: string) {
    return controlPlanePost(`${BASE}/restart`, { plugin_id: pluginId, ...(version ? { version } : {}) });
  },

  uninstall(pluginId: string, version?: string, allVersions = false) {
    return controlPlanePost(`${BASE}/uninstall`, {
      plugin_id: pluginId,
      ...(version ? { version } : {}),
      all_versions: allVersions,
    });
  },

  async upload(file: File, activate: boolean, expectedSha256?: string): Promise<string> {
    const form = new FormData();
    form.append('archive', file);
    form.append('activate', String(activate));
    if (expectedSha256) form.append('expected_sha256', expectedSha256);
    const { data } = await client.post<{ job_id: string }>(`${BASE}/install/upload`, form, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 300_000,
    });
    return data.job_id;
  },
};
