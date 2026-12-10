// @vitest-environment jsdom
//
// PPL-D11-T6 coverage for the Dashboard enrollment token workspace:
// token list rendering, one-time plaintext reveal, revoke confirmation,
// Issue 409 -> Rotate guidance, kind -> locale mapping and the legacy badge.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { UIProvider } from '@peers-touch/ui';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AxiosAdapter, AxiosResponse, InternalAxiosRequestConfig } from 'axios';
import client, { setAuthToken } from '../api/client';
import { enrollmentReasonKey, type ProviderPluginVersionInfo } from '@peers-touch/ui-composite/ai-provider-settings';
import { formatTime } from '../utils/format';
import ProviderPluginEnrollment, {
  EnrollmentReasonText,
  EnrollmentStateTags,
} from './ProviderPluginEnrollment';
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

interface MockResponse {
  status?: number;
  data: unknown;
}

interface Harness {
  host: HTMLDivElement;
  root: Root;
  requests: InternalAxiosRequestConfig[];
  store: Map<string, string>;
  setHandler: (handler: (config: InternalAxiosRequestConfig) => MockResponse | Promise<MockResponse>) => void;
}

function tokenFixture(overrides: Record<string, unknown> = {}) {
  return {
    token_id: 't_active00000001',
    token_prefix: 'ppet1_t_9f3c1a2b3c4d',
    status: 'active',
    plugin_id: 'llmbox',
    version: '0.2.0',
    installation_id: 'inst-0001',
    created_at_unix: '1796783400',
    last_used_at_unix: '1796784000',
    grace_until_unix: '0',
    revoked_at_unix: '0',
    key_version: 'kek-version-1',
    ...overrides,
  };
}

async function tick(ms = 60) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

async function clickElement(element: Element) {
  await act(async () => {
    (element as HTMLElement).click();
    await new Promise((resolve) => setTimeout(resolve, 40));
  });
}

function parseBody(config: InternalAxiosRequestConfig): Record<string, unknown> {
  if (typeof config.data === 'string') {
    try {
      return JSON.parse(config.data) as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  return (config.data ?? {}) as Record<string, unknown>;
}

function outsideHostButtons(host: HTMLElement): HTMLButtonElement[] {
  return [...document.body.querySelectorAll('button')].filter(
    (button) => !host.contains(button),
  ) as HTMLButtonElement[];
}

describe('ProviderPluginEnrollment', () => {
  let harness: Harness;

  beforeEach(() => {
    installDomPolyfills();
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
      setItem: (key: string, value: string) => void store.set(key, value),
      removeItem: (key: string) => void store.delete(key),
    });
    setAuthToken('test-token');
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const requests: InternalAxiosRequestConfig[] = [];
    let handler: (config: InternalAxiosRequestConfig) => MockResponse | Promise<MockResponse> = () => ({
      data: {},
    });
    client.defaults.adapter = (async (config: InternalAxiosRequestConfig) => {
      requests.push(config);
      const result = await handler(config);
      if (result.status && result.status >= 400) {
        const error = new Error(`Request failed with status code ${result.status}`) as Error & {
          response: { status: number; data: unknown };
          config: InternalAxiosRequestConfig;
        };
        error.response = { status: result.status, data: result.data };
        error.config = config;
        throw error;
      }
      const response: AxiosResponse = {
        data: result.data,
        status: result.status ?? 200,
        statusText: 'OK',
        headers: {},
        config,
      };
      return response;
    }) as AxiosAdapter;
    harness = {
      host,
      root,
      requests,
      store,
      setHandler: (next) => {
        handler = next;
      },
    };
  });

  afterEach(async () => {
    await act(async () => {
      harness.root.unmount();
    });
    harness.host.remove();
    document.querySelectorAll('.ant-modal-root, .ant-popover, .ant-popconfirm').forEach((node) => node.remove());
    setAuthToken(null);
    vi.unstubAllGlobals();
  });

  async function renderPanel(props: { pluginId?: string; version?: string; installationId?: string } = {}) {
    await act(async () => {
      harness.root.render(
        <ProviderPluginEnrollment pluginId={props.pluginId ?? 'llmbox'} version={props.version ?? '0.2.0'}
          installationId={props.installationId} />,
      );
      await new Promise((resolve) => setTimeout(resolve, 60));
    });
  }

  it('renders the token list with prefix, status and lifecycle timestamps', async () => {
    const graceFuture = String(Math.floor(Date.now() / 1000) + 600);
    harness.setHandler((config) => {
      const url = `${config.baseURL ?? ''}${config.url ?? ''}`;
      if (url.endsWith('/enrollment/list')) {
        return {
          data: {
            tokens: [
              tokenFixture(),
              tokenFixture({
                token_id: 't_rotated0000002',
                token_prefix: 'ppet1_t_7d2e3f4a5b6c',
                status: 'rotated',
                grace_until_unix: graceFuture,
                last_used_at_unix: '1796784100',
              }),
            ],
          },
        };
      }
      return { data: {} };
    });

    await renderPanel();
    const text = harness.host.textContent ?? '';

    expect(text).toContain('ppet1_t_9f3c1a2b3c4d');
    expect(text).toContain('ppet1_t_7d2e3f4a5b6c');
    expect(text).toContain('Active');
    expect(text).toContain('Rotated (grace)');
    expect(text).toContain('Created');
    expect(text).toContain('Last used');
    expect(text).toContain('Grace until');
    expect(text).toContain('Revoked at');
    expect(text).toContain(formatTime(new Date(1796783400 * 1000)));
    expect(text).not.toContain('PROVIDER_PLUGIN');

    const listRequest = harness.requests.find((c) => (c.url ?? '').endsWith('/enrollment/list'));
    expect(listRequest).toBeDefined();
    expect(`${listRequest?.baseURL ?? ''}${listRequest?.url ?? ''}`).toBe(
      '/dashboard/api/ai/provider-plugin/enrollment/list',
    );
    expect(parseBody(listRequest!)).toMatchObject({ plugin_id: 'llmbox', version: '0.2.0', include_rotated: true });
  });

  it('shows the issued plaintext exactly once and removes it after close', async () => {
    const secret = 'ppet1_plaintext_ONLY_ONCE_secret_value';
    harness.setHandler((config) => {
      const url = `${config.baseURL ?? ''}${config.url ?? ''}`;
      if (url.endsWith('/enrollment/list')) {
        // No active token so the Issue action is enabled.
        return { data: { tokens: [tokenFixture({ status: 'revoked', token_id: 't_revoked00003' })] } };
      }
      if (url.endsWith('/enrollment/issue')) {
        return { data: { token: tokenFixture({ status: 'active' }), plaintext_token: secret } };
      }
      return { data: {} };
    });

    await renderPanel();

    const issueButton = [...harness.host.querySelectorAll('button')].find((b) =>
      (b.textContent ?? '').includes('Issue token'),
    )!;
    await clickElement(issueButton);

    const plainInputs = () =>
      [...document.querySelectorAll('input')].map((input) => input.value).filter((value) => value.includes(secret));
    await tick(80);
    expect(plainInputs()).toHaveLength(1);
    expect(harness.host.textContent).not.toContain(secret);
    expect(document.body.textContent).toContain('shown only once');
    // The plaintext must never reach localStorage.
    for (const value of harness.store.values()) {
      expect(value).not.toContain(secret);
    }

    const closeButton = outsideHostButtons(harness.host).find((b) => (b.textContent ?? '').trim() === 'Close')!;
    expect(closeButton).toBeTruthy();
    await clickElement(closeButton);
    await tick(80);
    expect(plainInputs()).toHaveLength(0);
    expect(document.body.textContent).not.toContain(secret);
  });

  it('requires confirmation before revoking a token and sends token_id', async () => {
    harness.setHandler((config) => {
      const url = `${config.baseURL ?? ''}${config.url ?? ''}`;
      if (url.endsWith('/enrollment/list')) return { data: { tokens: [tokenFixture()] } };
      if (url.endsWith('/enrollment/revoke')) return { data: { token: tokenFixture({ status: 'revoked' }) } };
      return { data: {} };
    });

    await renderPanel();
    expect(harness.requests.filter((c) => (c.url ?? '').endsWith('/enrollment/revoke'))).toHaveLength(0);

    const rowRevoke = harness.host.querySelector('.ppe-token-actions button')!;
    await clickElement(rowRevoke);

    const popconfirm = document.querySelector('.ant-popconfirm') ?? document.querySelector('.ant-popover');
    expect(popconfirm?.textContent ?? '').toContain('will be stopped');

    const okButton = outsideHostButtons(harness.host).find((b) => (b.textContent ?? '').trim() === 'Revoke')!;
    expect(okButton).toBeTruthy();
    await clickElement(okButton);
    await tick(80);

    const revokeRequest = harness.requests.find((c) => (c.url ?? '').endsWith('/enrollment/revoke'));
    expect(revokeRequest).toBeDefined();
    expect(parseBody(revokeRequest!)).toEqual({ token_id: 't_active00000001' });
  });

  it('guides Issue 409 toward Rotate and then calls rotate', async () => {
    harness.setHandler((config) => {
      const url = `${config.baseURL ?? ''}${config.url ?? ''}`;
      if (url.endsWith('/enrollment/list')) {
        return { data: { tokens: [tokenFixture({ status: 'revoked' })] } };
      }
      if (url.endsWith('/enrollment/issue')) {
        return { status: 409, data: { code: 'failed_precondition', message: 'active token exists' } };
      }
      if (url.endsWith('/enrollment/rotate')) {
        return {
          data: {
            token: tokenFixture({ token_id: 't_rotatednew0004' }),
            plaintext_token: 'ppet1_rotated_new_secret',
          },
        };
      }
      return { data: {} };
    });

    await renderPanel();
    const issueButton = [...harness.host.querySelectorAll('button')].find((b) =>
      (b.textContent ?? '').includes('Issue token'),
    )!;
    await clickElement(issueButton);
    await tick(80);

    expect(harness.host.textContent).toContain('already exists');
    const rotateInstead = [...harness.host.querySelectorAll('button')].find((b) =>
      (b.textContent ?? '').includes('Rotate instead'),
    )!;
    expect(rotateInstead).toBeTruthy();
    await clickElement(rotateInstead);
    await tick(80);

    const rotateRequest = harness.requests.find((c) => (c.url ?? '').endsWith('/enrollment/rotate'));
    expect(rotateRequest).toBeDefined();
    expect(parseBody(rotateRequest!)).toMatchObject({ plugin_id: 'llmbox', version: '0.2.0' });
    expect((document.querySelector('input.ppe-plaintext') as HTMLInputElement | null)?.value).toBe(
      'ppet1_rotated_new_secret',
    );
  });

  it('maps every enrollment reason kind to an actionable locale key', () => {
    const cases: Array<[string, string]> = [
      ['enrollment_invalid', 'providerPlugin.enrollment.reason.invalid'],
      ['enrollment_revoked', 'providerPlugin.enrollment.reason.revoked'],
      ['enrollment_timeout', 'providerPlugin.enrollment.reason.timeout'],
      ['enrollment_unsupported', 'providerPlugin.enrollment.reason.unsupported'],
      ['enrollment_unavailable', 'providerPlugin.enrollment.reason.unavailable'],
    ];
    for (const [reason, key] of cases) {
      expect(enrollmentReasonKey(reason)).toBe(key);
      expect(enrollmentReasonKey(reason.replace('enrollment_', ''))).toBe(key);
    }
    expect(enrollmentReasonKey('enrollment_unknown_kind')).toBe(
      'providerPlugin.enrollment.reason.unknown',
    );
    expect(enrollmentReasonKey('')).toBe('providerPlugin.enrollment.reason.unknown');
  });

  it('renders localized actionable copy for an enrollment reason', async () => {
    await act(async () => {
      harness.root.render(<EnrollmentReasonText reason="enrollment_timeout" />);
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(harness.host.textContent).toContain('timed out');
  });

  it('renders the legacy badge from enrollment_required=false and required tag', async () => {
    const legacyVersion = {
      plugin_id: 'llmbox',
      version: '0.1.0',
      enrollment_required: false,
      enrollment_state: 'PROVIDER_PLUGIN_ENROLLMENT_LEGACY',
    } as ProviderPluginVersionInfo;
    const requiredVersion = {
      plugin_id: 'llmbox',
      version: '0.2.0',
      enrollment_required: true,
      enrollment_state: 'PROVIDER_PLUGIN_ENROLLMENT_PENDING',
    } as ProviderPluginVersionInfo;

    await act(async () => {
      harness.root.render(
        <>
          <EnrollmentStateTags version={legacyVersion} />
          <EnrollmentStateTags version={requiredVersion} />
        </>,
      );
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    const text = harness.host.textContent ?? '';
    expect(text).toContain('Legacy admission');
    expect(text).toContain('Legacy');
    expect(text).toContain('Enrollment required');
    expect(text).toContain('Pending enrollment');
  });
});

describe('ProviderPluginManager legacy count', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    installDomPolyfills();
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
      setItem: (key: string, value: string) => void store.set(key, value),
      removeItem: (key: string) => void store.delete(key),
    });
    setAuthToken('test-token');
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    client.defaults.adapter = (async (config: InternalAxiosRequestConfig) => {
      const url = `${config.baseURL ?? ''}${config.url ?? ''}`;
      const data = url.endsWith('/provider-plugin/list')
        ? {
            plugins: [
              {
                plugin_id: 'llmbox',
                active_version: '0.1.0',
                versions: [
                  {
                    plugin_id: 'llmbox',
                    version: '0.1.0',
                    kind: 'PROVIDER_PLUGIN_KIND_MODEL',
                    status: 'PROVIDER_PLUGIN_STATUS_ACTIVE',
                    capabilities: [],
                    protocols: ['1'],
                    name: 'LLMBox',
                    sha256: 'abc',
                    installed_at_unix: '1796783400',
                    activated_at_unix: '1796783403',
                    restart_count: 0,
                    last_error: 'PROVIDER_PLUGIN_ERROR_NONE',
                    enrollment_required: false,
                    enrollment_state: 'PROVIDER_PLUGIN_ENROLLMENT_LEGACY',
                  },
                  {
                    plugin_id: 'llmbox',
                    version: '0.2.0',
                    kind: 'PROVIDER_PLUGIN_KIND_MODEL',
                    status: 'PROVIDER_PLUGIN_STATUS_DISABLED',
                    capabilities: [],
                    protocols: ['1'],
                    name: 'LLMBox',
                    sha256: 'def',
                    installed_at_unix: '1796783400',
                    activated_at_unix: '1796783403',
                    restart_count: 0,
                    last_error: 'PROVIDER_PLUGIN_ERROR_NONE',
                    enrollment_required: false,
                    enrollment_state: 'PROVIDER_PLUGIN_ENROLLMENT_LEGACY',
                  },
                ],
              },
            ],
          }
        : {};
      const response: AxiosResponse = { data, status: 200, statusText: 'OK', headers: {}, config };
      return response;
    }) as AxiosAdapter;
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    setAuthToken(null);
    vi.unstubAllGlobals();
  });

  it('counts only live legacy generations and exposes the enrollment toggle', async () => {
    await act(async () => {
      root.render(<UIProvider theme="light"><ProviderPluginManager /></UIProvider>);
      await new Promise((resolve) => setTimeout(resolve, 60));
    });
    const text = host.textContent ?? '';
    // The disabled legacy row is excluded from the live count: exactly 1.
    expect(text).toContain('1 live legacy admission generation');
    expect(text).toContain('Legacy admission');
    const toggle = [...host.querySelectorAll('button')].find((b) =>
      (b.textContent ?? '').includes('Enrollment'),
    );
    expect(toggle).toBeTruthy();
  });
});
