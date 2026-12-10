/**
 * Cross-platform agent chat cache.
 *
 * Station is the single source of truth for agent conversations, messages,
 * turns and thinking. This module is a rebuildable, cursor-based local replica
 * shared by Desktop and Mobile through the `@peers-touch/client-storage`
 * kernel. It contains NO framework, NO Tauri, NO DOM dependency — platforms
 * supply a `PlatformStorageAdapter` and a `StationAgentFetcher`.
 *
 * Invariants:
 *  - The cache is a derived replica. It may be wiped and re-synced from seq 0.
 *  - Message ordering is authoritative by Station `seq` (monotonic per conversation).
 *  - Live streaming continues to flow through the existing SSE/stream path;
 *    the repository simply upserts completed messages by `message_id`/`seq`.
 *  - Active-branch changes require a full refresh because the selected
 *    projection can move behind the incremental cursor.
 *  - Conversation writes are serialized so an older refresh cannot commit
 *    after a newer user action.
 *  - A failed sync never blanks already-cached history.
 */

import type { DomainCacheRepository } from '@peers-touch/client-storage';

export type AgentRole = 'system' | 'user' | 'assistant' | 'tool';

export interface CachedAgentAttachment {
  readonly attachmentId: string;
  readonly objectRef: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly checksum: string;
  readonly filename: string;
  readonly authorizationScope: string;
  readonly expiresAt: string;
  readonly extractedContentRef: string;
  /** Exact original AgentAttachmentSource protobuf JSON, absent for ordinary uploads. */
  readonly sourceJson?: string;
}

export interface CachedAgentConversation {
  readonly conversationId: string;
  readonly agentId: string;
  readonly ptid: string;
  readonly title: string;
  readonly description?: string;
  readonly providerId?: string;
  readonly modelName?: string;
  readonly status: string;
  readonly parentId?: string;
  readonly activeBranchMessageId: string;
  readonly queuedTurnCount: number;
  readonly version: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface CachedAgentMessage {
  readonly messageId: string;
  readonly conversationId: string;
  readonly turnId?: string;
  readonly modelName?: string;
  readonly role: AgentRole;
  readonly status?: string;
  readonly content: string;
  readonly seq: number;
  readonly branchId?: string;
  readonly replacesMessageId?: string;
  readonly reasoningJson?: string;
  readonly toolCallsJson?: string;
  readonly metadataJson?: string;
  readonly errorJson?: string;
  readonly attachments?: readonly CachedAgentAttachment[];
  readonly reconciliationSource?: 'station-list' | 'station-snapshot';
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface CachedAgentTurnEvent {
  readonly eventSeq: number;
  readonly conversationId: string;
  readonly turnId: string;
  readonly eventType: string;
  readonly payload: unknown;
  readonly createdAt: string;
}

export interface CachedConversationPage {
  readonly messages: readonly CachedAgentMessage[];
  readonly nextSinceSeq: number;
  readonly hasMore: boolean;
}

export interface StationConversationListResult {
  readonly conversations: readonly CachedAgentConversation[];
}

export interface StationMessagesResult {
  readonly messages: readonly CachedAgentMessage[];
  readonly turnEvents?: readonly CachedAgentTurnEvent[];
  readonly nextCursor?: number;
  readonly hasMore?: boolean;
}

export interface StationAgentFetcher {
  listConversations(agentId: string): Promise<StationConversationListResult>;
  listMessages(conversationId: string, afterSeq: number): Promise<StationMessagesResult>;
}

export interface AgentMessageWindow {
  readonly messages: readonly CachedAgentMessage[];
  readonly hasOlder: boolean;
  readonly hasNewer: boolean;
}

export interface AgentMessageWindowCursor {
  readonly beforeSeq: number;
  readonly hasOlder: boolean;
  readonly hasNewer: boolean;
}

export interface AgentChatCache {
  listConversations(agentId: string): Promise<readonly CachedAgentConversation[]>;
  getMessages(conversationId: string): Promise<readonly CachedAgentMessage[]>;
  getTurnEvents(conversationId: string): Promise<readonly CachedAgentTurnEvent[]>;
  syncConversation(conversationId: string): Promise<readonly CachedAgentMessage[]>;
  refreshConversation(conversationId: string): Promise<readonly CachedAgentMessage[]>;
  upsertMessage(message: CachedAgentMessage): Promise<void>;
  clearConversation(conversationId: string): Promise<void>;
  /** Bounded consumers use the same replica/serialization owner as full history. */
  getMessageWindow?(conversationId: string): Promise<AgentMessageWindow>;
  loadMessageWindow?(conversationId: string, direction: 'older' | 'newer' | 'latest'): Promise<AgentMessageWindow>;
  locateMessageWindow?(conversationId: string, messageId: string, seq: number, beforeCommit?: () => Promise<void>): Promise<AgentMessageWindow>;
  /** Full-history clients leave an exact-message window through this same owner. */
  restoreFullConversation?(conversationId: string): Promise<readonly CachedAgentMessage[]>;
}

export function createAgentChatCache(deps: {
  conversationRepo: DomainCacheRepository<Record<string, CachedAgentConversation>>;
  messageRepo: DomainCacheRepository<Record<string, CachedAgentMessage[]>>;
  turnEventRepo: DomainCacheRepository<Record<string, CachedAgentTurnEvent[]>>;
  cursorRepo: DomainCacheRepository<number>;
  fetcher: StationAgentFetcher;
  messageWindow?: {
    pageSize: number;
    /** Full history stays the default until explicit message navigation. */
    navigationOnly?: boolean;
    /** Ordered-event consumers also need the request of a split first turn. */
    includeFirstTurnRequest?: boolean;
    cursorRepo: DomainCacheRepository<AgentMessageWindowCursor>;
    listPage(conversationId: string, input: { beforeSeq?: number; afterSeq?: number; limit: number }): Promise<StationMessagesResult>;
  };
}): AgentChatCache {
  const { conversationRepo, messageRepo, turnEventRepo, cursorRepo, fetcher, messageWindow } = deps;
  if (messageWindow && (!Number.isInteger(messageWindow.pageSize) || messageWindow.pageSize < 1 || messageWindow.pageSize > 200)) {
    throw new Error('clientChatCache.error.invalidPageSize');
  }
  const conversationOperations = new Map<string, Promise<void>>();

  async function runConversationOperation<T>(
    conversationId: string,
    operation: () => Promise<T>,
  ): Promise<T> {
    const predecessor = conversationOperations.get(conversationId)
      ?? Promise.resolve();
    const result = predecessor.catch(() => undefined).then(operation);
    const settled = result.then(
      () => undefined,
      () => undefined,
    );
    conversationOperations.set(conversationId, settled);
    try {
      return await result;
    } finally {
      if (conversationOperations.get(conversationId) === settled) {
        conversationOperations.delete(conversationId);
      }
    }
  }

  async function readConversationBundle(agentId: string): Promise<Record<string, CachedAgentConversation>> {
    return (await conversationRepo.readValue(agentId)) ?? {};
  }

  async function readMessages(conversationId: string): Promise<CachedAgentMessage[]> {
    const map = (await messageRepo.readValue(conversationId)) ?? {};
    return map[conversationId] ? [...map[conversationId]] : [];
  }

  async function writeMessages(conversationId: string, messages: readonly CachedAgentMessage[]): Promise<void> {
    const map = (await messageRepo.readValue(conversationId)) ?? {};
    map[conversationId] = mergeAgentMessages(messages, map[conversationId] ?? []);
    await messageRepo.write(conversationId, map);
  }

  async function replaceMessages(
    conversationId: string,
    messages: readonly CachedAgentMessage[],
  ): Promise<void> {
    const map = (await messageRepo.readValue(conversationId)) ?? {};
    const authoritativeIds = new Set(messages.map((message) => message.messageId));
    const retainedSnapshots = (map[conversationId] ?? []).filter(
      (message) => authoritativeIds.has(message.messageId),
    );
    map[conversationId] = mergeAgentMessages(messages, retainedSnapshots);
    await messageRepo.write(conversationId, map);
  }

  async function readTurnEvents(conversationId: string): Promise<CachedAgentTurnEvent[]> {
    const map = (await turnEventRepo.readValue(conversationId)) ?? {};
    return map[conversationId] ? [...map[conversationId]] : [];
  }

  async function writeTurnEvents(conversationId: string, events: readonly CachedAgentTurnEvent[]): Promise<void> {
    const map = (await turnEventRepo.readValue(conversationId)) ?? {};
    map[conversationId] = mergeTurnEvents(events, map[conversationId] ?? []);
    await turnEventRepo.write(conversationId, map);
  }

  async function readCursor(conversationId: string): Promise<number> {
    return (await cursorRepo.readValue(conversationId)) ?? 0;
  }

  async function writeCursor(conversationId: string, cursor: number): Promise<void> {
    await cursorRepo.write(conversationId, cursor);
  }

  async function usesWindow(conversationId: string): Promise<boolean> {
    return !!messageWindow && (!messageWindow.navigationOnly
      || !!await messageWindow.cursorRepo.readValue(`window:${conversationId}`));
  }

  async function syncConversation(conversationId: string): Promise<readonly CachedAgentMessage[]> {
    return runConversationOperation(conversationId, async () => {
      if (await usesWindow(conversationId)) return refreshWindow(conversationId);
      const since = await readCursor(conversationId);
      const result = await fetcher.listMessages(conversationId, since);
      if (result.messages.length > 0) {
        await writeMessages(conversationId, result.messages);
        const highest = result.messages.reduce((max, message) => Math.max(max, message.seq), since);
        await writeCursor(conversationId, highest);
      }
      if (result.turnEvents && result.turnEvents.length > 0) {
        await writeTurnEvents(conversationId, result.turnEvents);
      }
      return readMessages(conversationId);
    });
  }

  async function refreshConversation(conversationId: string): Promise<readonly CachedAgentMessage[]> {
    return runConversationOperation(conversationId, async () => {
      if (await usesWindow(conversationId)) return refreshWindow(conversationId);
      return refreshFullConversation(conversationId);
    });
  }

  async function refreshWindow(conversationId: string): Promise<readonly CachedAgentMessage[]> {
    const cursor = await messageWindow!.cursorRepo.readValue(`window:${conversationId}`);
    return (await fetchWindow(conversationId, cursor?.hasNewer ? cursor.beforeSeq : undefined)).messages;
  }

  async function refreshFullConversation(conversationId: string): Promise<readonly CachedAgentMessage[]> {
      const messages: CachedAgentMessage[] = [];
      const turnEvents: CachedAgentTurnEvent[] = [];
      let afterSeq = 0;

      while (true) {
        const result = await fetcher.listMessages(conversationId, afterSeq);
        messages.push(...result.messages);
        turnEvents.push(...(result.turnEvents ?? []));
        if (!result.hasMore) break;

        const nextCursor = result.nextCursor
          ?? result.messages.reduce(
            (highest, message) => Math.max(highest, message.seq),
            afterSeq,
          );
        if (!Number.isSafeInteger(nextCursor) || nextCursor <= afterSeq) {
          throw new Error('clientChatCache.error.invalidPaginationCursor');
        }
        afterSeq = nextCursor;
      }

      await replaceMessages(conversationId, messages);
      await writeCursor(
        conversationId,
        messages.reduce((highest, message) => Math.max(highest, message.seq), 0),
      );
      if (turnEvents.length > 0) {
        await writeTurnEvents(conversationId, turnEvents);
      }
      return readMessages(conversationId);
  }

  async function readWindow(conversationId: string): Promise<AgentMessageWindow> {
    const cursor = await messageWindow!.cursorRepo.readValue(`window:${conversationId}`);
    const messages = (await readMessages(conversationId)).slice(-(messageWindow!.pageSize + (messageWindow!.includeFirstTurnRequest ? 1 : 0)));
    return { messages, hasOlder: cursor?.hasOlder ?? false, hasNewer: cursor?.hasNewer ?? false };
  }

  async function fetchWindow(conversationId: string, beforeSeq?: number, afterSeq?: number,
    locator?: { messageId: string; seq: number; beforeCommit?: () => Promise<void> }): Promise<AgentMessageWindow> {
    const owner = messageWindow!;
    const result = await owner.listPage(conversationId, { beforeSeq, afterSeq, limit: owner.pageSize });
    const messages = mergeAgentMessages(result.messages, []);
    if (messages.length > owner.pageSize || messages.some(message =>
      !Number.isSafeInteger(message.seq) || message.seq < 1 || message.conversationId !== conversationId
      || (beforeSeq !== undefined && message.seq >= beforeSeq)
      || (afterSeq !== undefined && message.seq <= afterSeq))) {
      throw new Error('clientChatCache.error.invalidMessagePage');
    }
    if (result.hasMore && (!messages.length || result.nextCursor !== (afterSeq !== undefined
      ? messages[messages.length - 1].seq : messages[0].seq))) {
      throw new Error('clientChatCache.error.invalidPaginationCursor');
    }
    let hasOlder = afterSeq !== undefined || !!result.hasMore;
    const first = messages[0];
    if (owner.includeFirstTurnRequest && first?.turnId && first.role !== 'user') {
      let boundary = first.seq;
      while (true) {
        const preceding = await owner.listPage(conversationId, { beforeSeq: boundary, limit: owner.pageSize });
        if (preceding.messages.length > owner.pageSize || preceding.messages.some(message =>
          message.conversationId !== conversationId || !Number.isSafeInteger(message.seq) || message.seq < 1 || message.seq >= boundary)) {
          throw new Error('clientChatCache.error.invalidMessagePage');
        }
        const request = preceding.messages.find(message => message.turnId === first.turnId && message.role === 'user');
        if (request) {
          hasOlder = !!preceding.hasMore || preceding.messages.some(message => message.seq < request.seq);
          messages.unshift(request); break;
        }
        const next = preceding.messages[0]?.seq;
        if (!preceding.hasMore || next === undefined) throw new Error('clientChatCache.error.turnRequestMissing');
        if (next >= boundary || preceding.nextCursor !== next) throw new Error('clientChatCache.error.invalidPaginationCursor');
        // Keep only the request identity. Intermediate folded tools belong to
        // the original ordered event reader, not an unbounded message array.
        boundary = next;
      }
    }
    const hasNewer = afterSeq !== undefined ? !!result.hasMore : beforeSeq !== undefined;
    if (locator && !messages.some(message => message.messageId === locator.messageId && message.seq === locator.seq)) {
      throw new Error('clientChatCache.error.messageLocatorUnavailable');
    }
    await locator?.beforeCommit?.();
    // Persist only this authoritative page. Another topic cannot retain its
    // whole transcript in memory, and refresh cannot accumulate old branches.
    await replaceMessages(conversationId, messages);
    await owner.cursorRepo.write(`window:${conversationId}`, {
      beforeSeq: messages.length ? messages[messages.length - 1].seq + 1 : beforeSeq ?? 0,
      hasOlder, hasNewer,
    });
    await writeCursor(conversationId, messages[messages.length - 1]?.seq ?? 0);
    return { messages: await readMessages(conversationId), hasOlder, hasNewer };
  }

  return {
    ...(messageWindow ? {
      ...(messageWindow.navigationOnly ? {
        restoreFullConversation: (conversationId: string) => runConversationOperation(conversationId, async () => {
          if (!await usesWindow(conversationId)) return readMessages(conversationId);
          // Keep the old cursor/window on failure. A partial first page must
          // not become the full-history client's incremental baseline.
          const messages = await refreshFullConversation(conversationId);
          await messageWindow.cursorRepo.remove(`window:${conversationId}`);
          return messages;
        }),
      } : {}),
      getMessageWindow: (conversationId: string) => runConversationOperation(conversationId, () => readWindow(conversationId)),
      locateMessageWindow: (conversationId: string, messageId: string, seq: number, beforeCommit?: () => Promise<void>) => runConversationOperation(conversationId, async () => {
        if (!messageId || !Number.isSafeInteger(seq) || seq < 1 || seq >= Number.MAX_SAFE_INTEGER) {
          throw new Error('clientChatCache.error.invalidMessageLocator');
        }
        return fetchWindow(conversationId, seq + 1, undefined, { messageId, seq, beforeCommit });
      }),
      async loadMessageWindow(conversationId: string, direction: 'older' | 'newer' | 'latest'): Promise<AgentMessageWindow> {
        return runConversationOperation(conversationId, async () => {
          const window = await readWindow(conversationId);
          if (direction === 'older') {
            if (!window.hasOlder || !window.messages.length) return window;
            return fetchWindow(conversationId, window.messages[0].seq);
          }
          if (direction === 'newer') {
            if (!window.hasNewer || !window.messages.length) return window;
            return fetchWindow(conversationId, undefined, window.messages[window.messages.length - 1].seq);
          }
          return fetchWindow(conversationId);
        });
      },
    } : {}),
    async listConversations(agentId: string): Promise<readonly CachedAgentConversation[]> {
      const cached = await readConversationBundle(agentId);
      try {
        const result = await fetcher.listConversations(agentId);
        const next: Record<string, CachedAgentConversation> = {};
        for (const conversation of result.conversations) {
          next[conversation.conversationId] = conversation;
        }
        await conversationRepo.write(agentId, next);
        return Object.values(next).sort(compareConversationByUpdatedAt);
      } catch {
        return Object.values(cached).sort(compareConversationByUpdatedAt);
      }
    },

    async getMessages(conversationId: string): Promise<readonly CachedAgentMessage[]> {
      if (await usesWindow(conversationId)) {
        return runConversationOperation(conversationId, async () => (await readWindow(conversationId)).messages);
      }
      const cached = await readMessages(conversationId);
      void syncConversation(conversationId).catch(() => {
        // Background reconcile failure does not blank cached history.
      });
      return cached;
    },

    async getTurnEvents(conversationId: string): Promise<readonly CachedAgentTurnEvent[]> {
      return readTurnEvents(conversationId);
    },

    syncConversation,
    refreshConversation,

    async upsertMessage(message: CachedAgentMessage): Promise<void> {
      await runConversationOperation(message.conversationId, async () => {
        if (await usesWindow(message.conversationId)) {
          const window = await messageWindow!.cursorRepo.readValue(`window:${message.conversationId}`);
          // New tail traffic cannot evict a historical search destination.
          // The original latest-page action acquires that traffic when requested.
          if (window?.hasNewer && message.seq >= window.beforeSeq) return;
        }
        await writeMessages(message.conversationId, [message]);
        if (await usesWindow(message.conversationId)) {
          const bound = messageWindow!.pageSize + (messageWindow!.includeFirstTurnRequest ? 1 : 0);
          await replaceMessages(message.conversationId, (await readMessages(message.conversationId)).slice(-bound));
        }
        const since = await readCursor(message.conversationId);
        if (message.seq > since) await writeCursor(message.conversationId, message.seq);
      });
    },

    async clearConversation(conversationId: string): Promise<void> {
      await runConversationOperation(conversationId, async () => {
        await Promise.all([
          messageRepo.remove(conversationId),
          turnEventRepo.remove(conversationId),
          cursorRepo.remove(conversationId),
          ...(messageWindow ? [messageWindow.cursorRepo.remove(`window:${conversationId}`)] : []),
        ]);
      });
    },
  };
}

export function mergeAgentMessages(
  incoming: readonly CachedAgentMessage[],
  existing: readonly CachedAgentMessage[],
): CachedAgentMessage[] {
  const byId = new Map<string, CachedAgentMessage>();
  for (const message of existing) byId.set(message.messageId, message);
  for (const message of incoming) {
    const current = byId.get(message.messageId);
    byId.set(message.messageId, current ? reconcileMessage(current, message) : message);
  }
  return [...byId.values()].sort(compareMessageBySeq);
}

export function mergeTurnEvents(
  incoming: readonly CachedAgentTurnEvent[],
  existing: readonly CachedAgentTurnEvent[],
): CachedAgentTurnEvent[] {
  const bySeq = new Map<number, CachedAgentTurnEvent>();
  for (const event of existing) bySeq.set(event.eventSeq, event);
  for (const event of incoming) bySeq.set(event.eventSeq, event);
  return [...bySeq.values()].sort((a, b) => a.eventSeq - b.eventSeq);
}

function reconcileMessage(
  current: CachedAgentMessage,
  incoming: CachedAgentMessage,
): CachedAgentMessage {
  const currentUpdatedAt = Date.parse(current.updatedAt);
  const incomingUpdatedAt = Date.parse(incoming.updatedAt);
  const currentAuthority =
    current.reconciliationSource === 'station-snapshot' ? 1 : 0;
  const incomingAuthority =
    incoming.reconciliationSource === 'station-snapshot' ? 1 : 0;
  const incomingIsNewer = incoming.seq > current.seq
    || (
      incoming.seq === current.seq
      && (
        incomingAuthority > currentAuthority
        || (
          incomingAuthority === currentAuthority
          && (
            !Number.isFinite(currentUpdatedAt)
            || !Number.isFinite(incomingUpdatedAt)
            || incomingUpdatedAt >= currentUpdatedAt
          )
        )
      )
    );
  const authoritative = incomingIsNewer ? incoming : current;
  const fallback = incomingIsNewer ? current : incoming;
  return {
    ...fallback,
    ...authoritative,
    content: authoritative.content,
    reasoningJson: authoritative.reasoningJson ?? fallback.reasoningJson,
    toolCallsJson: authoritative.toolCallsJson ?? fallback.toolCallsJson,
    errorJson: authoritative.errorJson ?? fallback.errorJson,
  };
}

function compareMessageBySeq(a: CachedAgentMessage, b: CachedAgentMessage): number {
  if (a.seq !== b.seq) return a.seq - b.seq;
  return a.messageId.localeCompare(b.messageId);
}

function compareConversationByUpdatedAt(
  a: CachedAgentConversation,
  b: CachedAgentConversation,
): number {
  const delta = Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
  if (Number.isFinite(delta) && delta !== 0) return delta;
  return a.conversationId.localeCompare(b.conversationId);
}
