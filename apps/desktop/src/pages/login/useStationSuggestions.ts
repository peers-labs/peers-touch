import { useEffect, useState, useSyncExternalStore } from 'react';
import { loadStationCandidateCatalog, type StationCandidate } from '../../services/stationCandidates';
import { getXConfigProjection, subscribeXConfigProjection } from '../../services/xConfig';

/** Auth consumes the existing candidate-catalog owner; it never discovers or saves here. */
export function useStationSuggestions(registryRevision: string) {
  const projection = useSyncExternalStore(subscribeXConfigProjection, getXConfigProjection, getXConfigProjection);
  const [suggestions, setSuggestions] = useState<StationCandidate[]>([]);
  const [error, setError] = useState<string>();
  useEffect(() => {
    let current = true;
    void loadStationCandidateCatalog().then(catalog => {
      if (!current) return;
      setSuggestions(catalog.suggestions);
      setError(undefined);
    }).catch(failure => {
      if (!current) return;
      setSuggestions([]);
      setError(failure instanceof Error ? failure.message : String(failure));
    });
    return () => { current = false; };
  }, [projection, registryRevision]);
  return { suggestions, error };
}
