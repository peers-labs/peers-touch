// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { UIProvider } from '@peers-touch/ui';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { AxiosError, type AxiosAdapter, type InternalAxiosRequestConfig } from 'axios';
import client, { getAuthToken, setAuthToken } from '../api/client';
import ProviderPluginManager from './ProviderPluginManager';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(accept => { resolve = accept; });
  return { promise, resolve };
}
function installed(name = 'original') {
  return { plugins: [{ plugin_id: name, active_version: '1', versions: [{
    plugin_id: name, version: '1', kind: 'PROVIDER_PLUGIN_KIND_MODEL', status: 'PROVIDER_PLUGIN_STATUS_ACTIVE',
    capabilities: ['generate'], protocols: ['1'], name, sha256: 'fixture', installed_at_unix: '0',
    activated_at_unix: '0', restart_count: 0, last_error: 'PROVIDER_PLUGIN_ERROR_NONE',
  }] }] };
}
function status(id: string, phase = 'validating', percent = 37) {
  return { job: { job_id: id, phase, progress_percent: percent, plugin_id: id, version: '1',
    error: phase === 'failed' ? 'PROVIDER_PLUGIN_ERROR_MANIFEST_INVALID' : 'PROVIDER_PLUGIN_ERROR_NONE',
    error_message: phase === 'failed' ? `failure-${id}` : '',
  } };
}
describe('Provider plugin rendered request lifetime', () => {
  let container: HTMLDivElement, root: Root;
  let previousAdapter: typeof client.defaults.adapter;
  let uploads: string[];
  let polls: { id: string; response: ReturnType<typeof deferred<unknown>> }[];
  let lists: ReturnType<typeof deferred<unknown>>[];
  let delayLists: boolean;
  let delayUpload: ReturnType<typeof deferred<unknown>> | null;
  let unmounted: boolean;
  let storage: Map<string, string>;
  let requests: { url: string; authorization: unknown }[];
  let rejectNextList: boolean;
  let rejectUninstall: boolean;
  beforeEach(() => {
    vi.useFakeTimers();
    storage = new Map();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    });
    vi.stubGlobal('matchMedia', (media: string) => ({ media, matches: false, addEventListener() {}, removeEventListener() {} }));
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    setAuthToken('operator-fixture');
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    previousAdapter = client.defaults.adapter;
    uploads = ['job-A', 'job-B']; polls = []; lists = []; delayLists = false; delayUpload = null; unmounted = false;
    requests = []; rejectNextList = false; rejectUninstall = false;
    client.defaults.adapter = (async (config: InternalAxiosRequestConfig) => {
      requests.push({ url: config.url ?? '', authorization: config.headers.Authorization });
      let data: unknown = {};
      if (config.url?.endsWith('/list')) {
        if (rejectNextList) {
          rejectNextList = false;
          throw new AxiosError('Unauthorized', 'ERR_BAD_REQUEST', config, undefined,
            { data: {}, status: 401, statusText: 'Unauthorized', headers: {}, config });
        }
        if (delayLists) { const response = deferred<unknown>(); lists.push(response); data = await response.promise; }
        else data = installed();
      } else if (config.url?.endsWith('/install/upload')) {
        data = delayUpload ? await delayUpload.promise : { job_id: uploads.shift() };
      } else if (config.url?.endsWith('/install/status')) {
        const id = JSON.parse(config.data).job_id as string;
        const response = deferred<unknown>(); polls.push({ id, response }); data = await response.promise;
      } else if (config.url?.endsWith('/uninstall') && rejectUninstall) {
        throw new AxiosError('Uninstall refused', 'ERR_BAD_RESPONSE', config);
      }
      return { data, status: 200, statusText: 'OK', headers: {}, config };
    }) as AxiosAdapter;
  });
  afterEach(async () => {
    if (!unmounted) await act(async () => root.unmount());
    container.remove();
    client.defaults.adapter = previousAdapter;
    setAuthToken(null);
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const render = async () => {
    await act(async () => root.render(<UIProvider theme="light"><ProviderPluginManager /></UIProvider>));
  };
  const tick = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
  const choose = async () => {
    const input = container.querySelector('input[type=file]') as HTMLInputElement;
    expect(input).not.toBeNull();
    Object.defineProperty(input, 'files', { configurable: true, value: [new File(['archive'], 'provider.zip')] });
    await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })));
  };
  const click = async (selector: string) => {
    const button = container.querySelector(selector) as HTMLButtonElement;
    expect(button).not.toBeNull();
    await act(async () => button.click());
  };
  it('serializes slow polls and refuses old job A after the rendered job B advances', async () => {
    await render();
    await choose();
    await tick(1000);
    expect(polls.map(poll => poll.id)).toEqual(['job-A']);
    await tick(4000);
    expect(polls).toHaveLength(1); // no overlapping requests while A is unresolved
    await choose();
    await tick(1000);
    expect(polls.map(poll => poll.id)).toEqual(['job-A', 'job-B']);
    await act(async () => polls[1].response.resolve(status('job-B')));
    expect(container.querySelector('[data-job-id]')?.getAttribute('data-job-id')).toBe('job-B');
    expect(container.querySelector('progress')?.getAttribute('value')).toBe('37');
    await act(async () => polls[0].response.resolve(status('job-A', 'failed')));
    expect(container.textContent).not.toContain('failure-job-A');
    expect(container.querySelector('[data-job-id]')?.getAttribute('data-job-id')).toBe('job-B');
    expect(container.querySelector('progress')?.getAttribute('value')).toBe('37');
    await tick(1000);
    expect(polls.map(poll => poll.id)).toEqual(['job-A', 'job-B', 'job-B']);
    await act(async () => polls[2].response.resolve(status('job-B', 'done', 100)));
    expect(container.textContent).toContain('Plugin installed');
    expect(container.querySelector('progress')).toBeNull();
    await tick(10000);
    expect(polls).toHaveLength(3);
  });
  it('stops progress and further polls at a failed terminal result', async () => {
    await render(); await choose(); await tick(1000);
    await act(async () => polls[0].response.resolve(status('job-A', 'failed')));
    expect(container.textContent).toContain('failure-job-A');
    expect(container.querySelector('progress')).toBeNull();
    expect(container.querySelector('.ptc-provider-plugins-job')).toBeNull();
    await tick(5000);
    expect(polls).toHaveLength(1);
    await click('[data-action-id="alert.dismiss"]');
    expect(container.textContent).not.toContain('failure-job-A');
  });
  it('fences the original job and raw multipart completion after an account change', async () => {
    await render(); await choose(); await tick(1000);
    delayUpload = deferred<unknown>();
    await choose();
    await act(async () => setAuthToken('successor-operator-fixture'));
    await act(async () => {
      polls[0].response.resolve(status('job-A', 'failed'));
      delayUpload!.resolve({ job_id: 'foreign-old-upload' });
    });
    await tick(5000);
    expect(container.textContent).not.toContain('failure-job-A');
    expect(container.querySelector('progress')).toBeNull();
    expect(container.querySelector('[data-job-id]')).toBeNull();
    expect(polls).toHaveLength(1);
  });
  it('clears persisted authentication before rendered logout listeners read it', async () => {
    await render(); await choose(); await tick(1000);
    expect(storage.get('dashboard_token')).toBe('operator-fixture');
    delayLists = true;
    await click('[data-action-id="ai.plugins.refresh"]');
    const dispatched = requests.length;
    await act(async () => setAuthToken(null));
    expect(getAuthToken()).toBeNull();
    expect(storage.has('dashboard_token')).toBe(false);
    expect(container.querySelector('.ptc-provider-plugins-group')).toBeNull();
    expect(container.querySelector('progress')).toBeNull();
    await act(async () => {
      lists[0].resolve(installed('outgoing-account'));
      polls[0].response.resolve(status('job-A', 'failed'));
    });
    await tick(5000);
    expect(requests).toHaveLength(dispatched);
    expect(container.textContent).not.toContain('outgoing-account');
    expect(container.textContent).not.toContain('failure-job-A');
    expect(container.querySelector('[data-job-id]')).toBeNull();
    expect(getAuthToken()).toBeNull();
  });
  it('does not redispatch an outgoing credential when a current request returns 401', async () => {
    await render(); await choose(); await tick(1000);
    const dispatched = requests.length;
    rejectNextList = true;
    await click('[data-action-id="ai.plugins.refresh"]');
    expect(window.location.hash).toBe('#/login');
    expect(getAuthToken()).toBeNull();
    expect(storage.has('dashboard_token')).toBe(false);
    await act(async () => polls[0].response.resolve(status('job-A', 'failed')));
    await tick(5000);
    expect(requests.slice(dispatched)).toEqual([
      { url: '/ai/provider-plugin/list', authorization: 'Bearer operator-fixture' },
    ]);
    expect(container.querySelector('.ptc-provider-plugins-group')).toBeNull();
    expect(container.querySelector('progress')).toBeNull();
    expect(container.textContent).not.toContain('failure-job-A');
  });
  it('keeps the original uninstall confirmation and version after a rejected action', async () => {
    await render();
    rejectUninstall = true;
    await click('[data-action-id="ai.plugins.uninstall.original@1"]');
    const dialog = () => document.querySelector('[role="dialog"]') as HTMLElement;
    expect(dialog()).not.toBeNull();
    await act(async () => (dialog().querySelector('[data-action-id="ai.plugins.uninstall.confirm.original@1"]') as HTMLButtonElement).click());
    expect(dialog()).not.toBeNull();
    expect(dialog().querySelector('[role="alert"]')?.textContent).toBe('Uninstall refused');
    expect(container.querySelector('.ptc-provider-plugins-group')).not.toBeNull();
    expect(requests.filter(request => request.url.endsWith('/uninstall'))).toHaveLength(1);
    await act(async () => (dialog().querySelector('[data-action-id="ai.plugins.uninstall.confirm.original@1.cancel"]') as HTMLButtonElement).click());
    expect(dialog()).toBeNull();
    expect(container.querySelector('.ptc-provider-plugins-group')).not.toBeNull();
  });
  it('keeps the post-mutation list when an older refresh finishes later', async () => {
    await render();
    delayLists = true;
    await click('[data-action-id="ai.plugins.refresh"]');
    expect(lists).toHaveLength(1);
    await click('[data-action-id="ai.plugins.restart.original@1"]');
    expect(lists).toHaveLength(2);
    await act(async () => lists[1].resolve(installed('successor')));
    expect(container.textContent).toContain('successor');
    await act(async () => lists[0].resolve(installed('obsolete')));
    expect(container.textContent).toContain('successor');
    expect(container.textContent).not.toContain('obsolete');
  });
  it('starts a fresh polling generation for an idempotent repeated job ID', async () => {
    uploads = ['job-A', 'job-A'];
    await render(); await choose(); await tick(1000);
    await act(async () => polls[0].response.resolve(status('job-A', 'done', 100)));
    await choose(); await tick(1000);
    expect(polls.map(poll => poll.id)).toEqual(['job-A', 'job-A']);
    await act(async () => polls[1].response.resolve(status('job-A', 'validating', 0)));
    expect(container.querySelector('progress')?.getAttribute('value')).toBe('0');
  });
  it('does not restart polling or write projection state after unmount', async () => {
    await render(); await choose(); await tick(1000);
    await act(async () => root.unmount()); unmounted = true;
    await act(async () => polls[0].response.resolve(status('job-A')));
    await tick(5000);
    expect(polls).toHaveLength(1);
    expect(container.childElementCount).toBe(0);
  });
});
