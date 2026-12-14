import { describe, expect, it } from 'vitest';

import { downscaleImageDimensions } from './avatarAssetRuntime';

describe('downscaleImageDimensions', () => {
  it('returns null when the long edge is already within budget', () => {
    expect(downscaleImageDimensions(1280, 720)).toBeNull();
    expect(downscaleImageDimensions(800, 600, 1280)).toBeNull();
  });

  it('scales oversized images proportionally to the long edge', () => {
    expect(downscaleImageDimensions(4000, 3000, 1280)).toEqual({ width: 1280, height: 960 });
    expect(downscaleImageDimensions(3000, 4000, 1280)).toEqual({ width: 960, height: 1280 });
  });

  it('rejects invalid dimensions', () => {
    expect(downscaleImageDimensions(0, 100)).toBeNull();
    expect(downscaleImageDimensions(Number.NaN, 100)).toBeNull();
  });
});
