import type { StationListResponse } from './desktop_api';

/** A browser cannot use a relay route to reach the Station's admin surface. */
export function resolveStationDashboardUrl(registry: StationListResponse): string | null {
  const binding = registry.binding;
  if (binding.phase !== 'bound' || !binding.station_peer_id
      || binding.station_peer_id !== registry.active_station_peer_id) return null;
  const station = registry.entries.find(
    (entry) => entry.station_peer_id === binding.station_peer_id,
  );
  const route = station?.routes.find(
    (candidate) => candidate.route_id === binding.active_route_id,
  );
  if (!route || route.route_type !== 'direct'
      || (route.health !== 'available' && route.health !== 'degraded')) return null;
  try {
    const endpoint = new URL(route.endpoint_origin);
    if (!['https:', 'http:'].includes(endpoint.protocol)
        || endpoint.username || endpoint.password) return null;
    return new URL('/dashboard/#ai', endpoint.origin).href;
  } catch {
    return null;
  }
}
