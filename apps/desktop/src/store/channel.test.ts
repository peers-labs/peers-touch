import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChannelBindingInfo } from '../services/desktop_api';

const fixture = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock('../services/desktop_api', () => ({ api: { listChannelBindings: fixture.list } }));
vi.mock('../utils/logger', () => ({ log: { warn: vi.fn() } }));
vi.mock('../kernel/frontendRuntimeProfiler', () => ({
  isStoreUpdateProfilingEnabled: () => false, recordStoreUpdate: vi.fn(),
}));
import { useChannelStore } from './channel';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const binding = { bindingId: 'binding-a', name: 'Assistant' } as ChannelBindingInfo;
const state = () => useChannelStore.getState();

beforeEach(() => {
  vi.clearAllMocks();
  state().reset();
  state().setActorScope('actor-a');
});
afterEach(() => state().reset());

describe('Channel collection acquisition and reconciliation', () => {
  it('shows loading only before the first successful read, including an empty result', async () => {
    const read = deferred<ChannelBindingInfo[]>();
    fixture.list.mockReturnValueOnce(read.promise);
    const pending = state().loadBindings('install');
    expect(state().phase).toBe('loading');
    expect(state().lastLoadedAt).toBeNull();
    read.resolve([]);
    await pending;
    expect(state().phase).toBe('ready');
    expect(state().lastLoadedAt).not.toBeNull();
  });

  it('keeps a confirmed empty collection ready during repeated background reads', async () => {
    fixture.list.mockResolvedValueOnce([]);
    await state().loadBindings('install');
    const phases: string[] = [];
    const unsubscribe = useChannelStore.subscribe(s => phases.push(s.phase));
    for (const reason of ['periodic', 'realtime-resync', 'foreground']) {
      const read = deferred<ChannelBindingInfo[]>();
      fixture.list.mockReturnValueOnce(read.promise);
      const pending = state().loadBindings(reason);
      expect(state().phase).toBe('ready');
      read.resolve([]);
      await pending;
    }
    unsubscribe();
    expect(phases).not.toContain('loading');
    expect(state().bindings).toEqual([]);
  });

  it('retains populated rows until a successful response publishes actual changes', async () => {
    fixture.list.mockResolvedValueOnce([binding]);
    await state().loadBindings('install');
    const rows = state().bindings;
    const read = deferred<ChannelBindingInfo[]>();
    fixture.list.mockReturnValueOnce(read.promise);
    const pending = state().loadBindings('periodic');
    expect(state().bindings).toBe(rows);
    expect(state().phase).toBe('ready');
    read.resolve([]);
    await pending;
    expect(state().bindings).toEqual([]);
    expect(state().phase).toBe('ready');
  });

  it('keeps a refresh error visible until recovery succeeds without showing a spinner', async () => {
    fixture.list.mockResolvedValueOnce([]);
    await state().loadBindings('install');
    fixture.list.mockRejectedValueOnce(new Error('Connection unavailable'));
    await expect(state().loadBindings('periodic')).rejects.toThrow('Connection unavailable');
    const read = deferred<ChannelBindingInfo[]>();
    fixture.list.mockReturnValueOnce(read.promise);
    const pending = state().loadBindings('periodic');
    expect(state().phase).toBe('error');
    expect(state().error).toBe('Connection unavailable');
    read.resolve([binding]);
    await pending;
    expect(state().error).toBeNull();
    expect(state().bindings).toEqual([binding]);
    expect(state().phase).toBe('ready');
  });

  it('still retries a failed first acquisition and does not pretend it was empty', async () => {
    fixture.list.mockRejectedValueOnce(new Error('Unavailable'));
    await expect(state().loadBindings('install')).rejects.toThrow('Unavailable');
    expect(state().phase).toBe('error');
    expect(state().lastLoadedAt).toBeNull();
    const read = deferred<ChannelBindingInfo[]>();
    fixture.list.mockReturnValueOnce(read.promise);
    const pending = state().loadBindings('retry');
    expect(state().phase).toBe('loading');
    read.resolve([]);
    await pending;
    expect(state().phase).toBe('ready');
  });

  it('rejects retired account and older reads while publishing the newest snapshot', async () => {
    const retired = deferred<ChannelBindingInfo[]>();
    fixture.list.mockReturnValueOnce(retired.promise);
    const oldActor = state().loadBindings('install');
    state().setActorScope('actor-b');
    const older = deferred<ChannelBindingInfo[]>();
    fixture.list.mockReturnValueOnce(older.promise).mockResolvedValueOnce([]);
    const oldRead = state().loadBindings('install');
    await state().loadBindings('realtime-resync');
    older.resolve([binding]);
    retired.resolve([binding]);
    await Promise.all([oldActor, oldRead]);
    expect(state().actorPtid).toBe('actor-b');
    expect(state().bindings).toEqual([]);
    expect(state().phase).toBe('ready');
  });
});
