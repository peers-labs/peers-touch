import { timestampMs } from '@bufbuild/protobuf/wkt';
import { compareAgentTaskPlacement } from '@peers-touch/client-chat-core';
import type { Conversation } from '../gen/proto/domain/agent/agent_pb';

export function originalAgentTaskOrder(conversations: readonly Conversation[]) {
  const order = (pinned: boolean) => conversations.filter(item => item.status !== 'deleted'
    && (item.meta.pinned === 'true') === pinned).sort((a, b) => compareAgentTaskPlacement(
      { id: a.conversationId, sortOrder: a.meta.sort_order, createdAt: a.createdAt ? timestampMs(a.createdAt) : 0 },
      { id: b.conversationId, sortOrder: b.meta.sort_order, createdAt: b.createdAt ? timestampMs(b.createdAt) : 0 },
    )).map(item => item.conversationId);
  return { pinned: order(true), unpinned: order(false) };
}

/** Visible active members replace only their original slots; archived members
 * keep theirs. A filtered, duplicate or stale partition cannot become a write. */
export function completeAgentTaskOrder(
  conversations: readonly Conversation[], region: 'pinned' | 'unpinned', ids: string[],
): string[] {
  const order = originalAgentTaskOrder(conversations)[region];
  const active = new Set(conversations.filter(item => item.status === 'active'
    && (item.meta.pinned === 'true') === (region === 'pinned')).map(item => item.conversationId));
  if (!ids.length || ids.length !== active.size || new Set(ids).size !== ids.length || ids.some(id => !active.has(id))) {
    throw new Error('mobile.agent.incompleteTaskOrder');
  }
  let index = 0;
  return order.map(id => active.has(id) ? ids[index++] : id);
}
