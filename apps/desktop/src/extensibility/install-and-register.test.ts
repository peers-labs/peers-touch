import { describe, expect, it, vi } from 'vitest';

import type { InstalledRecord } from './api';
import {
  InstallInputError,
  installAndRegister,
  validateInstallInput,
  type InstallOrchestratorApi,
} from './install-and-register';

function record(overrides: Partial<InstalledRecord> = {}): InstalledRecord {
  return {
    id: 'peers.dashboard',
    name: 'Dashboard',
    plugin_type: 'applet',
    version: '0.1.0',
    source_id: '',
    revision: 'rev-1',
    dir: 'installed/peers.dashboard/rev-1',
    integrity: 'sha256:abc',
    state: 'installed',
    installed_at: 1,
    updated_at: 1,
    history: [],
    runtimes: [],
    ...overrides,
  };
}

function fakeApi(overrides: Partial<InstallOrchestratorApi> = {}): InstallOrchestratorApi & {
  install: ReturnType<typeof vi.fn>;
  setState: ReturnType<typeof vi.fn>;
  registerHostForActiveSession: ReturnType<typeof vi.fn>;
} {
  return {
    install: vi.fn(async () => record()),
    setState: vi.fn(async () => record({ state: 'enabled' })),
    registerHostForActiveSession: vi.fn(async () => ({ allowed: true })),
    ...overrides,
  } as InstallOrchestratorApi & {
    install: ReturnType<typeof vi.fn>;
    setState: ReturnType<typeof vi.fn>;
    registerHostForActiveSession: ReturnType<typeof vi.fn>;
  };
}

describe('validateInstallInput', () => {
  it('requires a non-empty locator and a supported kind', () => {
    expect(() => validateInstallInput({ kind: 'local', locator: '  ' })).toThrow(InstallInputError);
    expect(() =>
      validateInstallInput({ kind: 'npm' as 'local', locator: '/p' }),
    ).toThrow(InstallInputError);
    expect(() => validateInstallInput({ kind: 'git', locator: 'https://x/y.git' })).not.toThrow();
  });
});

describe('installAndRegister', () => {
  it('installs without touching Station when registration is not opted in', async () => {
    const api = fakeApi();
    const result = await installAndRegister(
      api,
      { kind: 'local', locator: '/tmp/dash' },
      { registerToStation: false },
    );
    expect(api.install).toHaveBeenCalledTimes(1);
    expect(api.setState).not.toHaveBeenCalled();
    expect(api.registerHostForActiveSession).not.toHaveBeenCalled();
    expect(result.registered).toBe(false);
    expect(result.record.id).toBe('peers.dashboard');
  });

  it('enables an installed record and registers with consent when opted in', async () => {
    const api = fakeApi();
    const result = await installAndRegister(
      api,
      { kind: 'local', locator: '/tmp/dash' },
      {
        registerToStation: true,
        capabilities: { 'admin.overview.read': true },
      },
    );
    expect(api.setState).toHaveBeenCalledWith('peers.dashboard', 'enabled');
    expect(api.registerHostForActiveSession).toHaveBeenCalledWith({
      pluginId: 'peers.dashboard',
      consent: true,
      enabled: true,
      capabilities: { 'admin.overview.read': true },
    });
    expect(result.registered).toBe(true);
  });

  it('does not re-enable a record that is already enabled', async () => {
    const api = fakeApi({ install: vi.fn(async () => record({ state: 'enabled' })) });
    await installAndRegister(api, { kind: 'git', locator: 'u' }, { registerToStation: true });
    expect(api.setState).not.toHaveBeenCalled();
  });

  it('keeps the successful install but reports a registration failure', async () => {
    const api = fakeApi({
      registerHostForActiveSession: vi.fn(async () => {
        throw new Error('no active Station session');
      }),
    });
    const result = await installAndRegister(
      api,
      { kind: 'local', locator: '/tmp/dash' },
      { registerToStation: true },
    );
    expect(result.record.id).toBe('peers.dashboard');
    expect(result.registered).toBe(false);
    expect(result.registrationError).toContain('no active Station session');
  });

  it('maps an allowed=false ack to registered=false without throwing', async () => {
    const api = fakeApi({
      registerHostForActiveSession: vi.fn(async () => ({ allowed: false, code: 'role_forbidden' })),
    });
    const result = await installAndRegister(
      api,
      { kind: 'local', locator: '/tmp/dash' },
      { registerToStation: true },
    );
    expect(result.registered).toBe(false);
    expect(result.registration?.code).toBe('role_forbidden');
  });

  it('propagates install errors (nothing was materialised)', async () => {
    const api = fakeApi({ install: vi.fn(async () => Promise.reject(new Error('manifest invalid'))) });
    await expect(
      installAndRegister(api, { kind: 'local', locator: '/tmp/bad' }, { registerToStation: true }),
    ).rejects.toThrow('manifest invalid');
    expect(api.registerHostForActiveSession).not.toHaveBeenCalled();
  });
});
