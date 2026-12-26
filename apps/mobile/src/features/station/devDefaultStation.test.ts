import { describe, expect, it } from 'vitest';

import { resolveDevDefaultStationUrl } from './devDefaultStation';

describe('resolveDevDefaultStationUrl', () => {
  it('normalizes the dev Profile Station origin', () => {
    expect(
      resolveDevDefaultStationUrl({
        DEV: true,
        VITE_DEFAULT_STATION_URL: 'http://10.37.118.48:18080/',
      }),
    ).toBe('http://10.37.118.48:18080');
  });

  it('ignores the variable in production builds', () => {
    expect(
      resolveDevDefaultStationUrl({
        DEV: false,
        VITE_DEFAULT_STATION_URL: 'http://station.local:18080',
      }),
    ).toBe('');
  });

  it('never auto-provisions under the acceptance harness', () => {
    expect(
      resolveDevDefaultStationUrl({
        DEV: true,
        VITE_DEFAULT_STATION_URL: 'http://station.local:18080',
        VITE_ACCEPTANCE_HARNESS: '1',
      }),
    ).toBe('');
  });

  it('returns empty for missing or invalid origins', () => {
    expect(resolveDevDefaultStationUrl({ DEV: true })).toBe('');
    expect(
      resolveDevDefaultStationUrl({
        DEV: true,
        VITE_DEFAULT_STATION_URL: 'station.local',
      }),
    ).toBe('');
  });
});
