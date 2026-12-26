import type { StationListResponse } from './desktop_api';

/**
 * Legacy sentinel id for the retired Station-hosted dashboard web card.
 * The dashboard is now delivered as the `peers.dashboard` Lynx applet (PR
 * #103/#104) and projected as a normal installed record. This constant remains
 * only so restored `applet:station.dashboard` hashes and the intrinsic market's
 * legacy alias set keep type-safe references; nothing launches a URL surface.
 */
export const STATION_DASHBOARD_APPLET_ID = 'station.dashboard';

/**
 * The Station `/dashboard` web SPA was retired with the applet-only dashboard
 * migration, so there is no resolvable embedded URL. Always return null: the
 * intrinsic market therefore hides the synthetic URL tile and the real
 * `peers.dashboard` Lynx card is projected from installed records.
 */
export function resolveStationDashboardUrl(_registry: StationListResponse): string | null {
  return null;
}
