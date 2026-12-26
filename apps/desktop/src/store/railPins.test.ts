// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';

import {
  getRailPins,
  isRailPinned,
  railPinHue,
  removeRailPin,
  toggleRailPin,
} from './railPins';

const DASHBOARD = { id: 'station.dashboard', name: 'Dashboard', label: 'D', hue: 212 };

beforeEach(() => {
  window.localStorage.clear();
  // Reset the module cache by re-importing is not trivial; clear via remove.
  for (const pin of getRailPins()) removeRailPin(pin.id);
});

describe('railPins store', () => {
  it('toggles a pin on and off and persists it', () => {
    expect(isRailPinned(DASHBOARD.id)).toBe(false);
    expect(toggleRailPin(DASHBOARD)).toBe(true);
    expect(isRailPinned(DASHBOARD.id)).toBe(true);
    expect(getRailPins().map((p) => p.id)).toEqual(['station.dashboard']);
    expect(window.localStorage.getItem('pt.desktop.rail.pins.v1')).toContain('station.dashboard');

    expect(toggleRailPin(DASHBOARD)).toBe(false);
    expect(isRailPinned(DASHBOARD.id)).toBe(false);
    expect(getRailPins()).toEqual([]);
  });

  it('keeps order and removes a single pin', () => {
    toggleRailPin({ ...DASHBOARD, id: 'a' });
    toggleRailPin({ ...DASHBOARD, id: 'b' });
    expect(getRailPins().map((p) => p.id)).toEqual(['a', 'b']);
    removeRailPin('a');
    expect(getRailPins().map((p) => p.id)).toEqual(['b']);
  });

  it('derives a stable hue per id', () => {
    expect(railPinHue('station.dashboard')).toBe(railPinHue('station.dashboard'));
    expect(railPinHue('a')).toBeGreaterThanOrEqual(0);
    expect(railPinHue('a')).toBeLessThan(360);
  });
});
