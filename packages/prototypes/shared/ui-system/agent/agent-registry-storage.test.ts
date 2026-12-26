import { describe, expect, it } from 'vitest';
import type { AgentRecord } from './types';
import { AGENT_REGISTRY_STORAGE_KEY, restoreAgents } from './agent-registry-storage';

function seed(): AgentRecord[] {
  return [
    {
      id: 'agent-assistant', name: '小派', description: '', avatarMode: 'initial', avatarValue: 'P',
      status: 'active', topicCount: 0, systemOwned: true, pinned: true,
    },
    {
      id: 'agent-reviewer', name: 'review-bot', description: '', avatarMode: 'initial', avatarValue: 'V',
      status: 'active', topicCount: 1,
    },
  ];
}

describe('restoreAgents', () => {
  it('falls back to seed when nothing is stored', () => {
    expect(restoreAgents(null, seed()).map(a => a.id)).toEqual(['agent-assistant', 'agent-reviewer']);
  });

  it('restores a valid pinned snapshot', () => {
    const stored = JSON.stringify([
      { ...seed()[1], pinned: true },
      { ...seed()[0] },
    ]);
    const restored = restoreAgents(stored, seed());
    expect(restored.find(a => a.id === 'agent-reviewer')?.pinned).toBe(true);
  });

  it('falls back to seed on corrupt JSON or non-array', () => {
    expect(restoreAgents('{not json', seed())).toHaveLength(2);
    expect(restoreAgents('{"nope":true}', seed())).toHaveLength(2);
    expect(restoreAgents('[]', seed())).toHaveLength(2);
  });

  it('drops malformed entries but keeps valid ones', () => {
    const stored = JSON.stringify([
      { id: 'agent-reviewer', name: 'review-bot' },
      { id: '', name: 'ghost' },
      { name: 'no-id' },
      'nope',
    ]);
    const restored = restoreAgents(stored, seed());
    expect(restored.map(a => a.id)).toContain('agent-reviewer');
    expect(restored.map(a => a.id)).not.toContain('');
  });

  it('re-adds a missing system-owned Peer even if the snapshot dropped it', () => {
    const stored = JSON.stringify([{ id: 'agent-reviewer', name: 'review-bot' }]);
    const restored = restoreAgents(stored, seed());
    expect(restored.some(a => a.id === 'agent-assistant' && a.systemOwned)).toBe(true);
  });

  it('uses the versioned storage key', () => {
    expect(AGENT_REGISTRY_STORAGE_KEY).toMatch(/^peers\.ui-system\.agent\.registry\.\d+$/);
  });
});
