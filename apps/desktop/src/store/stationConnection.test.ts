import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { shallow } from 'zustand/shallow';

import {
  resolveConversationStationChip,
  selectLocalStationConnection,
  useStationConnectionStore,
  initStationConnectionStore,
} from './stationConnection';
import { EVENT } from '../kernel/events/catalog';

const mocks = vi.hoisted(() => ({
  stationList: vi.fn(),
  events: new Map<string, (payload: any) => void>(),
  session: { sessionEpoch: 1, stationPeerId: null as string | null },
  sessionListener: undefined as undefined | ((state: any, previous: any) => void),
}));
vi.mock('../services/desktop_api', () => ({ api: { stationList: mocks.stationList } }));
vi.mock('./session', () => ({ useSessionStore: {
  getState: () => mocks.session,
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

function stationList(id: string, name: string) {
  return {
    active_station_peer_id: id,
    binding: { phase: 'bound', station_peer_id: id, active_route_id: 'live' },
    entries: [{
      station_peer_id: id, display_name: name, active_route_id: 'wrong',
      pinned_host_public_key: [99],
      routes: [
        { route_id: 'wrong', endpoint_origin: 'https://wrong.invalid', route_type: 'relay' },
        { route_id: 'live', endpoint_origin: 'https://user:secret@station.example:8443/path?token=secret',
          route_type: 'direct', last_verified_at: '2026-12-04T00:00:00Z',
          last_success_at: null, attestation_bytes: [98] },
      ],
    }],
  };
}

const localReady = {
  initialized: true,
  peerId: 'station-peer-1',
  name: 'Aspen Station',
  realtimeConnected: true,
};

describe('resolveConversationStationChip', () => {
  it('binds local groups to the own station with live connectivity', () => {
    expect(resolveConversationStationChip({
      kind: 'group',
      authorityStationId: '',
      authorityStationName: '',
      localStation: localReady,
    })).toEqual({
      stationId: 'station-peer-1',
      label: 'Aspen Station',
      state: 'connected',
    });
  });

  it('reports disconnected when the realtime channel is down', () => {
    const chip = resolveConversationStationChip({
      kind: 'group',
      authorityStationId: '',
      authorityStationName: '',
      localStation: { ...localReady, realtimeConnected: false },
    });
    expect(chip?.state).toBe('disconnected');
  });

  it('hides the group chip before hydration or without a human name', () => {
    expect(resolveConversationStationChip({
      kind: 'group',
      authorityStationId: '',
      authorityStationName: '',
      localStation: { ...localReady, initialized: false },
    })).toBeNull();

    expect(resolveConversationStationChip({
      kind: 'group',
      authorityStationId: '',
      authorityStationName: '',
      localStation: { ...localReady, name: '', peerId: '12D3abc' },
    })).toBeNull();
  });

  it('shows a known federated authority station neutrally for direct chats', () => {
    expect(resolveConversationStationChip({
      kind: 'friend',
      authorityStationId: 'station-peer-9',
      authorityStationName: 'Birch Station',
      localStation: localReady,
    })).toEqual({
      stationId: 'station-peer-9',
      label: 'Birch Station',
      state: 'neutral',
    });
  });

  it('hides the direct-chat chip when the authority station is unknown', () => {
    expect(resolveConversationStationChip({
      kind: 'friend',
      authorityStationId: '',
      authorityStationName: '',
      localStation: localReady,
    })).toBeNull();
  });
});

// The selector projects a fresh object on every store read. The consuming
// hook MUST pair it with zustand `shallow`; a raw Object.is snapshot differs
// each render and React aborts with an infinite re-render crash.
describe('selectLocalStationConnection', () => {
  it('stays shallow-equal across repeated reads of unchanged state', () => {
    const first = selectLocalStationConnection(useStationConnectionStore.getState());
    const second = selectLocalStationConnection(useStationConnectionStore.getState());
    expect(first).not.toBe(second);
    expect(shallow(first, second)).toBe(true);
  });

  it('turns shallow-unequal only when a projected field changes', () => {
    useStationConnectionStore.setState({ realtimeConnected: false });
    const before = selectLocalStationConnection(useStationConnectionStore.getState());
    useStationConnectionStore.setState({ realtimeConnected: true });
    const after = selectLocalStationConnection(useStationConnectionStore.getState());
    expect(shallow(before, after)).toBe(false);
    expect(after.realtimeConnected).toBe(true);
  });
});

describe('Station connection read lifecycle', () => {
  let stop: (() => void) | undefined;
  beforeEach(() => {
    mocks.stationList.mockReset();
    mocks.session.sessionEpoch++;
    mocks.session.stationPeerId = null;
  });
  afterEach(() => { stop?.(); stop = undefined; });

  it('matches the binding route and exposes only the address origin and observation times', async () => {
    mocks.stationList.mockResolvedValue(stationList('s1', 'One'));
    stop = initStationConnectionStore();
    await useStationConnectionStore.getState().refresh();
    expect(useStationConnectionStore.getState().activeRoute).toEqual({
      kind: 'direct', origin: 'https://station.example:8443',
      lastVerifiedAt: '2026-12-04T00:00:00Z', lastSuccessAt: null,
    });
    expect(mocks.stationList).toHaveBeenCalledTimes(1);
    expect(useStationConnectionStore.getState().realtimeKnown).toBe(false);
  });

  it('retains the last successful snapshot on error and recovers without clearing realtime state', async () => {
    mocks.stationList.mockResolvedValueOnce(stationList('s1', 'One'))
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(stationList('s1', 'One'));
    stop = initStationConnectionStore();
    await useStationConnectionStore.getState().refresh();
    mocks.events.get(EVENT.REALTIME_CONNECTION_STATE)?.({ connected: false });
    await useStationConnectionStore.getState().refresh();
    expect(useStationConnectionStore.getState()).toMatchObject({
      initialized: true, lastError: 'offline', activeStationName: 'One',
      realtimeKnown: true, realtimeConnected: false,
    });
    await useStationConnectionStore.getState().refresh();
    expect(useStationConnectionStore.getState().lastError).toBeNull();
  });

  it('recovers a missed Station switch from authoritative reads and clears the old connection', async () => {
    mocks.stationList.mockResolvedValue(stationList('s1', 'One'));
    stop = initStationConnectionStore();
    await useStationConnectionStore.getState().refresh();
    mocks.events.get(EVENT.REALTIME_CONNECTION_STATE)?.({ connected: true });
    await useStationConnectionStore.getState().refresh();
    expect(useStationConnectionStore.getState().realtimeConnected).toBe(true);

    mocks.stationList.mockResolvedValue(stationList('s2', 'Two'));
    await useStationConnectionStore.getState().refresh();
    expect(useStationConnectionStore.getState()).toMatchObject({
      initialized: true, activeStationPeerId: 's2', activeStationName: 'Two',
      realtimeConnected: false, realtimeKnown: false,
    });
    await useStationConnectionStore.getState().refresh();
    expect(useStationConnectionStore.getState().activeStationPeerId).toBe('s2');
    mocks.events.get(EVENT.REALTIME_CONNECTION_STATE)?.({ connected: true });
    await useStationConnectionStore.getState().refresh();
    expect(useStationConnectionStore.getState()).toMatchObject({
      activeStationPeerId: 's2', realtimeConnected: true, realtimeKnown: true,
    });
  });

  it('clears the binding and connection when an authoritative read reports no active Station', async () => {
    mocks.stationList.mockResolvedValue(stationList('s1', 'One'));
    stop = initStationConnectionStore();
    await useStationConnectionStore.getState().refresh();
    mocks.events.get(EVENT.REALTIME_CONNECTION_STATE)?.({ connected: true });
    await useStationConnectionStore.getState().refresh();

    mocks.stationList.mockResolvedValueOnce({ active_station_peer_id: '', entries: [] });
    await useStationConnectionStore.getState().refresh();
    expect(useStationConnectionStore.getState()).toMatchObject({
      initialized: true, activeStationPeerId: '', activeStationName: '',
      bindingPhase: '', bindingError: null, activeRoute: null,
      realtimeConnected: false, realtimeKnown: false,
    });
  });

  it('rejects a preceding read failure after a Station switch', async () => {
    let fail!: (error: Error) => void;
    mocks.stationList.mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }));
    stop = initStationConnectionStore();
    const old = useStationConnectionStore.getState().refresh();
    mocks.stationList.mockResolvedValueOnce(stationList('s2', 'Two'));
    mocks.events.get(EVENT.STATION_ACTIVE_CHANGED)?.({ stationPeerId: 's2' });
    await useStationConnectionStore.getState().refresh();
    fail(new Error('old Station unavailable'));
    await old;
    expect(useStationConnectionStore.getState()).toMatchObject({
      activeStationPeerId: 's2', activeStationName: 'Two', lastError: null, loading: false,
    });
  });

  it('clears an old Station name immediately and rejects the preceding in-flight response', async () => {
    let finish!: (value: unknown) => void;
    mocks.stationList.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    stop = initStationConnectionStore();
    const old = useStationConnectionStore.getState().refresh();
    mocks.stationList.mockResolvedValueOnce(stationList('s2', 'Two'));
    mocks.events.get(EVENT.STATION_ACTIVE_CHANGED)?.({ stationPeerId: 's2', routeId: 'live' });
    expect(useStationConnectionStore.getState()).toMatchObject({
      activeStationName: '', activeRoute: null, realtimeKnown: false, initialized: false,
    });
    await useStationConnectionStore.getState().refresh();
    finish(stationList('s1', 'One'));
    await old;
    expect(useStationConnectionStore.getState().activeStationName).toBe('Two');
  });

  it('clears session-bound observations on an account change even at the same Station', async () => {
    mocks.stationList.mockResolvedValue(stationList('s1', 'One'));
    stop = initStationConnectionStore();
    await useStationConnectionStore.getState().refresh();
    mocks.stationList.mockRejectedValueOnce(new Error('new read failed'));
    const previous = { ...mocks.session };
    mocks.session.sessionEpoch++;
    mocks.session.stationPeerId = 's1';
    mocks.sessionListener?.(mocks.session, previous);
    expect(useStationConnectionStore.getState().activeStationName).toBe('');
    await useStationConnectionStore.getState().refresh();
    expect(useStationConnectionStore.getState()).toMatchObject({
      initialized: false, lastError: 'new read failed', activeRoute: null,
    });
  });
});
