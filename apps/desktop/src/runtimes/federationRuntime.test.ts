import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EVENT } from '../kernel/events/catalog';

const mocks = vi.hoisted(() => ({
  clear: vi.fn(), profile: vi.fn(), contexts: vi.fn(), station: vi.fn(),
  events: new Map<string, (payload: any) => void>(),
  sessionListener: undefined as undefined | ((state: any, previous: any) => void),
  stationListener: undefined as undefined | ((state: any, previous: any) => void),
  stationId: 's1',
  authenticated: true,
}));
vi.mock('../store/federation', () => ({ useFederationStore: { getState: () => ({
  clearSession: mocks.clear, refreshSelf: mocks.profile, refreshFederationContexts: mocks.contexts,
}) } }));
vi.mock('../store/stationConnection', () => ({ useStationConnectionStore: {
  getState: () => ({ refresh: mocks.station, activeStationPeerId: mocks.stationId }),
  subscribe: (listener: typeof mocks.stationListener) => {
    mocks.stationListener = listener;
    return () => { mocks.stationListener = undefined; };
  },
} }));
vi.mock('../store/session', () => ({ useSessionStore: {
  getState: () => ({ authenticated: mocks.authenticated }),
  subscribe: (listener: typeof mocks.sessionListener) => {
    mocks.sessionListener = listener;
    return () => { mocks.sessionListener = undefined; };
  },
} }));
vi.mock('../kernel/events/bus', () => ({ eventBus: {
  subscribe: (event: string, listener: (payload: any) => void) => {
    mocks.events.set(event, listener);
    return () => { mocks.events.delete(event); };
  },
} }));
import { acquireNetworkObservation, federationRuntime } from './federationRuntime';

beforeEach(() => {
  mocks.station.mockReset();
  mocks.station.mockResolvedValue(undefined);
  mocks.stationId = 's1';
  mocks.authenticated = true;
});

afterEach(() => {
  federationRuntime.teardown();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('Network projection runtime', () => {
  it('owns scope resets and live reconnect reads without a mounted Settings section', async () => {
    federationRuntime.install();
    const listener = mocks.sessionListener;
    federationRuntime.install();
    expect(mocks.sessionListener).toBe(listener);
    mocks.events.get(EVENT.STATION_ACTIVE_CHANGED)?.({ stationPeerId: 'new' });
    expect(mocks.clear).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(mocks.contexts).toHaveBeenCalledTimes(1));
    mocks.stationId = 'new';
    mocks.stationListener?.({ activeStationPeerId: 'new' }, { activeStationPeerId: 's1' });
    expect(mocks.clear).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(mocks.contexts).toHaveBeenCalledTimes(2));
    listener?.({ sessionEpoch: 2, stationPeerId: 'same' }, { sessionEpoch: 1, stationPeerId: 'same' });
    expect(mocks.clear).toHaveBeenCalledTimes(2);
    await vi.waitFor(() => expect(mocks.contexts).toHaveBeenCalledTimes(3));
    mocks.events.get(EVENT.REALTIME_CONNECTION_STATE)?.({ connected: true });
    await vi.waitFor(() => expect(mocks.contexts).toHaveBeenCalledTimes(4));
    federationRuntime.teardown();
    expect(mocks.events.size).toBe(0);
    expect(mocks.sessionListener).toBeUndefined();
    expect(mocks.stationListener).toBeUndefined();
  });

  it('waits for Station reconciliation before reading actor projections', async () => {
    let finish!: () => void;
    mocks.station.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve; }));
    const pending = federationRuntime.bootstrap('actor');
    expect(mocks.profile).not.toHaveBeenCalled();
    expect(mocks.contexts).not.toHaveBeenCalled();
    finish();
    await pending;
    expect(mocks.profile).toHaveBeenCalledTimes(1);
    expect(mocks.contexts).toHaveBeenCalledTimes(1);
  });

  it('does not read actor projections while unbound or logged out', async () => {
    mocks.stationId = '';
    await federationRuntime.reconcile!('unbound');
    mocks.stationId = 's1';
    mocks.authenticated = false;
    await federationRuntime.reconcile!('logged out');
    expect(mocks.profile).not.toHaveBeenCalled();
    expect(mocks.contexts).not.toHaveBeenCalled();
  });

  it('does not start actor reads when a pending Station read completes after teardown', async () => {
    let finish!: () => void;
    mocks.station.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve; }));
    federationRuntime.install();
    const pending = federationRuntime.reconcile!('before teardown');
    federationRuntime.teardown();
    finish();
    await pending;
    expect(mocks.profile).not.toHaveBeenCalled();
    expect(mocks.contexts).not.toHaveBeenCalled();
  });

  it('retries visible failures periodically and releases the timer while hidden and after teardown', async () => {
    vi.useFakeTimers();
    const document = Object.assign(new EventTarget(), { visibilityState: 'visible' });
    vi.stubGlobal('document', document);
    federationRuntime.install();
    const release = acquireNetworkObservation();
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.contexts).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(mocks.contexts).toHaveBeenCalledTimes(2);
    document.visibilityState = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(mocks.contexts).toHaveBeenCalledTimes(2);
    document.visibilityState = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.contexts).toHaveBeenCalledTimes(3);
    release();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(mocks.contexts).toHaveBeenCalledTimes(3);
    federationRuntime.teardown();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(mocks.contexts).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(0);
  });
});
