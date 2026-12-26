// Station connection projection store.
//
// Single read model for "which Station am I bound to, and is the realtime
// channel connected". It reconciles from `station_list`, driven by runtime
// reads and kernel events:
//   - station.active_changed      → active station identity changed
//   - realtime.connection_state   → realtime channel connected/ended
//
// Chat surfaces (the header station chip) and any other identity-bearing UI
// render from this store instead of faking an "unavailable" state from a
// missing conversation field.

import { shallow } from 'zustand/shallow';

import { usePageActiveStoreSelector } from '../kernel/PageActivityContext';
import { eventBus } from '../kernel/events/bus';
import { EVENT } from '../kernel/events/catalog';
import { api } from '../services/desktop_api';
import { log } from '../utils/logger';
import { createDesktopStore } from './createDesktopStore';
import { isRawStationAuthority } from './federation';
import { useSessionStore } from './session';
import type { NetworkRoute } from '@peers-touch/ui-composite/network';

export interface StationConnectionState {
  /** True after a successful station_list hydration in this scope. */
  initialized: boolean;
  loading: boolean;
  lastError: string | null;
  /**
   * Control-plane reachability from the last station_list attempt. `unknown`
   * until the first attempt settles; `unreachable` drives the blocking
   * Station-down glass gate, while a merely disconnected realtime channel
   * (control plane still reachable) only shows the slim reconnect pill.
   */
  controlPlane: 'unknown' | 'reachable' | 'unreachable';
  /** Epoch ms of the last successful control-plane read. */
  lastSuccessAt: number | null;
  /** Epoch ms of the last failed control-plane read. */
  lastFailureAt: number | null;
  activeStationPeerId: string;
  /** Human station display name; empty when the Station reports none. */
  activeStationName: string;
  bindingPhase: string;
  bindingError: string | null;
  activeRoute: NetworkRoute | null;
  /** Realtime channel connectivity as reported by the event stream. */
  realtimeConnected: boolean;
  realtimeKnown: boolean;
  refresh: () => Promise<void>;
}

function humanStationName(rawName: string | null | undefined): string {
  const name = (rawName ?? '').trim();
  return name && !isRawStationAuthority(name) ? name : '';
}

export type StationChipState = 'connected' | 'disconnected' | 'neutral';

export interface StationChipModel {
  stationId: string;
  label: string;
  state: StationChipState;
}

/**
 * Resolve the conversation header station chip.
 *
 * - Local groups are hosted on the user's own bound Station: show its human
 *   name with live realtime connectivity; hide until the first hydration.
 * - Federated direct chats show the peer authority station only when a human
 *   name is known. Reachability toward that peer is already expressed by the
 *   presence dot next to the title, so the chip stays neutral — never a fake
 *   "unavailable" derived from a missing id.
 */
export function resolveConversationStationChip(input: {
  kind: 'friend' | 'group';
  authorityStationId: string;
  authorityStationName: string;
  localStation: {
    initialized: boolean;
    peerId: string;
    name: string;
    realtimeConnected: boolean;
  };
}): StationChipModel | null {
  if (input.kind === 'group') {
    const { localStation } = input;
    // Require a human name: a bare PeerID is routing data, not a label.
    if (!localStation.initialized || !localStation.name) return null;
    return {
      stationId: localStation.peerId,
      label: localStation.name,
      state: localStation.realtimeConnected ? 'connected' : 'disconnected',
    };
  }
  if (!input.authorityStationName) return null;
  return {
    stationId: input.authorityStationId,
    label: input.authorityStationName,
    state: 'neutral',
  };
}

let generation = 0;
let hydration: { scope: string; promise: Promise<void> } | null = null;
const currentScope = () => {
  const session = useSessionStore.getState();
  return `${session.sessionEpoch}:${session.stationPeerId ?? ''}:${generation}`;
};

function resetStationProjection(stationPeerId = '', displayName = ''): void {
  generation++;
  useStationConnectionStore.setState({
    initialized: false, loading: false, lastError: null,
    controlPlane: 'unknown', lastSuccessAt: null, lastFailureAt: null,
    activeStationPeerId: stationPeerId, activeStationName: displayName,
    bindingPhase: '', bindingError: null, activeRoute: null,
    realtimeConnected: false, realtimeKnown: false,
  });
}

function projectRoute(result: Awaited<ReturnType<typeof api.stationList>>, activeId: string): NetworkRoute | null {
  const entry = result.entries?.find(row => row.station_peer_id === activeId);
  const route = entry?.routes?.find(row => row.route_id === result.binding?.active_route_id);
  if (!route) return null;
  try {
    const url = new URL(route.endpoint_origin);
    if (!['http:', 'https:'].includes(url.protocol)) return null;
    return {
      kind: route.route_type, origin: url.origin,
      lastVerifiedAt: route.last_verified_at || null,
      lastSuccessAt: route.last_success_at || null,
    };
  } catch {
    return null;
  }
}

export const useStationConnectionStore = createDesktopStore<StationConnectionState>(
  'stationConnection',
  (set, get) => ({
    initialized: false,
    loading: false,
    lastError: null,
    controlPlane: 'unknown',
    lastSuccessAt: null,
    lastFailureAt: null,
    activeStationPeerId: '',
    activeStationName: '',
    bindingPhase: '',
    bindingError: null,
    activeRoute: null,
    realtimeConnected: false,
    realtimeKnown: false,

    refresh: () => {
      const scope = currentScope();
      if (hydration?.scope === scope) return hydration.promise;
      set({ loading: true });
      const promise = (async () => { try {
        const result = await api.stationList();
        if (scope !== currentScope()) return;
        const activeId = result.active_station_peer_id?.trim()
          || result.binding?.station_peer_id?.trim()
          || '';
        // A current-scope read also recovers missed identity events. The
        // generation fence above rejects reads started before a known switch.
        const identityChanged = activeId !== get().activeStationPeerId;
        const activeEntry = (result.entries ?? []).find(
          (entry) => entry.station_peer_id === activeId,
        );
        set({
          initialized: true,
          lastError: null,
          controlPlane: 'reachable',
          lastSuccessAt: Date.now(),
          activeStationPeerId: activeId,
          activeStationName: humanStationName(activeEntry?.display_name),
          bindingPhase: result.binding?.phase ?? '',
          bindingError: result.binding?.error?.message || null,
          activeRoute: projectRoute(result, activeId),
          ...(identityChanged ? { realtimeConnected: false, realtimeKnown: false } : {}),
        });
      } catch (error) {
        if (scope !== currentScope()) return;
        log.warn('stationConnection', 'station list hydration failed', { error });
        set({
          lastError: error instanceof Error ? error.message : String(error),
          controlPlane: 'unreachable',
          lastFailureAt: Date.now(),
        });
      } finally {
        if (scope === currentScope()) set({ loading: false });
      } })().finally(() => {
        if (hydration?.promise === promise) hydration = null;
      });
      hydration = { scope, promise };
      return promise;
    },
  }),
);

/**
 * Local-Station slice consumed by the conversation station chip.
 */
export interface LocalStationSlice {
  initialized: boolean;
  peerId: string;
  name: string;
  realtimeConnected: boolean;
}

export function selectLocalStationConnection(state: StationConnectionState): LocalStationSlice {
  return {
    initialized: state.initialized,
    peerId: state.activeStationPeerId,
    name: state.activeStationName,
    realtimeConnected: state.realtimeConnected,
  };
}

/**
 * Subscribe to the local-Station slice consumed by the conversation station
 * chip, using the page-active store selector so hidden pages never fan out.
 *
 * Centralized here because the selector projects a fresh object: zustand v5
 * removed the equality argument on the raw hook, so reading this slice
 * without `shallow` makes the snapshot differ on every render and React
 * aborts with an infinite re-render crash (white window). Call sites must
 * not re-declare the object selector themselves.
 */
export function useLocalStationConnection(): LocalStationSlice {
  return usePageActiveStoreSelector(
    useStationConnectionStore,
    selectLocalStationConnection,
    shallow,
  );
}

let subscribed = false;

/**
 * Wire kernel events into the store and run the first hydration. Safe to call
 * repeatedly; the subscription is process-singleton.
 */
export function initStationConnectionStore(): () => void {
  const refresh = () => {
    void useStationConnectionStore.getState().refresh();
  };
  if (!subscribed) {
    subscribed = true;
    const unsubscribers = [
      eventBus.subscribe(EVENT.STATION_ACTIVE_CHANGED, (payload) => {
        // Reflect the switch immediately, then reconcile the registry entry.
        setStationActive(payload.stationPeerId, humanStationName(payload.displayName));
        refresh();
      }),
      eventBus.subscribe(EVENT.REALTIME_CONNECTION_STATE, (payload) => {
        useStationConnectionStore.setState({ realtimeConnected: Boolean(payload.connected), realtimeKnown: true });
        if (payload.connected) refresh();
      }),
      useSessionStore.subscribe((state, previous) => {
        if (state.sessionEpoch === previous.sessionEpoch && state.stationPeerId === previous.stationPeerId) return;
        resetStationProjection(state.stationPeerId ?? '');
        refresh();
      }),
    ];
    refresh();
    return () => {
      unsubscribers.forEach((unsubscribe) => unsubscribe());
      subscribed = false;
      resetStationProjection();
    };
  }
  return () => {};
}

function setStationActive(stationPeerId: string, displayName: string): void {
  if (useStationConnectionStore.getState().activeStationPeerId !== stationPeerId) {
    resetStationProjection(stationPeerId, displayName);
  } else if (displayName) {
    useStationConnectionStore.setState({ activeStationName: displayName });
  }
}
