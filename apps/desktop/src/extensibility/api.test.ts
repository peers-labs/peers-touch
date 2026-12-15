import { invoke } from '@tauri-apps/api/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { extensibilityApi } from './api';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

describe('extensibility Tauri client', () => {
  const invokeMock = vi.mocked(invoke);
  beforeEach(() => invokeMock.mockReset());

  it('lists installed through the snake_case command with no args', async () => {
    invokeMock.mockResolvedValue([]);
    await extensibilityApi.listInstalled();
    expect(invokeMock).toHaveBeenCalledWith('extensibility_list_installed');
  });

  it('registers a source with the camelCase input wrapper', async () => {
    invokeMock.mockResolvedValue({ id: 'official' });
    await extensibilityApi.registerSource({
      id: 'official', name: 'Official', kind: 'git', locator: '/tmp/tap', reference: 'main',
    });
    expect(invokeMock).toHaveBeenCalledWith('extensibility_register_source', {
      input: { id: 'official', name: 'Official', kind: 'git', locator: '/tmp/tap', reference: 'main' },
    });
  });

  it('installs from an inline spec preserving pluginSubdir camelCase', async () => {
    invokeMock.mockResolvedValue({ id: 'peers.hello' });
    await extensibilityApi.install({ kind: 'local', locator: '/tmp/p', pluginSubdir: 'applets/peers.hello' });
    expect(invokeMock).toHaveBeenCalledWith('extensibility_install', {
      input: { kind: 'local', locator: '/tmp/p', pluginSubdir: 'applets/peers.hello' },
    });
  });

  it('installs from a registered source with default subdir', async () => {
    invokeMock.mockResolvedValue({ id: 'x' });
    await extensibilityApi.installFromSource('official');
    expect(invokeMock).toHaveBeenCalledWith('extensibility_install_from_source', {
      input: { sourceId: 'official', pluginSubdir: '.' },
    });
  });

  it('sets per-runtime consent with the right command payload', async () => {
    invokeMock.mockResolvedValue({ id: 'peers.vocab' });
    await extensibilityApi.setRuntimeConsent('peers.vocab', 'backend', true);
    expect(invokeMock).toHaveBeenCalledWith('extensibility_set_runtime_consent', {
      input: { pluginId: 'peers.vocab', runtimeId: 'backend', consented: true },
    });
  });

  it('uninstalls by id', async () => {
    invokeMock.mockResolvedValue(true);
    expect(await extensibilityApi.uninstall('peers.hello')).toBe(true);
    expect(invokeMock).toHaveBeenCalledWith('extensibility_uninstall', { id: 'peers.hello' });
  });

  it('registers an installation to Station with the camelCase input wrapper', async () => {
    const ack = { allowed: true, installed: { pluginId: 'peers.hello', installationId: 'peers.hello@1' } };
    invokeMock.mockResolvedValue(ack);
    const result = await extensibilityApi.registerInstallation({
      pluginId: 'peers.hello',
      stationBaseUrl: 'http://127.0.0.1:18080',
      bearerToken: 'd15-short-ttl',
      consent: true,
      enabled: true,
      capabilities: { notifications: true },
    });
    expect(result).toEqual(ack);
    expect(invokeMock).toHaveBeenCalledWith('extensibility_register_installation', {
      input: {
        pluginId: 'peers.hello',
        stationBaseUrl: 'http://127.0.0.1:18080',
        bearerToken: 'd15-short-ttl',
        consent: true,
        enabled: true,
        capabilities: { notifications: true },
      },
    });
  });

  it('surfaces a rejected registration ack without throwing at the client boundary', async () => {
    invokeMock.mockResolvedValue({ allowed: false, code: 'token_scope', reason: 'missing scope' });
    const ack = await extensibilityApi.registerInstallation({
      pluginId: 'peers.hello',
      stationBaseUrl: 'http://127.0.0.1:18080',
      bearerToken: 'bad',
    });
    expect(ack.allowed).toBe(false);
    expect(ack.code).toBe('token_scope');
  });

  it('bootstraps host registration through the session-JWT command', async () => {
    invokeMock.mockResolvedValue({ allowed: true, authPlane: 'host-session-jwt' });
    const input = {
      pluginId: 'peers.dashboard',
      stationBaseUrl: 'http://127.0.0.1:18080',
      bearerToken: 'owner-session-jwt',
      consent: true,
      enabled: true,
    };
    await extensibilityApi.registerHostInstallation(input);
    expect(invokeMock).toHaveBeenCalledWith('extensibility_register_host_installation', { input });
  });

  it('registers for the active session without passing a token or URL', async () => {
    invokeMock.mockResolvedValue({ allowed: true });
    await extensibilityApi.registerHostForActiveSession({
      pluginId: 'peers.dashboard',
      consent: true,
      enabled: true,
      capabilities: { 'admin.overview.read': true },
    });
    expect(invokeMock).toHaveBeenCalledWith('extensibility_register_host_for_active_session', {
      input: {
        pluginId: 'peers.dashboard',
        consent: true,
        enabled: true,
        capabilities: { 'admin.overview.read': true },
      },
    });
  });

  it('propagates native rejection instead of swallowing it', async () => {
    invokeMock.mockImplementationOnce(() => Promise.reject(new Error('manifest invalid')));
    let caught: unknown;
    try {
      await extensibilityApi.rollback('missing');
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).message).toBe('manifest invalid');
  });

  it('starts a supervised runtime with camelCase input', async () => {
    invokeMock.mockResolvedValue({ baseUrl: 'http://127.0.0.1:51234', running: true });
    const result = await extensibilityApi.runtimeStart('peers.vocab', 'backend');
    expect(result.baseUrl).toContain('127.0.0.1');
    expect(invokeMock).toHaveBeenCalledWith('extensibility_runtime_start', {
      input: { pluginId: 'peers.vocab', runtimeId: 'backend' },
    });
  });

  it('proxies a request through the runtime with allowlist paths', async () => {
    invokeMock.mockResolvedValue({ status: 200, body: '{"ok":true}' });
    await extensibilityApi.runtimeProxy({
      pluginId: 'peers.vocab', runtimeId: 'backend', method: 'GET', path: '/health',
      allowedPaths: ['/health'],
    });
    expect(invokeMock).toHaveBeenCalledWith('extensibility_runtime_proxy', {
      input: {
        pluginId: 'peers.vocab', runtimeId: 'backend', method: 'GET', path: '/health',
        allowedPaths: ['/health'],
      },
    });
  });
});
