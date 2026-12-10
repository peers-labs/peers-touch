import client, { controlPlanePost, getAuthEpoch, getAuthToken } from './client';
import type {
  ProviderPluginEnrollmentListRequest,
  ProviderPluginEnrollmentLocator,
  ProviderPluginEnrollmentRevokeRequest,
  ProviderPluginEnrollmentRotateResponse,
  ProviderPluginEnrollmentIssueResponse,
  ProviderPluginEnrollmentTokenInfo,
  ProviderPluginGroup,
  ProviderPluginInstallJob,
} from '@peers-touch/ui-composite/ai-provider-settings';

// Wire enums, enrollment projections and pure reason helpers are the single
// shared contract in packages/ui/composite/src/ai-provider-settings. This
// module owns only the control-plane HTTP transport.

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

  // PPL-D11 enrollment token administration. All four routes stay relative
  // to the /dashboard/api baseURL, matching the rest of this client.
  async enrollmentList(
    request: ProviderPluginEnrollmentListRequest,
  ): Promise<ProviderPluginEnrollmentTokenInfo[]> {
    const data = await controlPlanePost<{ tokens?: ProviderPluginEnrollmentTokenInfo[] }>(
      `${BASE}/enrollment/list`,
      { include_rotated: true, ...request },
    );
    return data.tokens ?? [];
  },

  async enrollmentIssue(
    locator: ProviderPluginEnrollmentLocator,
  ): Promise<ProviderPluginEnrollmentIssueResponse> {
    return controlPlanePost<ProviderPluginEnrollmentIssueResponse>(`${BASE}/enrollment/issue`, locator);
  },

  async enrollmentRotate(
    locator: ProviderPluginEnrollmentLocator,
  ): Promise<ProviderPluginEnrollmentRotateResponse> {
    return controlPlanePost<ProviderPluginEnrollmentRotateResponse>(`${BASE}/enrollment/rotate`, locator);
  },

  async enrollmentRevoke(
    request: ProviderPluginEnrollmentRevokeRequest,
  ): Promise<{ token?: ProviderPluginEnrollmentTokenInfo }> {
    return controlPlanePost<{ token?: ProviderPluginEnrollmentTokenInfo }>(
      `${BASE}/enrollment/revoke`,
      request,
    );
  },

  async upload(file: File, activate: boolean, expectedSha256?: string): Promise<string> {
    // Fence the raw multipart upload against an account switch, matching the
    // epoch guard controlPlanePost applies to JSON calls.
    const epoch = getAuthEpoch();
    const token = getAuthToken();
    if (!token) throw new Error('Dashboard authentication is required');
    const form = new FormData();
    form.append('archive', file);
    form.append('activate', String(activate));
    if (expectedSha256) form.append('expected_sha256', expectedSha256);
    const { data } = await client.post<{ job_id: string }>(`${BASE}/install/upload`, form, {
      headers: { 'Content-Type': 'multipart/form-data', Authorization: `Bearer ${token}` },
      timeout: 300_000,
    });
    if (epoch !== getAuthEpoch()) throw new Error('Dashboard account changed');
    return data.job_id;
  },
};
