import { describe, expect, it } from 'vitest';
import {
  applyAgentOrder,
  applyKeyOrder,
  flattenTopicTree,
  moveId,
} from './rail-order';

describe('moveId', () => {
  it('moves active id over target and keeps others stable', () => {
    expect(moveId(['a', 'b', 'c'], 'a', 'c')).toEqual(['b', 'c', 'a']);
    expect(moveId(['a', 'b', 'c'], 'c', 'a')).toEqual(['c', 'a', 'b']);
  });
  it('is a no-op for same or unknown ids', () => {
    expect(moveId(['a', 'b'], 'a', 'a')).toEqual(['a', 'b']);
    expect(moveId(['a', 'b'], 'x', 'a')).toEqual(['a', 'b']);
  });
});

describe('applyKeyOrder', () => {
  const items = [{ key: 'a' }, { key: 'b' }, { key: 'c' }, { key: 'd' }];
  it('orders known keys and appends new keys canonically', () => {
    expect(applyKeyOrder(items, ['c', 'a']).map(i => i.key)).toEqual(['c', 'a', 'b', 'd']);
  });
  it('returns a copy when no manual order', () => {
    expect(applyKeyOrder(items, undefined)).toEqual(items);
  });
});

describe('applyAgentOrder', () => {
  const agents = [{ id: 'peer' }, { id: 'a' }, { id: 'b' }];
  it('applies manual agent order with leftovers appended', () => {
    expect(applyAgentOrder(agents, ['b', 'peer']).map(a => a.id)).toEqual(['b', 'peer', 'a']);
  });
  it('pins system-owned agents first and ignores them in manual order', () => {
    const systemAgents = [
      { id: 'peer', systemOwned: true },
      { id: 'a' },
      { id: 'b' },
    ];
    expect(applyAgentOrder(systemAgents, ['b', 'a', 'peer']).map(a => a.id)).toEqual([
      'peer',
      'b',
      'a',
    ]);
    expect(applyAgentOrder(systemAgents, undefined).map(a => a.id)).toEqual(['peer', 'a', 'b']);
  });
});

describe('flattenTopicTree', () => {
  const items = [
    { key: 'topic:p', parentId: undefined },
    { key: 'topic:c1', parentId: 'p' },
    { key: 'task:t', parentId: undefined },
    { key: 'topic:c2', parentId: 'p' },
    { key: 'topic:orphan', parentId: 'missing' },
  ];
  it('places children under parent with depth and flags', () => {
    const rows = flattenTopicTree(items);
    expect(rows.map(r => r.item.key)).toEqual(['topic:p', 'topic:c1', 'topic:c2', 'task:t', 'topic:orphan']);
    const parent = rows[0];
    expect(parent.depth).toBe(0);
    expect(parent.hasChildren).toBe(true);
    expect(rows[1].depth).toBe(1);
    expect(rows[1].isChild).toBe(true);
    expect(rows[3].depth).toBe(0);
  });
  it('hides descendants when parent collapsed', () => {
    const rows = flattenTopicTree(items, new Set(['topic:p']));
    expect(rows.map(r => r.item.key)).toEqual(['topic:p', 'task:t', 'topic:orphan']);
  });
});
