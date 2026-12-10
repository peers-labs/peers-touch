import { create } from '@bufbuild/protobuf';
import { describe, expect, it } from 'vitest';
import { ConversationSchema } from '../gen/proto/domain/agent/agent_pb';
import { completeAgentTaskOrder, originalAgentTaskOrder } from './agentTaskPlacement';

const row = (id: string, order: number, status = 'active', pinned = false) => create(ConversationSchema, {
  conversationId: id, status, meta: { pinned: String(pinned), sort_order: String(order) },
});
describe('original Conversation reader placement', () => {
  it('appends a moved member after original positioned and inherited members', () => {
    const positioned = row('positioned', 0, 'active', true);
    const inherited = row('inherited', 0, 'active', true);
    delete inherited.meta.sort_order;
    const moved = row('moved', 0, 'active', true);
    moved.meta.sort_order = 'append:1000';
    const later = row('later', 0, 'active', true);
    later.meta.sort_order = 'append:2000';
    expect(originalAgentTaskOrder([later, moved, inherited, positioned]).pinned)
      .toEqual(['positioned', 'inherited', 'moved', 'later']);
  });
  it('keeps archived slots and rejects filtered, duplicate, missing and cross-partition inputs', () => {
    const rows = [row('a', 0), row('archived', 1, 'archived'), row('b', 2), row('p', 0, 'active', true)];
    expect(completeAgentTaskOrder(rows, 'unpinned', ['b', 'a'])).toEqual(['b', 'archived', 'a']);
    for (const ids of [['a'], ['a', 'a'], ['a', 'p'], ['b', 'missing']]) {
      expect(() => completeAgentTaskOrder(rows, 'unpinned', ids)).toThrow('incompleteTaskOrder');
    }
  });
  it('uses original pin and position after restart; later replies do not change order', () => {
    const rows = [row('b', 1), row('p', 0, 'active', true), row('a', 0), row('gone', 2, 'deleted')];
    const expected = { pinned: ['p'], unpinned: ['a', 'b'] };
    expect(originalAgentTaskOrder(rows)).toEqual(expected);
    rows[0].updatedAt = { $typeName: 'google.protobuf.Timestamp', seconds: 9_999_999_999n, nanos: 0 };
    expect(originalAgentTaskOrder(rows)).toEqual(expected);
    rows[2].status = 'archived';
    expect(originalAgentTaskOrder(rows)).toEqual(expected);
    rows[2].status = 'active';
    expect(originalAgentTaskOrder(rows)).toEqual(expected);
  });
});
