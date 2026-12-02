import { describe, expect, it } from 'vitest';
import { deriveLayout } from './hooks';
import {
  CONVERSATION_FLOOR_WIDTH, ROSTER_WIDTH, ROSTER_COLLAPSED_WIDTH,
  TOPIC_WIDTH, TOPIC_COLLAPSED_WIDTH,
} from './types';
import { resolveWorkbenchGeometry } from './workbench/useWorkbench';

describe('left-rail layout with independent workbench overlay', () => {
  it('keeps both left rails open when the reading floor holds', () => {
    const layout = deriveLayout(1000, true, true);
    expect(layout.agentRail).toBe('expanded');
    expect(layout.topicRail).toBe('expanded');
    expect(layout.workbenchVisible).toBe(true);
  });

  it('left rails yield to the reading floor without counting overlay width', () => {
    const layout = deriveLayout(700, true, true);
    expect(layout.agentRail).toBe('expanded');
    expect(layout.topicRail).toBe('collapsed');
    expect(700 - ROSTER_WIDTH - TOPIC_COLLAPSED_WIDTH).toBeGreaterThanOrEqual(CONVERSATION_FLOOR_WIDTH);
    const overlay = resolveWorkbenchGeometry(1200, 700 - ROSTER_WIDTH - TOPIC_COLLAPSED_WIDTH);
    expect(overlay.fullyCovering).toBe(true);
    expect(deriveLayout(700, true, true)).toEqual(layout);
  });

  it('retains the compact left-rail floor at small desktop widths', () => {
    const layout = deriveLayout(560, true, true);
    expect(layout.agentRail).toBe('collapsed');
    expect(layout.topicRail).toBe('collapsed');
    expect(560 - ROSTER_COLLAPSED_WIDTH - TOPIC_COLLAPSED_WIDTH).toBeGreaterThanOrEqual(CONVERSATION_FLOOR_WIDTH);
  });

  it('ultra-narrow hides desktop rails while keeping the workbench reachable', () => {
    const layout = deriveLayout(390, true, true);
    expect(layout.agentRail).toBe('hidden');
    expect(layout.topicRail).toBe('hidden');
    expect(layout.workbenchVisible).toBe(true);
  });
});

describe('bounded overlay size', () => {
  it('can grow beyond 560px up to the complete conversation region', () => {
    expect(resolveWorkbenchGeometry(1200, 1400)).toMatchObject({ size: 1200, maximum: 1400, fullyCovering: false });
    expect(resolveWorkbenchGeometry(1600, 1400)).toMatchObject({ size: 1400, fullyCovering: true });
  });

  it('can shrink back and restore preferred width after a temporary narrower host', () => {
    expect(resolveWorkbenchGeometry(1200, 800).size).toBe(800);
    expect(resolveWorkbenchGeometry(1200, 1400).size).toBe(1200);
    expect(resolveWorkbenchGeometry(300, 1400)).toMatchObject({ size: 300, fullyCovering: false });
  });

  it('bounds a host narrower than the normal minimum without overflowing it', () => {
    expect(resolveWorkbenchGeometry(420, 200)).toEqual({ size: 200, minimum: 200, maximum: 200, fullyCovering: true });
    expect(resolveWorkbenchGeometry(420, 0)).toEqual({ size: 0, minimum: 0, maximum: 0, fullyCovering: false });
  });
});
