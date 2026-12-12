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

describe('peer-locked layout (roster hidden)', () => {
  it('does not reserve or mutually exclude the roster for the topic rail', () => {
    // At 850px the dual-rail narrow rule collapses topics because the roster
    // is open. A peer-locked surface has no roster, so topics keep the width.
    const dual = deriveLayout(850, true, true);
    expect(dual.topicRail).toBe('collapsed');

    const peer = deriveLayout(850, true, true, { agentRailPresent: false });
    expect(peer.agentRail).toBe('hidden');
    expect(peer.topicRail).toBe('expanded');
  });

  it('keeps the topic rail expanded at a width where the roster budget alone would fold it', () => {
    const peer = deriveLayout(700, true, true, { agentRailPresent: false });
    expect(peer.agentRail).toBe('hidden');
    expect(peer.topicRail).toBe('expanded');
  });

  it('still yields the topic rail to the reading floor when the single rail cannot fit', () => {
    const peer = deriveLayout(600, true, true, { agentRailPresent: false });
    expect(peer.topicRail).toBe('collapsed');
  });

  it('keeps the default contract when the option is omitted', () => {
    expect(deriveLayout(1000, true, true)).toEqual(deriveLayout(1000, true, true, { agentRailPresent: true }));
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
