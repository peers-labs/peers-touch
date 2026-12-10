import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AxiosAdapter, AxiosResponse, InternalAxiosRequestConfig } from 'axios';
import client, { setAuthToken } from './client';
import { providerPluginsApi } from './providerPlugins';

// Regression guard for the path-prefix defect found by the Profile two
// real-browser Journey: providerPlugins.ts used to pass the full
// "/dashboard/api/ai/provider-plugin" path into a client whose baseURL is
// already "/dashboard/api", producing the doubled
// "/dashboard/api/dashboard/api/ai/provider-plugin/list" (HTTP 404, panel
// stuck on its empty/error state). Every call must stay relative to baseURL.
describe('providerPluginsApi request paths', () => {
  let requests: InternalAxiosRequestConfig[];

  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
      setItem: (key: string, value: string) => void store.set(key, value),
      removeItem: (key: string) => void store.delete(key),
    });
    setAuthToken('test-token');
    requests = [];
    client.defaults.adapter = (async (config: InternalAxiosRequestConfig) => {
      requests.push(config);
      const url = `${config.baseURL ?? ''}${config.url ?? ''}`;
      let data: unknown = {};
      if (url.endsWith('/provider-plugin/list')) {
        data = { plugins: [{ plugin_id: 'llmbox', active_version: '0.1.0', versions: [] }] };
      } else if (url.endsWith('/provider-plugin/install/status')) {
        data = { job: { job_id: 'job-1', phase: 'done', progress_percent: 100, plugin_id: 'llmbox', version: '0.1.0', error: 0, error_message: '' } };
      } else if (url.endsWith('/provider-plugin/install/upload')) {
        data = { job_id: 'job-upload-1' };
      }
      const response: AxiosResponse = { data, status: 200, statusText: 'OK', headers: {}, config };
      return response;
    }) as AxiosAdapter;
  });

  afterEach(() => {
    // Clear the in-memory token while the localStorage stub is still installed.
    setAuthToken(null);
    vi.unstubAllGlobals();
  });

  it('uses exactly one /dashboard/api prefix for every control endpoint', async () => {
    await providerPluginsApi.list();
    await providerPluginsApi.job('job-1');
    await providerPluginsApi.activate('llmbox', '0.1.0');
    await providerPluginsApi.deactivate('llmbox');
    await providerPluginsApi.restart('llmbox', '0.1.0');
    await providerPluginsApi.uninstall('llmbox', '0.1.0', false);

    const expected = [
      '/dashboard/api/ai/provider-plugin/list',
      '/dashboard/api/ai/provider-plugin/install/status',
      '/dashboard/api/ai/provider-plugin/activate',
      '/dashboard/api/ai/provider-plugin/deactivate',
      '/dashboard/api/ai/provider-plugin/restart',
      '/dashboard/api/ai/provider-plugin/uninstall',
    ];
    const actual = requests.map((config) => `${config.baseURL ?? ''}${config.url ?? ''}`);
    expect(actual).toEqual(expected);
    for (const url of actual) {
      expect(url).not.toContain('/dashboard/api/dashboard/api');
    }
  });

  it('uploads the archive as multipart to the single-prefix upload path', async () => {
    const file = new File(['zip-bytes'], 'peers-provider-llmbox-0.1.0.zip', { type: 'application/zip' });
    const jobId = await providerPluginsApi.upload(file, true, 'sha256-value');

    expect(jobId).toBe('job-upload-1');
    expect(requests).toHaveLength(1);
    const config = requests[0];
    expect(`${config.baseURL ?? ''}${config.url ?? ''}`).toBe('/dashboard/api/ai/provider-plugin/install/upload');
    const form = config.data as FormData;
    expect(form).toBeInstanceOf(FormData);
    expect(form.get('activate')).toBe('true');
    expect(form.get('expected_sha256')).toBe('sha256-value');
    const archive = form.get('archive');
    expect(archive).toBeInstanceOf(File);
    expect((archive as File).name).toBe('peers-provider-llmbox-0.1.0.zip');
  });
});
