import { fromJson, toJson, type JsonValue } from '@bufbuild/protobuf';
import { timestampDate } from '@bufbuild/protobuf/wkt';
import { createClientStorageKernel, type PlatformStorageAdapter } from '@peers-touch/client-storage';
import { invoke } from '@tauri-apps/api/core';
import {
  createAgentChatCache, type AgentChatCache, type CachedAgentConversation,
  type CachedAgentMessage, type CachedAgentTurnEvent, type AgentMessageWindowCursor,
} from '@peers-touch/client-chat-core';

import type { MobileAuthSession } from '../../features/auth/authSession';
import { AgentSchema, ConversationSchema, AgentMessageStatus, MessageRole, type Agent, type AgentMessage, type Conversation } from '../../gen/proto/domain/agent/agent_pb';
import {
  AvailableModelInfoSchema, RuntimeDefaultSchema, type AvailableModelInfo, type RuntimeDefault,
} from '../../gen/proto/domain/agent/provider_pb';
import { TurnStreamEventSchema, type TurnStreamEvent } from '../../gen/proto/domain/agent/turn_stream_pb';
import { AgentViewCheckpointSchema, type AgentViewCheckpoint } from '../../gen/proto/domain/mobile/reliability_pb';
import { readReliabilityRuntimeStatus } from '../../runtimes/commandRuntime';
import type { AgentGateway } from './agentGateway';
import { assertAgentArtifactCatalog, type AgentArtifactCatalog } from '../../runtimes/agentArtifacts';
import { LogicalArtifactSchema, ArtifactVersionSchema, TurnArtifactSchema } from '../../gen/proto/domain/agent/agent_pb';

export interface AgentReaderCheckpoint {
  turnId: string;
  attemptId: string;
  sequence: bigint;
  events: readonly TurnStreamEvent[];
}
export interface AgentDirectoryCheckpoint {
  agents: readonly Agent[];
  conversations: readonly Conversation[];
  models: readonly AvailableModelInfo[];
  runtimeDefault: RuntimeDefault | undefined;
}
export interface MobileAgentCache extends AgentChatCache {
  loadArtifacts(): Promise<Record<string, AgentArtifactCatalog>>;
  saveArtifacts(catalogs: Readonly<Record<string, AgentArtifactCatalog>>): Promise<void>;
  loadDirectory(): Promise<AgentDirectoryCheckpoint | null>;
  saveDirectory(checkpoint: AgentDirectoryCheckpoint): Promise<void>;
  loadReader(conversationId: string, turnId?: string): Promise<AgentReaderCheckpoint | null>;
  saveReader(conversationId: string, checkpoint: AgentReaderCheckpoint): Promise<void>;
  loadTaskCursor(taskId: string): Promise<bigint>;
  saveTaskCursor(taskId: string, sequence: bigint): Promise<void>;
  loadSelection(): Promise<{ agentId: string; conversationId: string } | null>;
  saveSelection(agentId: string, conversationId: string): Promise<void>;
  loadView(): Promise<AgentViewCheckpoint | null>;
  saveView(checkpoint: AgentViewCheckpoint): Promise<void>;
}

export function createAgentReplicaAdapter(session: MobileAuthSession, signal: AbortSignal): PlatformStorageAdapter {
  let generation: number | undefined;
  const request = async (operation: string, key: string, value?: string) => {
    if (signal.aborted) throw new Error('mobile.agent.scopeSuperseded');
    const status = await readReliabilityRuntimeStatus();
    if (!status.active || status.stationPeerId !== session.stationPeerId || status.actorPtid !== session.actorRef.ptid
      || (generation !== undefined && generation !== status.runtimeGeneration)) throw new Error('mobile.agent.scopeSuperseded');
    generation = status.runtimeGeneration;
    const result = await invoke<{ value: string | null; keys: string[] }>('agent_replica', {
      input: { stationPeerId: session.stationPeerId, actorPtid: session.actorRef.ptid, sessionId: session.sessionId,
        runtimeGeneration: generation, operation, key, value },
    });
    if (signal.aborted) throw new Error('mobile.agent.scopeSuperseded');
    return result;
  };
  return {
    getItem: async key => (await request('get', key)).value,
    setItem: async (key, value) => { await request('set', key, value); },
    removeItem: async key => { await request('remove', key); },
    keys: async prefix => (await request('keys', prefix)).keys,
  };
}

export function checkedAgentNumber(value: bigint): number {
  const number = Number(value);
  if (!Number.isSafeInteger(number)) throw new Error('mobile.agent.integerOutsideCacheBounds');
  return number;
}

export function cacheAgentConversation(value: Conversation): CachedAgentConversation {
  return {
    conversationId: value.conversationId, agentId: value.agentId, ptid: value.actorPtid || value.ptid,
    title: value.title, description: value.description, providerId: value.providerId, modelName: value.modelName,
    status: value.status, activeBranchMessageId: value.activeBranchMessageId,
    queuedTurnCount: value.queuedTurnCount, version: checkedAgentNumber(value.version),
    createdAt: value.createdAt ? timestampDate(value.createdAt).toISOString() : '',
    updatedAt: value.updatedAt ? timestampDate(value.updatedAt).toISOString() : '',
  };
}

export function cacheAgentMessage(value: AgentMessage): CachedAgentMessage {
  const role = {
    [MessageRole.SYSTEM]: 'system', [MessageRole.USER]: 'user',
    [MessageRole.ASSISTANT]: 'assistant', [MessageRole.TOOL]: 'tool',
  } as const;
  const status = {
    [AgentMessageStatus.PENDING]: 'pending', [AgentMessageStatus.STREAMING]: 'streaming',
    [AgentMessageStatus.COMPLETED]: 'completed', [AgentMessageStatus.PARTIAL]: 'partial',
    [AgentMessageStatus.FAILED]: 'failed', [AgentMessageStatus.CANCELLED]: 'cancelled',
  } as const;
  if (!(value.role in role)) throw new Error('mobile.agent.invalidCachedRole');
  return {
    messageId: value.messageId, conversationId: value.conversationId, turnId: value.turnId,
    modelName: value.modelName, role: role[value.role as keyof typeof role],
    status: status[value.messageStatus as keyof typeof status], content: value.content,
    seq: checkedAgentNumber(value.seq), branchId: value.branchId, replacesMessageId: value.replacesMessageId,
    reasoningJson: value.reasoningJson, toolCallsJson: value.toolCallsJson,
    metadataJson: value.metadataJson, errorJson: value.errorJson, reconciliationSource: 'station-list',
    createdAt: value.createdAt ? timestampDate(value.createdAt).toISOString() : '',
    updatedAt: value.updatedAt ? timestampDate(value.updatedAt).toISOString() : '',
    attachments: value.attachments.map(item => ({
      attachmentId: item.attachmentId, objectRef: item.objectRef, mimeType: item.mimeType,
      sizeBytes: checkedAgentNumber(item.sizeBytes), checksum: item.checksum, filename: item.filename,
      authorizationScope: item.authorizationScope, extractedContentRef: item.extractedContentRef,
      expiresAt: item.expiresAt ? timestampDate(item.expiresAt).toISOString() : '',
    })),
  };
}

/** Both clients use the original cursor/branch/message cache owner. */
export function createMobileAgentCache(
  session: MobileAuthSession, gateway: AgentGateway, signal: AbortSignal,
  adapter: PlatformStorageAdapter = createAgentReplicaAdapter(session, signal),
): MobileAgentCache {
  const kernel = createClientStorageKernel({
    scope: { app: 'mobile', station: session.stationPeerId, actor: session.actorRef.ptid },
    adapter,
  });
  const readers = kernel.repository<{
    turnId: string; attemptId: string; sequence: string; events: JsonValue[];
  }>('agent.turn-event');
  const taskCursors = kernel.repository<string>('agent.cursor');
  const readerHeads = kernel.repository<string>('agent.cursor');
  const selection = kernel.repository<{ agentId: string; conversationId: string }>('agent.cursor');
  const view = kernel.repository<JsonValue>('agent.cursor');
  const directory = kernel.repository<{
    agents: JsonValue[]; conversations: JsonValue[]; models: JsonValue[]; runtimeDefault: JsonValue | null;
  }>('agent.conversation');
  const artifacts = kernel.repository<Record<string, { logical: JsonValue[]; versions: JsonValue[]; files: JsonValue[] }>>('agent.conversation');
  const cache = createAgentChatCache({
    conversationRepo: kernel.repository<Record<string, CachedAgentConversation>>('agent.conversation'),
    messageRepo: kernel.repository<Record<string, CachedAgentMessage[]>>('agent.message'),
    turnEventRepo: kernel.repository<Record<string, CachedAgentTurnEvent[]>>('agent.turn-event'),
    cursorRepo: kernel.repository<number>('agent.cursor'),
    messageWindow: {
      pageSize: 100,
      includeFirstTurnRequest: true,
      cursorRepo: kernel.repository<AgentMessageWindowCursor>('agent.cursor'),
      async listPage(conversationId, input) {
        const result = await gateway.listMessages({
          conversationId, limit: input.limit,
          afterSeq: input.afterSeq === undefined ? 0n : BigInt(input.afterSeq),
          beforeSeq: input.afterSeq === undefined ? BigInt(input.beforeSeq ?? Number.MAX_SAFE_INTEGER) : 0n,
        }, signal);
        return { messages: result.messages.map(cacheAgentMessage), hasMore: result.hasMore,
          nextCursor: checkedAgentNumber(result.nextCursor) };
      },
    },
    fetcher: {
      async listConversations(agentId) {
        const conversations: CachedAgentConversation[] = [];
        for (let page = 1; page <= 100; page += 1) {
          const result = await gateway.listConversations({ agentId, page, pageSize: 50 }, signal);
          conversations.push(...result.conversations.map(cacheAgentConversation));
          if (!result.hasMore) return { conversations };
        }
        throw new Error('mobile.agent.conversationPageLimit');
      },
      async listMessages(conversationId, afterSeq) {
        const result = await gateway.listMessages({ conversationId, afterSeq: BigInt(afterSeq), limit: 100 }, signal);
        return {
          messages: result.messages.map(cacheAgentMessage),
          hasMore: result.hasMore, nextCursor: checkedAgentNumber(result.nextCursor),
        };
      },
    },
  });
  return {
    ...cache,
    async loadArtifacts() {
      const stored = await artifacts.readValue('artifact-metadata') ?? {};
      if (Object.keys(stored).length > 12) throw new Error('mobile.agent.artifactCacheInvalid');
      return Object.fromEntries(Object.entries(stored).map(([conversationId, value]) => {
        if (!value || !Array.isArray(value.logical) || !Array.isArray(value.versions) || !Array.isArray(value.files)) {
          throw new Error('mobile.agent.artifactCacheInvalid');
        }
        const logical = value.logical.map(item => fromJson(LogicalArtifactSchema, item));
        const versions = value.versions.map(item => fromJson(ArtifactVersionSchema, item));
        const files = value.files.map(item => fromJson(TurnArtifactSchema, item));
        const catalog = { logical, versions, files, error: '' };
        try {
          assertAgentArtifactCatalog(conversationId, catalog, session.actorRef.ptid);
        } catch {
          throw new Error('mobile.agent.artifactCacheInvalid');
        }
        return [conversationId, catalog];
      }));
    },
    async saveArtifacts(catalogs) {
      await artifacts.write('artifact-metadata', Object.fromEntries(Object.entries(catalogs).map(([id, value]) => [id, {
        logical: value.logical.map(item => toJson(LogicalArtifactSchema, item)),
        versions: value.versions.map(item => toJson(ArtifactVersionSchema, item)),
        files: value.files.map(item => toJson(TurnArtifactSchema, item)),
      }])));
    },
    async loadDirectory() {
      const value = await directory.readValue('directory');
      if (!value) return null;
      return {
        agents: value.agents.map(item => fromJson(AgentSchema, item)),
        conversations: value.conversations.map(item => fromJson(ConversationSchema, item)),
        models: value.models.map(item => fromJson(AvailableModelInfoSchema, item)),
        runtimeDefault: value.runtimeDefault ? fromJson(RuntimeDefaultSchema, value.runtimeDefault) : undefined,
      };
    },
    async saveDirectory(checkpoint) {
      await directory.write('directory', {
        agents: checkpoint.agents.map(item => toJson(AgentSchema, item)),
        conversations: checkpoint.conversations.map(item => toJson(ConversationSchema, item)),
        models: checkpoint.models.map(item => toJson(AvailableModelInfoSchema, item)),
        runtimeDefault: checkpoint.runtimeDefault ? toJson(RuntimeDefaultSchema, checkpoint.runtimeDefault) : null,
      });
    },
    async loadReader(conversationId, turnId) {
      const selectedTurn = turnId ?? await readerHeads.readValue(`reader-head:${conversationId}`);
      if (!selectedTurn) return null;
      const value = await readers.readValue(`reader:${conversationId}:${selectedTurn}`);
      if (!value) return null;
      if (!/^\d+$/.test(value.sequence) || !Array.isArray(value.events)) throw new Error('mobile.agent.invalidReaderCheckpoint');
      const events = value.events.map(event => fromJson(TurnStreamEventSchema, event));
      if (value.turnId !== selectedTurn || events.some(event => event.turnId !== value.turnId || event.conversationId !== conversationId)) {
        throw new Error('mobile.agent.eventScopeMismatch');
      }
      return { ...value, sequence: BigInt(value.sequence), events };
    },
    async saveReader(conversationId, checkpoint) {
      await readers.write(`reader:${conversationId}:${checkpoint.turnId}`, {
        ...checkpoint, sequence: checkpoint.sequence.toString(),
        events: checkpoint.events.map(event => toJson(TurnStreamEventSchema, event)),
      });
      await readerHeads.write(`reader-head:${conversationId}`, checkpoint.turnId);
    },
    async loadTaskCursor(taskId) {
      const cursor = await taskCursors.readValue(`task:${taskId}`);
      if (cursor !== null && !/^\d+$/.test(cursor)) throw new Error('mobile.agent.invalidTaskCursor');
      return BigInt(cursor ?? '0');
    },
    async saveTaskCursor(taskId, sequence) { await taskCursors.write(`task:${taskId}`, sequence.toString()); },
    loadSelection: () => selection.readValue('selection'),
    async saveSelection(agentId, conversationId) { await selection.write('selection', { agentId, conversationId }); },
    async loadView() {
      const value = await view.readValue('view');
      return value ? fromJson(AgentViewCheckpointSchema, value) : null;
    },
    async saveView(checkpoint) { await view.write('view', toJson(AgentViewCheckpointSchema, checkpoint)); },
  };
}
