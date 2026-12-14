// @ts-nocheck -- Vitest is supplied by the repository test runner.

import { describe, expect, it } from 'vitest';

import {
  PULL_REFRESH_THRESHOLD,
  resistPullDistance,
} from './MomentsPullToRefresh';

describe('resistPullDistance', () => {
  it('returns zero for upward or non-finite deltas', () => {
    expect(resistPullDistance(-20)).toBe(0);
    expect(resistPullDistance(0)).toBe(0);
    expect(resistPullDistance(Number.NaN)).toBe(0);
  });

  it('applies resistance to a positive pull', () => {
    expect(resistPullDistance(100)).toBeCloseTo(45, 5);
  });

  it('caps the visible distance', () => {
    expect(resistPullDistance(1000)).toBe(76);
  });

  it('reaches the refresh threshold well before the cap', () => {
    // 130px of finger travel * 0.45 = 58.5px, just past the 56px threshold.
    expect(resistPullDistance(130)).toBeGreaterThan(PULL_REFRESH_THRESHOLD);
    expect(resistPullDistance(60)).toBeLessThan(PULL_REFRESH_THRESHOLD);
  });
});
