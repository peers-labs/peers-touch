import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  stationList: vi.fn(), profileGet: vi.fn(), federationListContexts: vi.fn(),
  session: { sessionEpoch: 1, stationPeerId: 's1', authenticated: true },
}));
vi.mock('../services/desktop_api', () => ({ api: {
  stationList: mocks.stationList, profileGet: mocks.profileGet,
  federationListContexts: mocks.federationListContexts,
} }));
vi.mock('../store/session', () => ({ useSessionStore: {
  getState: () => mocks.session, subscribe: () => () => {},
} }));

import { useFederationStore } from '../store/federation';
import { initStationConnectionStore, useStationConnectionStore } from '../store/stationConnection';
import { acquireNetworkObservation, federationRuntime } from './federationRuntime';

function snapshot(id: string) {
  return {
    active_station_peer_id: id,
    binding: id ? { station_peer_id: id, phase: 'bound' } : null,
    entries: id ? [{ station_peer_id: id, display_name: id, routes: [] }] : [],
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(yes => { resolve = yes; });
  return { promise, resolve };
}

describe('Station and Federation projection reconciliation', () => {
  let stopStation: (() => void) | undefined;
  let release: (() => void) | undefined;
  beforeEach(async () => {
    vi.resetAllMocks();
    vi.stubGlobal('window', new EventTarget());
    mocks.session.sessionEpoch++;
    mocks.stationList.mockResolvedValue(snapshot('s1'));
    mocks.profileGet.mockResolvedValue({ ptid: 'actor-s1' });
    mocks.federationListContexts.mockResolvedValue({ contexts: [{ federationId: 'f1' }] });
    stopStation = initStationConnectionStore();
    await useStationConnectionStore.getState().refresh();
    federationRuntime.install();
    await federationRuntime.bootstrap('actor-s1');
  });
  afterEach(() => {
    release?.();
    release = undefined;
    federationRuntime.teardown();
    stopStation?.();
    stopStation = undefined;
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('recovers missed switch events through the visible runtime timer without mixing old actor reads', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
    // Reinstall to attach the real visibility/timer path.
    federationRuntime.teardown();
    federationRuntime.install();
    release = acquireNetworkObservation();
    await vi.advanceTimersByTimeAsync(0);

    const oldProfile = deferred<unknown>();
    const oldContexts = deferred<unknown>();
    mocks.profileGet.mockReturnValueOnce(oldProfile.promise);
    mocks.federationListContexts.mockReturnValueOnce(oldContexts.promise);
    const oldReads = Promise.all([
      useFederationStore.getState().refreshSelf(),
      useFederationStore.getState().refreshFederationContexts(),
    ]);
    const nextStation = deferred<unknown>();
    const nextContexts = deferred<unknown>();
    mocks.stationList.mockReturnValueOnce(nextStation.promise).mockResolvedValue(snapshot('s2'));
    mocks.profileGet.mockResolvedValue({ ptid: 'actor-s2' });
    mocks.federationListContexts.mockReturnValue(nextContexts.promise);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(useStationConnectionStore.getState().activeStationPeerId).toBe('s1');
    nextStation.resolve(snapshot('s2'));
    await vi.advanceTimersByTimeAsync(0);
    expect(useFederationStore.getState()).toMatchObject({
      self: { ptid: 'actor-s2' }, federations: [], contextsInitialized: false,
    });
    nextContexts.resolve({ contexts: [{ federationId: 'f2' }] });
    await vi.advanceTimersByTimeAsync(0);

    oldProfile.resolve({ ptid: 'actor-s1' });
    oldContexts.resolve({ contexts: [{ federationId: 'f1' }] });
    await oldReads;
    expect(useStationConnectionStore.getState().activeStationPeerId).toBe('s2');
    expect(useFederationStore.getState()).toMatchObject({
      self: { ptid: 'actor-s2' }, federations: [{ federationId: 'f2' }],
    });
    // The session and event stream did not announce the Station change.
    expect(mocks.session.stationPeerId).toBe('s1');
    await vi.advanceTimersByTimeAsync(30_000);
    expect(useStationConnectionStore.getState().activeStationPeerId).toBe('s2');
  });

  it('invalidates Federation on an external Station read and stops actor reads after unbinding', async () => {
    expect(useFederationStore.getState().federations).toEqual([{ federationId: 'f1' }]);
    const oldProfile = deferred<unknown>();
    const oldContexts = deferred<unknown>();
    mocks.profileGet.mockReturnValueOnce(oldProfile.promise);
    mocks.federationListContexts.mockReturnValueOnce(oldContexts.promise);
    const oldReads = Promise.all([
      useFederationStore.getState().refreshSelf(),
      useFederationStore.getState().refreshFederationContexts(),
    ]);
    const profileCalls = mocks.profileGet.mock.calls.length;
    const contextCalls = mocks.federationListContexts.mock.calls.length;
    mocks.stationList.mockResolvedValue(snapshot(''));
    await useStationConnectionStore.getState().refresh();
    await federationRuntime.reconcile!('unbound');
    oldProfile.resolve({ ptid: 'actor-s1' });
    oldContexts.resolve({ contexts: [{ federationId: 'f1' }] });
    await oldReads;
    expect(useFederationStore.getState()).toMatchObject({
      self: null, federations: [], contextsInitialized: false,
    });
    expect(mocks.profileGet).toHaveBeenCalledTimes(profileCalls);
    expect(mocks.federationListContexts).toHaveBeenCalledTimes(contextCalls);
  });
});
