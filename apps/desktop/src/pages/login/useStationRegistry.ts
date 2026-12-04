import { useCallback, useEffect, useState } from 'react';
import { api } from '../../services/desktop_api';
import type { StationEntry, StationRouteCandidate } from '../../services/desktop_api';
import { markStationUserChoice } from '../../services/stationDefault';

/** Registry projection; preview discovery is separate and never writes here. */
export function useStationRegistry() {
  const [entries, setEntries] = useState<StationEntry[]>([]);
  const [activeStationPeerId, setActiveStationPeerId] = useState('');
  const [initialStationState, setInitialStationState] =
    useState<'pending' | 'empty' | 'configured'>('pending');
  const [error, setError] = useState('');
  const loadStations = useCallback(async () => {
    let loadedState: 'empty' | 'configured' = 'empty';
    try {
      const result = await api.stationList();
      const nextEntries = result.entries ?? [];
      if (nextEntries.length) loadedState = 'configured';
      setEntries(nextEntries);
      setActiveStationPeerId(result.active_station_peer_id ?? '');
      setError('');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
      throw failure;
    } finally {
      setInitialStationState(current => current === 'pending' ? loadedState : current);
    }
  }, []);
  useEffect(() => { void loadStations().catch(() => {}); }, [loadStations]);

  const selectRoute = useCallback(async (entry: StationEntry, route: StationRouteCandidate) => {
    const result = await api.stationSetActive(entry.station_peer_id, route.route_id);
    markStationUserChoice();
    setActiveStationPeerId(result.active_station_peer_id ?? entry.station_peer_id);
    setEntries(current => current.map(candidate => candidate.station_peer_id === entry.station_peer_id
      ? { ...candidate, active_route_id: result.active_route_id ?? route.route_id,
        route_revision: result.binding.route_revision, lifecycle_generation: result.binding.lifecycle_generation }
      : candidate));
  }, []);
  const handleRemove = useCallback(async (entry: StationEntry) => {
    await api.stationRemove(entry.station_peer_id);
    markStationUserChoice();
    await loadStations();
  }, [loadStations]);
  return {
    hydrated: initialStationState !== 'pending', needsInitialSetup: initialStationState === 'empty',
    entries, hasStation: entries.length > 0, activeStationPeerId, error,
    loadStations, selectRoute, handleRemove,
  };
}
