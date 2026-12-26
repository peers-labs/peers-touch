import { useEffect, useRef } from 'react';
import { ensureDevStationActive } from '../../services/stationCandidates';

/**
 * Development-only Profile-channel activation for the unified login surface.
 * The candidate service already guarantees idempotence and never auto-selects
 * packaged/injected/xconfig tiers; this hook only mounts that convenience on
 * the new auth page and refreshes the registry after activation.
 */
export function useDevStationAutoActivation(
  hydrated: boolean,
  loadStations: () => Promise<void> | void,
) {
  const attempted = useRef(false);
  useEffect(() => {
    if (!import.meta.env.DEV || !hydrated || attempted.current) return;
    attempted.current = true;
    let cancelled = false;
    void ensureDevStationActive()
      .then(outcome => {
        if (!cancelled && outcome === 'activated') void loadStations();
      })
      .catch(() => { /* non-blocking: the catalog remains available */ });
    return () => { cancelled = true; };
  }, [hydrated, loadStations]);
}
