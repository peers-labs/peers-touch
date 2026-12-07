import { afterEach, describe, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import {
  bindRuntimeOperation, diagnosticErrorFrames, diagnosticInvoke, installRuntimeDiagnostics, recordRuntimeObservation,
  teardownRuntimeDiagnostics,
} from './runtimeDiagnostics';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
const nativeInvoke = vi.mocked(invoke);

function install(): void {
  vi.stubGlobal('document', {
    visibilityState: 'visible', addEventListener: vi.fn(), removeEventListener: vi.fn(),
  });
  nativeInvoke.mockImplementation(async () => undefined);
  installRuntimeDiagnostics();
}

afterEach(() => {
  teardownRuntimeDiagnostics();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('native diagnostic observations', () => {
  it('keeps only bounded JS stack locations and discards private paths and exception text', () => {
    const error = new Error('private-exception');
    error.stack = 'Error: private-exception\n'
      + 'operation@http://localhost:5710/src/kernel/runtimeDiagnostics.ts?token=private-token:12:4\n'
      + '    at work (/private/home/account/assets/app.js:21:7)\n';
    expect(diagnosticErrorFrames(error)).toEqual([
      { file: 'runtimeDiagnostics.ts', line: 12, column: 4 },
      { file: 'app.js', line: 21, column: 7 },
    ]);
    expect(diagnosticErrorFrames('private-rejection')).toEqual([]);
    expect(JSON.stringify(diagnosticErrorFrames(error))).not.toContain('private');
    error.stack = Array.from({ length: 30 }, () => 'at work (/assets/app.js:1:2)').join('\n');
    expect(diagnosticErrorFrames(error)).toHaveLength(12);
  });

  it('records the actual stable action identifier from a nested control target', () => {
    install();
    class Target {
      closest(selector: string) {
        return selector.includes('data-action-id')
          ? { getAttribute: (name: string) => name === 'data-action-id' ? 'language.select.zh-CN' : null }
          : null;
      }
    }
    vi.stubGlobal('Element', Target);
    const handler = vi.mocked(document.addEventListener).mock.calls
      .find(([event]) => event === 'click')![1] as EventListener;
    handler({ target: new Target(), type: 'click' } as unknown as Event);
    expect(nativeInvoke.mock.calls.find(([command]) => command === 'runtime_diagnostics_record')?.[1])
      .toMatchObject({ input: { kind: 'interaction', action: 'language.select.zh-CN' } });
  });

  it('preserves a typed command payload, options and domain failure while linking terminal records', async () => {
    install();
    const failure = { ok: false, error: { code: 'DENIED' } };
    nativeInvoke.mockImplementation(async command => command === 'chat_send' ? failure : undefined);
    const args = { input: { privateText: 'must-never-enter-diagnostic-record' } };
    const result = await diagnosticInvoke('chat_send', args, { headers: { 'existing-header': 'kept' } });
    expect(result).toBe(failure);
    const native = nativeInvoke.mock.calls.find(([command]) => command === 'chat_send')!;
    expect(native[1]).toBe(args);
    expect(new Headers(native[2]?.headers).get('existing-header')).toBe('kept');
    const records = nativeInvoke.mock.calls.filter(([command]) => command === 'runtime_diagnostics_record');
    expect(JSON.stringify(records)).not.toContain(args.input.privateText);
    const observations = records.map(([, payload]) => (payload as { input: Record<string, unknown> }).input);
    expect(observations[0].operationId).toBe(observations[1].operationId);
    expect(observations[0].commandId).toBe(observations[1].commandId);
    expect(observations[1]).toMatchObject({ kind: 'command_completed', outcome: 'rejected' });
  });

  it.each([
    { label: 'object', headers: { 'existing-header': 'kept' } },
    { label: 'Headers', headers: new Headers({ 'existing-header': 'kept' }) },
    { label: 'tuples', headers: [['existing-header', 'kept']] as [string, string][] },
    { label: 'prototype-named object', headers: JSON.parse('{"__proto__":"kept"}') as Record<string, string> },
    { label: 'prototype-named Headers', headers: new Headers([['__proto__', 'kept']]) },
    { label: 'prototype-named tuples', headers: [['__proto__', 'kept']] as [string, string][] },
  ])('retains caller headers supplied as $label while diagnostics are installed', async ({ headers }) => {
    install();
    const args = { input: { message: 'original' } };
    const result = { ok: true };
    nativeInvoke.mockImplementation(async command => command === 'chat_send' ? result : undefined);
    expect(await diagnosticInvoke('chat_send', args, { headers })).toBe(result);
    const native = nativeInvoke.mock.calls.find(([command]) => command === 'chat_send')!;
    expect(native[1]).toBe(args);
    const forwarded = new Headers(native[2]?.headers);
    const callerHeader = Object.getOwnPropertyDescriptor(headers, '__proto__')
      || new Headers(headers).has('__proto__') ? '__proto__' : 'existing-header';
    expect(forwarded.get(callerHeader)).toBe('kept');
    expect(forwarded.get('0')).toBeNull();
    expect(forwarded.get('x-peers-operation-id')).toBeTruthy();
    expect(forwarded.get('x-peers-command-id')).toBeTruthy();
    const caller = Symbol.iterator in Object(headers) ? new Headers(headers) : new Headers(Object.entries(headers));
    expect(caller.get(callerHeader)).toBe('kept');
  });

  it('preserves the original no-options invocation and explicit diagnostic bypass', async () => {
    const args = { input: { message: 'original' } };
    nativeInvoke.mockResolvedValueOnce('before-install');
    expect(await diagnosticInvoke('chat_send', args)).toBe('before-install');
    expect(nativeInvoke).toHaveBeenLastCalledWith('chat_send', args);
    install();
    nativeInvoke.mockClear();
    await diagnosticInvoke('runtime_diagnostics_read', args);
    expect(nativeInvoke).toHaveBeenCalledExactlyOnceWith('runtime_diagnostics_read', args);
  });

  it('links only the active event and never borrows a recent click for background commands', async () => {
    install();
    class Target { closest() { return null; } }
    vi.stubGlobal('Element', Target);
    const event = { target: new Target(), type: 'click' } as unknown as Event;
    const handler = vi.mocked(document.addEventListener).mock.calls
      .find(([name]) => name === 'click')![1] as EventListener;
    handler(event);
    vi.stubGlobal('window', { event });
    await diagnosticInvoke('account_save');
    vi.stubGlobal('window', { event: undefined });
    await diagnosticInvoke('background_refresh');
    const observations = nativeInvoke.mock.calls
      .filter(([command]) => command === 'runtime_diagnostics_record')
      .map(([, payload]) => (payload as { input: Record<string, unknown> }).input);
    const click = observations.find(row => row.kind === 'interaction')!;
    const save = observations.find(row => row.command === 'account_save')!;
    const background = observations.find(row => row.command === 'background_refresh')!;
    expect(save.operationId).toBe(click.operationId);
    expect(background.operationId).not.toBe(click.operationId);
  });

  it('keeps IPC rejection and emits a terminal event without logging its private message', async () => {
    install();
    const failure = new Error('private IPC error');
    nativeInvoke.mockImplementation(async command => {
      if (command === 'account_save') throw failure;
      return undefined;
    });
    await expect(diagnosticInvoke('account_save')).rejects.toBe(failure);
    const records = nativeInvoke.mock.calls.filter(([command]) => command === 'runtime_diagnostics_record');
    expect(JSON.stringify(records)).not.toContain(failure.message);
    expect(JSON.stringify(records)).toContain('ipc_error');
  });

  it('retains explicit event identity through a delayed save without leaking it to later work', async () => {
    install();
    class Target { closest() { return null; } }
    vi.stubGlobal('Element', Target);
    const event = { target: new Target(), type: 'input' } as unknown as Event;
    const listener = vi.mocked(document.addEventListener).mock.calls
      .find(([name]) => name === 'input')![1] as EventListener;
    listener(event);
    vi.stubGlobal('window', { event });
    const delayed = bindRuntimeOperation(() => diagnosticInvoke('profile_update'));
    vi.stubGlobal('window', { event: undefined });
    await delayed();
    await diagnosticInvoke('background_refresh');
    const records = nativeInvoke.mock.calls
      .filter(([command]) => command === 'runtime_diagnostics_record')
      .map(([, args]) => (args as { input: Record<string, unknown> }).input);
    const original = records.find(row => row.kind === 'interaction')!.operationId;
    expect(records.find(row => row.command === 'profile_update')!.operationId).toBe(original);
    expect(records.find(row => row.command === 'background_refresh')!.operationId).not.toBe(original);
    teardownRuntimeDiagnostics();
    installRuntimeDiagnostics();
    await delayed();
    const calls = nativeInvoke.mock.calls.filter(([command]) => command === 'profile_update');
    const headers = calls[calls.length - 1][2]?.headers;
    expect(new Headers(headers).get('x-peers-operation-id')).not.toBe(original);
  });

  it('limits outstanding record calls and keeps heartbeat independent from them', () => {
    install();
    nativeInvoke.mockImplementation(() => new Promise(() => {}));
    for (let i = 0; i < 1000; i++) recordRuntimeObservation({ kind: 'interaction', action: 'click' });
    const calls = nativeInvoke.mock.calls.filter(([command]) => command === 'runtime_diagnostics_record');
    expect(calls.length).toBeLessThanOrEqual(64);
    expect(nativeInvoke.mock.calls.some(([command]) => command === 'runtime_diagnostics_heartbeat')).toBe(true);
  });

  it('does not install duplicate listeners and tears down the observing timer', () => {
    install();
    const count = vi.mocked(document.addEventListener).mock.calls.length;
    installRuntimeDiagnostics();
    expect(vi.mocked(document.addEventListener).mock.calls.length).toBe(count);
    teardownRuntimeDiagnostics();
    expect(vi.mocked(document.removeEventListener).mock.calls.length).toBe(count);
  });
});
