import { createAgentChatCache, type AgentChatCache, type AgentMessageWindowCursor, type CachedAgentConversation, type CachedAgentMessage } from '@peers-touch/client-chat-core';
import { createDesktopClientStorageRuntime } from './desktopClientStorage';
import { api, type AgentAttachmentRefInput } from '../services/desktop_api';
import { useSessionStore } from '../store/session';

let cacheInstance: AgentChatCache | null = null;
let cacheScope = '';

export function getDesktopAgentChatCache(): AgentChatCache {
  // The chat Store retains this port before authentication. Resolve its
  // original scoped owner at invocation, never during module initialization.
  return {
  listConversations: id => inSession(cache => cache.listConversations(id)),
  getMessages: id => inSession(cache => cache.getMessages(id)),
  getTurnEvents: id => inSession(cache => cache.getTurnEvents(id)),
  syncConversation: id => inSession(cache => cache.syncConversation(id)),
  refreshConversation: id => inSession(cache => cache.refreshConversation(id)),
  upsertMessage: message => inSession(cache => cache.upsertMessage(message)),
  clearConversation: id => inSession(cache => cache.clearConversation(id)),
  getMessageWindow: id => inSession(cache => cache.getMessageWindow!(id)),
  loadMessageWindow: (id, direction) => inSession(cache => cache.loadMessageWindow!(id, direction)),
  locateMessageWindow: (id, messageId, seq, beforeCommit) =>
    inSession(cache => cache.locateMessageWindow!(id, messageId, seq, beforeCommit)),
  restoreFullConversation: id => inSession(cache => cache.restoreFullConversation!(id)),
  };
}

async function inSession<T>(operation: (cache: AgentChatCache) => Promise<T>): Promise<T> {
  const session = useSessionStore.getState();
  const actor = session.currentUser?.actorPtid, station = session.stationPeerId;
  if (!session.authenticated || !actor || !station) throw new Error('search.error.resourceUnavailable');
  const epoch = session.sessionEpoch;
  const cache = scopedCache(actor, station);
  const result = await operation(cache);
  const current = useSessionStore.getState();
  if (!current.authenticated || current.sessionEpoch !== epoch
    || current.currentUser?.actorPtid !== actor || current.stationPeerId !== station) {
    throw new Error('search.error.resourceUnavailable');
  }
  return result;
}

function scopedCache(actor: string, station: string): AgentChatCache {
  const key = JSON.stringify([station, actor]);
  if (cacheInstance && cacheScope === key) return cacheInstance;
  const assertIdentity = () => {
    const current = useSessionStore.getState();
    if (!current.authenticated || current.currentUser?.actorPtid !== actor || current.stationPeerId !== station) {
      throw new Error('search.error.resourceUnavailable');
    }
  };
  const runtime = createDesktopClientStorageRuntime({ stationPeerId: station, ptid: actor });
  cacheInstance = createAgentChatCache({
    conversationRepo: runtime.repositories.agentConversations as never,
    messageRepo: runtime.repositories.agentMessages as never,
    turnEventRepo: runtime.repositories.agentTurnEvents as never,
    cursorRepo: runtime.repositories.agentCursor,
    fetcher: {
      async listConversations(agentId: string) {
        assertIdentity();
        const conversations = await api.listAgentConversations(agentId, { pageSize: 200 });
        assertIdentity();
        if (conversations.some(conversation => conversation.ptid !== actor)) throw new Error('search.error.resourceUnavailable');
        return { conversations: conversations.map(toCachedConversation) };
      },
      async listMessages(conversationId: string, afterSeq: number) {
        assertIdentity();
        const result = await api.listAgentConversationMessages({
          conversation_id: conversationId,
          after_seq: afterSeq,
          limit: 200,
        });
        assertIdentity();
        return {
          messages: result.messages.map(toCachedMessage),
          nextCursor: result.next_cursor,
          hasMore: result.has_more,
        };
      },
    },
    messageWindow: {
      pageSize: 100,
      navigationOnly: true,
      includeFirstTurnRequest: true,
      cursorRepo: runtime.kernel.repository<AgentMessageWindowCursor>('agent.cursor'),
      async listPage(conversationId, input) {
        assertIdentity();
        const result = await api.listAgentConversationMessages({
          conversation_id: conversationId, before_seq: input.beforeSeq,
          after_seq: input.afterSeq, limit: input.limit,
        });
        assertIdentity();
        return { messages: result.messages.map(toCachedMessage), nextCursor: result.next_cursor, hasMore: result.has_more };
      },
    },
  });
  cacheScope = key;
  return cacheInstance;
}

function toCachedConversation(conversation: {
  conversation_id: string;
  agent_id: string;
  ptid: string;
  title: string;
  description?: string;
  provider_id?: string;
  model_name?: string;
  status: string;
  parent_id?: string;
  active_branch_message_id: string;
  queued_turn_count: number;
  version: number;
  created_at: string;
  updated_at: string;
}): CachedAgentConversation {
  return {
    conversationId: conversation.conversation_id,
    agentId: conversation.agent_id,
    ptid: conversation.ptid,
    title: conversation.title,
    description: conversation.description,
    providerId: conversation.provider_id,
    modelName: conversation.model_name,
    status: conversation.status,
    parentId: conversation.parent_id,
    activeBranchMessageId: conversation.active_branch_message_id,
    queuedTurnCount: conversation.queued_turn_count,
    version: conversation.version,
    createdAt: conversation.created_at,
    updatedAt: conversation.updated_at,
  };
}

export function toCachedMessage(message: {
  message_id: string;
  conversation_id: string;
  turn_id?: string;
  model_name?: string;
  role: 'system' | 'user' | 'assistant' | 'tool';
  status: string;
  content: string;
  seq: number;
  branch_id?: string;
  replaces_message_id?: string;
  reasoning_json?: string;
  tool_calls_json?: string;
  metadata_json?: string;
  error_json?: string;
  attachments?: AgentAttachmentRefInput[];
  created_at: string;
  updated_at: string;
}): CachedAgentMessage {
  return {
    messageId: message.message_id,
    conversationId: message.conversation_id,
    turnId: message.turn_id,
    modelName: message.model_name,
    role: message.role,
    status: message.status,
    content: message.content,
    seq: message.seq,
    branchId: message.branch_id,
    replacesMessageId: message.replaces_message_id,
    reasoningJson: message.reasoning_json,
    toolCallsJson: message.tool_calls_json,
    metadataJson: message.metadata_json,
    errorJson: message.error_json,
    attachments: message.attachments?.map((attachment) => ({
      attachmentId: attachment.attachment_id,
      objectRef: attachment.object_ref,
      mimeType: attachment.mime_type,
      sizeBytes: attachment.size_bytes,
      checksum: attachment.checksum,
      filename: attachment.filename,
      authorizationScope: attachment.authorization_scope,
      expiresAt: attachment.expires_at,
      extractedContentRef: attachment.extracted_content_ref,
      sourceJson: attachment.source ? JSON.stringify(attachment.source) : undefined,
    })),
    reconciliationSource: 'station-list',
    createdAt: message.created_at,
    updatedAt: message.updated_at,
  };
}
