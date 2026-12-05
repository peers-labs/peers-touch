// Federation runtime owns the authenticated actor's profile and available
// Federation contexts. Both projections are session-scoped Station truth.

import type { RuntimeDescriptor } from '../kernel/runtime';
import { useFederationStore } from '../store/federation';
import { useStationConnectionStore } from '../store/stationConnection';
import { useSessionStore } from '../store/session';
import { eventBus } from '../kernel/events/bus';
import { EVENT } from '../kernel/events/catalog';
import { log } from '../utils/logger';

let dispose: (() => void) | null = null;
let generation = 0;
let networkObservers = 0;
let scheduleObservation: (() => void) | null = null;

/** View interest only; this runtime remains the sole read/retry owner. */
export function acquireNetworkObservation(): () => void {
  networkObservers++;
  scheduleObservation?.();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    networkObservers = Math.max(0, networkObservers - 1);
    scheduleObservation?.();
  };
}

async function reconcileNetwork(): Promise<void> {
  const scope = generation;
  await useStationConnectionStore.getState().refresh();
  if (scope !== generation || !useSessionStore.getState().authenticated
    || !useStationConnectionStore.getState().activeStationPeerId) return;
  const store = useFederationStore.getState();
  await Promise.allSettled([store.refreshSelf(), store.refreshFederationContexts()]);
}

export const federationRuntime: RuntimeDescriptor = {
  id: 'federation',
  scope: 'session',

  install(): void {
    if (dispose) return;
    const refresh = () => { void reconcileNetwork(); };
    const reset = () => {
      useFederationStore.getState().clearSession();
      refresh();
    };
    let timer: ReturnType<typeof setInterval> | undefined;
    const visibility = () => {
      clearInterval(timer);
      timer = undefined;
      if (typeof document === 'undefined' || document.visibilityState === 'hidden' || !networkObservers) return;
      refresh();
      timer = setInterval(refresh, 30_000);
    };
    const subscriptions = [
      eventBus.subscribe(EVENT.STATION_ACTIVE_CHANGED, refresh),
      eventBus.subscribe(EVENT.REALTIME_CONNECTION_STATE, payload => {
        if (payload.connected) refresh();
      }),
      useSessionStore.subscribe((state, previous) => {
        if (state.sessionEpoch !== previous.sessionEpoch || state.stationPeerId !== previous.stationPeerId) reset();
      }),
      useStationConnectionStore.subscribe((state, previous) => {
        if (state.activeStationPeerId !== previous.activeStationPeerId) reset();
      }),
    ];
    if (typeof document !== 'undefined') {
      scheduleObservation = visibility;
      document.addEventListener('visibilitychange', visibility);
      visibility();
    }
    dispose = () => {
      scheduleObservation = null;
      clearInterval(timer);
      subscriptions.forEach(unsubscribe => unsubscribe());
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', visibility);
    };
    log.debug('federation', 'runtime installed');
  },

  teardown(): void {
    generation++;
    dispose?.();
    dispose = null;
    useFederationStore.getState().clearSession();
    log.debug('federation', 'runtime torn down');
  },

  async bootstrap(actorPtid: string | null): Promise<void> {
    if (!actorPtid) return;
    await reconcileNetwork();
  },

  async reconcile(reason: string): Promise<void> {
    log.debug('federation', 'reconcile', { reason });
    await reconcileNetwork();
  },
};
