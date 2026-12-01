import { describe, expect, it } from 'vitest';

import type { StationEntry, StationListResponse } from './desktop_api';
import { resolveStationDashboardUrl } from './stationDashboard';

function registry(): StationListResponse {
  const station: StationEntry = {
    station_peer_id: 'bound-station',
    pinned_host_public_key: [],
    active_route_id: 'direct',
    route_revision: 1,
    lifecycle_generation: 1,
    created_at: '',
    updated_at: '',
    routes: [{
      route_id: 'direct',
      route_type: 'direct',
      transport: 'http',
      endpoint_origin: 'http://10.0.0.5:18280',
      route_generation: 1,
      last_verified_at: '',
      health: 'available',
    }],
  };
  return {
    entries: [station],
    active_station_peer_id: station.station_peer_id,
    binding: {
      phase: 'bound',
      station_peer_id: station.station_peer_id,
      active_route_id: 'direct',
      route_revision: 1,
      lifecycle_generation: 1,
    },
  };
}

describe('credential Dashboard destination', () => {
  it('opens the AI page of the bound Station, without URL query data', () => {
    const current = registry();
    current.entries[0].routes[0].endpoint_origin = 'https://station.example/?token=private#unused';
    expect(resolveStationDashboardUrl(current)).toBe('https://station.example/dashboard/#ai');
    expect(resolveStationDashboardUrl(registry())).toBe('http://10.0.0.5:18280/dashboard/#ai');
  });

  it('does not use another Station when the binding is changing', () => {
    const current = registry();
    current.binding.phase = 'switching';
    expect(resolveStationDashboardUrl(current)).toBeNull();
    current.binding.phase = 'bound';
    current.active_station_peer_id = 'other-station';
    expect(resolveStationDashboardUrl(current)).toBeNull();
  });

  it('never opens a relay host or substitutes an inactive route', () => {
    const current = registry();
    current.entries[0].routes.push({
      ...current.entries[0].routes[0],
      route_id: 'relay',
      route_type: 'relay',
      endpoint_origin: 'https://relay.example',
    });
    current.binding.active_route_id = 'relay';
    expect(resolveStationDashboardUrl(current)).toBeNull();
    current.binding.active_route_id = 'removed';
    expect(resolveStationDashboardUrl(current)).toBeNull();
  });

  it.each(['unavailable', 'revoked'] as const)('rejects a %s route', (health) => {
    const current = registry();
    current.entries[0].routes[0].health = health;
    expect(resolveStationDashboardUrl(current)).toBeNull();
  });

  it.each(['javascript:alert(1)', 'file:///tmp/dashboard', 'https://admin:secret@station.example', 'invalid'])(
    'does not pass a non-browser or credential-bearing endpoint to the OS: %s', (endpoint) => {
      const current = registry();
      current.entries[0].routes[0].endpoint_origin = endpoint;
      expect(resolveStationDashboardUrl(current)).toBeNull();
    },
  );
});
