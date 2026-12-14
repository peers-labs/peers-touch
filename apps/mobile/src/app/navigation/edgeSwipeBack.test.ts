import { describe, expect, it } from 'vitest';

import {
  EDGE_BACK_COMMIT_DISTANCE,
  shouldCommitEdgeBack,
} from './edgeSwipeBack';

describe('shouldCommitEdgeBack', () => {
  it('commits a deliberate rightward drag past the distance threshold', () => {
    expect(shouldCommitEdgeBack({ dx: EDGE_BACK_COMMIT_DISTANCE, dy: 4, durationMs: 240 })).toBe(true);
  });

  it('commits a short fast fling even below the distance threshold', () => {
    // 30px over 60ms = 0.5 px/ms > 0.4 fling threshold.
    expect(shouldCommitEdgeBack({ dx: 30, dy: 2, durationMs: 60 })).toBe(true);
  });

  it('does not commit a slow short drag', () => {
    expect(shouldCommitEdgeBack({ dx: 30, dy: 2, durationMs: 500 })).toBe(false);
  });

  it('ignores leftward movement and vertical-dominant drags', () => {
    expect(shouldCommitEdgeBack({ dx: -80, dy: 0, durationMs: 120 })).toBe(false);
    expect(shouldCommitEdgeBack({ dx: 40, dy: 60, durationMs: 120 })).toBe(false);
  });

  it('ignores sub-slop movement', () => {
    expect(shouldCommitEdgeBack({ dx: 8, dy: 0, durationMs: 20 })).toBe(false);
  });
});
