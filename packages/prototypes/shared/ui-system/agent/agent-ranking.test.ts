import { describe, expect, it } from 'vitest';
import type { AgentRecord } from './types';
import { rankAgents, touchAgentUsage } from './agent-ranking';

function agent(partial: Partial<AgentRecord> & Pick<AgentRecord, 'id' | 'name'>): AgentRecord {
  return {
    description: '', avatarMode: 'initial', avatarValue: '', status: 'active', topicCount: 0, ...partial,
  };
}

describe('rankAgents', () => {
  it('puts 小派 (systemOwned) first even when another agent is pinned/recent', () => {
    const ordered = rankAgents([
      agent({ id: 'a', name: 'reviewer', pinned: true, lastUsedAt: 9000 }),
      agent({ id: 'peer', name: '小派', systemOwned: true, pinned: true, lastUsedAt: 1000 }),
    ]);
    expect(ordered.map(a => a.id)).toEqual(['peer', 'a']);
  });

  it('orders non-Peer agents by pinned then most recent usage', () => {
    const ordered = rankAgents([
      agent({ id: 'old-pinned', name: 'pinned-old', pinned: true, lastUsedAt: 100 }),
      agent({ id: 'recent', name: 'recent', lastUsedAt: 5000 }),
      agent({ id: 'pinned-new', name: 'pinned-new', pinned: true, lastUsedAt: 2000 }),
      agent({ id: 'stale', name: 'stale', lastUsedAt: 1 }),
    ]);
    expect(ordered.map(a => a.id)).toEqual(['pinned-new', 'old-pinned', 'recent', 'stale']);
  });

  it('does not mutate the input and is stable for equal timestamps', () => {
    const input = [agent({ id: 'b', name: 'b' }), agent({ id: 'a', name: 'a' })];
    const snapshot = input.map(a => a.id);
    const out = rankAgents(input);
    expect(input.map(a => a.id)).toEqual(snapshot);
    expect(out.map(a => a.id)).toEqual(['a', 'b']);
  });
});

describe('touchAgentUsage', () => {
  it('updates only the chosen agent recency', () => {
    const next = touchAgentUsage(
      [agent({ id: 'a', name: 'a', lastUsedAt: 1 }), agent({ id: 'b', name: 'b', lastUsedAt: 2 })],
      'b',
      1234,
    );
    expect(next[0].lastUsedAt).toBe(1);
    expect(next[1].lastUsedAt).toBe(1234);
  });
});
