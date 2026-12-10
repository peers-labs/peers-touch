// @vitest-environment jsdom
//
// Contract regression for the Profile two real-browser Journey defects:
// the dashboard control plane returns protojson enum *names*
// (UseProtoNames), while the panel initially modeled numeric enums and
// indexed locale maps by number. With wire-shaped string enums the status
// Tag rendered the raw i18n key and an ACTIVE row wrongly showed Activate
// instead of Restart. This test renders the real panel against the real
// axios/i18n stack with the exact wire payload shape.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { UIProvider } from '@peers-touch/ui';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AxiosAdapter, AxiosResponse, InternalAxiosRequestConfig } from 'axios';
import client, { setAuthToken } from '../api/client';
import ProviderPluginManager from './ProviderPluginManager';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function installDomPolyfills() {
  if (!window.matchMedia) {
    window.matchMedia = ((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
  }
  if (!globalThis.ResizeObserver) {
    class ResizeObserverStub {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal('ResizeObserver', ResizeObserverStub);
  }
}

function wireGroup(status: string) {
  return {
    plugins: [
      {
        plugin_id: 'llmbox',
        active_version: '0.1.0',
        versions: [
          {
            plugin_id: 'llmbox',
            version: '0.1.0',
            kind: 'PROVIDER_PLUGIN_KIND_MODEL',
            status,
            capabilities: ['connect', 'list_models', 'generate', 'stream', 'cancel'],
            protocols: ['1'],
            name: 'LLMBox',
            sha256: '57a1a699',
            installed_at_unix: '1796783400',
            activated_at_unix: '1796783403',
            restart_count: 0,
            last_error: 'PROVIDER_PLUGIN_ERROR_NONE',
          },
        ],
      },
    ],
  };
}

describe('ProviderPluginManager wire enum contract', () => {
  let container: HTMLDivElement;
  let root: Root;
  let payload: unknown;

  beforeEach(() => {
    installDomPolyfills();
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
      setItem: (key: string, value: string) => void store.set(key, value),
      removeItem: (key: string) => void store.delete(key),
    });
    setAuthToken('test-token');
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    payload = wireGroup('PROVIDER_PLUGIN_STATUS_ACTIVE');
    client.defaults.adapter = (async (config: InternalAxiosRequestConfig) => {
      const response: AxiosResponse = {
        data: payload,
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      };
      return response;
    }) as AxiosAdapter;
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    setAuthToken(null);
    vi.unstubAllGlobals();
  });

  async function renderPanel() {
    await act(async () => {
      root.render(<UIProvider theme="light"><ProviderPluginManager /></UIProvider>);
      // Flush the initial list promise and its React state update.
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
  }

  it('translates proto-name ACTIVE/MODEL enums and offers Restart for a live row', async () => {
    await renderPanel();
    const text = container.textContent ?? '';

    expect(text).toContain('Provider plugins'); // en card title (ai.plugins.title)
    expect(text).toContain('Active'); // ai.plugins.status.PROVIDER_PLUGIN_STATUS_ACTIVE
    expect(text).toContain('Model'); // ai.plugins.kind.PROVIDER_PLUGIN_KIND_MODEL
    expect(text).toContain('Restart');
    expect(text).toContain('Deactivate');
    expect(text).toContain('connect');
    expect(text).toContain('list_models');
    expect(text).not.toContain('PROVIDER_PLUGIN_STATUS_ACTIVE');
    expect(text).not.toContain('PROVIDER_PLUGIN_KIND_MODEL');
    expect(text).not.toContain('ai.plugins.status');

    const buttons = [...container.querySelectorAll('button')].map((b) => b.textContent ?? '');
    expect(buttons.some((label) => label.includes('Restart'))).toBe(true);
    expect(buttons.some((label) => label.trim() === 'Activate')).toBe(false);
  });

  it('renders Disabled with an Activate action for a deactivated generation', async () => {
    payload = wireGroup('PROVIDER_PLUGIN_STATUS_DISABLED');
    await renderPanel();
    const text = container.textContent ?? '';

    expect(text).toContain('Disabled');
    expect(text).not.toContain('PROVIDER_PLUGIN_STATUS_DISABLED');
    const buttons = [...container.querySelectorAll('button')].map((b) => b.textContent ?? '');
    expect(buttons.some((label) => label.trim() === 'Activate')).toBe(true);
    expect(buttons.some((label) => label.includes('Restart'))).toBe(false);
  });
});
