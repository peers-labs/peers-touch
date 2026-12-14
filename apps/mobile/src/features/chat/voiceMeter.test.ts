import { describe, expect, it } from 'vitest';

import { computeWaveLevels } from './voiceMeter';

describe('computeWaveLevels', () => {
  it('returns one level per bar in [0,1]', () => {
    const data = new Uint8Array(64).fill(128);
    const levels = computeWaveLevels(data, 12);
    expect(levels).toHaveLength(12);
    for (const level of levels) {
      expect(level).toBeGreaterThanOrEqual(0);
      expect(level).toBeLessThanOrEqual(1);
    }
  });

  it('treats center (silence) as ~0 after noise gate', () => {
    const data = new Uint8Array(128).fill(128);
    const levels = computeWaveLevels(data, 8);
    expect(levels.every((l) => l === 0)).toBe(true);
  });

  it('raises bars for loud samples', () => {
    const data = new Uint8Array(128);
    for (let i = 0; i < data.length; i += 1) {
      data[i] = i % 2 === 0 ? 255 : 1; // full swing
    }
    const levels = computeWaveLevels(data, 8);
    expect(Math.max(...levels)).toBeGreaterThan(0.5);
  });

  it('handles empty input and zero bars safely', () => {
    expect(computeWaveLevels(new Uint8Array(0), 4)).toEqual([0, 0, 0, 0]);
    expect(computeWaveLevels(new Uint8Array(16), 0)).toEqual([]);
  });
});
