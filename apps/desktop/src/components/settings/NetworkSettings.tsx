import { useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { shallow } from 'zustand/shallow';
import { NetworkSurface, type NetworkModel } from '@peers-touch/ui-composite/network';
import { useSectionActivity, useSectionActiveStoreSelector } from '../../kernel/SectionActivityContext';
import { usePageActivity } from '../../kernel/PageActivityContext';
import { acquireNetworkObservation } from '../../runtimes/federationRuntime';
import { useStationConnectionStore } from '../../store/stationConnection';
import { useFederationStore } from '../../store/federation';
import { useSessionStore } from '../../store/session';

export function NetworkSettings() {
  const { i18n } = useTranslation('settings');
  const page = usePageActivity();
  const section = useSectionActivity();
  useEffect(() => {
    if (page.active && section.active) return acquireNetworkObservation();
  }, [page.active, section.active]);
  const station = useSectionActiveStoreSelector(useStationConnectionStore, state => ({
    initialized: state.initialized, error: state.lastError,
    peerId: state.activeStationPeerId, name: state.activeStationName,
    bindingPhase: state.bindingPhase, bindingError: state.bindingError,
    route: state.activeRoute, connected: state.realtimeConnected, known: state.realtimeKnown,
  }), shallow);
  const contexts = useSectionActiveStoreSelector(useFederationStore, state => ({
    initialized: state.contextsInitialized, error: state.contextsError, values: state.federations,
  }), shallow);
  const session = useSectionActiveStoreSelector(useSessionStore, state => ({
    epoch: state.sessionEpoch, stationId: state.stationPeerId, actor: state.currentUser?.actorPtid,
  }), shallow);
  const model = useMemo<NetworkModel>(() => ({
    scopeKey: `${session.epoch}:${session.actor ?? ''}:${session.stationId ?? ''}:${station.peerId}`,
    station: {
      initialized: station.initialized, error: station.error,
      value: station.initialized && station.peerId ? {
        peerId: station.peerId, name: station.name,
        bindingPhase: station.bindingPhase, bindingError: station.bindingError, route: station.route,
      } : null,
    },
    realtime: station.known ? station.connected ? 'connected' : 'disconnected' : 'unknown',
    federations: {
      initialized: contexts.initialized, error: contexts.error,
      value: contexts.initialized ? contexts.values.map(context => ({
        id: context.federationId, name: context.name, status: context.status,
      })) : null,
    },
  }), [station, contexts, session]);
  return <NetworkSurface model={model} locale={i18n.resolvedLanguage || i18n.language} />;
}
