import type { AgentChatCache, CachedAgentMessage } from '@peers-touch/client-chat-core';

export function findAgentReadingMessage(messages: readonly CachedAgentMessage[], turnId: string, messageId?: string) {
  const message = messageId ? messages.find(item => item.messageId === messageId
    && ['user', 'assistant'].includes(item.role) && (!item.turnId || item.turnId === turnId))
    : messages.find(item => item.turnId === turnId && item.role === 'user');
  if ((messageId || turnId) && !message) throw new Error('mobile.agent.readPositionMissing');
  return message;
}

export async function findAgentHistoryWindow(
  cache: AgentChatCache,
  conversationId: string,
  current: () => boolean,
  anchor: { turnId?: string; messageId?: string; seq?: number },
) {
  if (!cache.loadMessageWindow) return undefined;
  if (anchor.messageId && anchor.seq !== undefined) {
    if (!cache.locateMessageWindow) throw new Error('mobile.agent.historyPagingUnavailable');
    return cache.locateMessageWindow(conversationId, anchor.messageId, anchor.seq);
  }
  if (!anchor.turnId && !anchor.messageId) return undefined;
  const matches = (message: CachedAgentMessage) => anchor.turnId
    ? message.turnId === anchor.turnId : message.messageId === anchor.messageId;
  let window = await cache.getMessageWindow!(conversationId);
  if (window.messages.some(matches)) return undefined;
  window = await cache.loadMessageWindow(conversationId, 'latest');
  while (current() && !window.messages.some(matches) && window.hasOlder) {
    window = await cache.loadMessageWindow(conversationId, 'older');
  }
  if (!current()) return undefined;
  if (!window.messages.some(matches)) window = await cache.loadMessageWindow(conversationId, 'latest');
  return window;
}
