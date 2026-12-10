import { create } from '@bufbuild/protobuf';

import type { MobileAuthSession } from '../features/auth/authSession';
import {
  CreateConversationRequestSchema, UpdateConversationRequestSchema, ArchiveConversationRequestSchema,
  RestoreConversationRequestSchema, DeleteConversationsRequestSchema,
  RuntimeKind, type Agent, type Conversation, type UpdateConversationRequest,
} from '../gen/proto/domain/agent/agent_pb';
import {
  AgentCommandSchema, PinConversationRequestSchema, ReorderConversationsRequestSchema,
  type AgentCommand, type ConversationCommand, type LookupAgentCommandResponse,
} from '../gen/proto/domain/agent/agent_command_pb';
import { AgentGatewayError, type AgentGateway } from '../services/gateways/agentGateway';
import { secureRandomUuid } from '../utils/randomIdentity';
import type { createAgentDrafts } from './agentDrafts';
import { completeAgentTaskOrder } from './agentTaskPlacement';

type Dependencies = {
  active(): { gateway: AgentGateway; session: MobileAuthSession; generation: number; signal: AbortSignal };
  current(generation: number): boolean;
  ready(): boolean;
  assertWrite(): unknown;
  submit(command: AgentCommand): Promise<LookupAgentCommandResponse>;
  drafts: Pick<ReturnType<typeof createAgentDrafts>, 'stageModel' | 'settleModel'>;
  openDraft(conversationId: string): Promise<void>;
  refresh(): Promise<void>;
  remove(conversationId: string): Promise<void>;
  snapshot(): { agents: readonly Agent[]; conversations: readonly Conversation[] };
};

/** Original Conversation commands share the native ledger, never a raw mutation. */
export function createAgentConversations(deps: Dependencies) {
  const write = () => {
    deps.assertWrite();
    if (!deps.ready()) throw new Error('mobile.agent.reconcileRequired');
    return deps.active();
  };
  const owned = (id: string) => {
    const active = write();
    const conversation = deps.snapshot().conversations.find(item => item.conversationId === id
      && (item.actorPtid || item.ptid) === active.session.actorRef.ptid && item.status !== 'deleted');
    if (!conversation) throw new Error('mobile.agent.conversationMissing');
    return conversation;
  };
  const submit = async (request: ConversationCommand['request']) => {
    const active = deps.active();
    const id = secureRandomUuid('mobile.agent.randomUnavailable');
    const command = create(AgentCommandSchema, {
      commandId: id, request: { case: 'conversation', value: { idempotencyKey: id, request } },
    });
    if (request.case === 'update' && request.value.providerId !== undefined && request.value.modelName !== undefined) {
      await deps.openDraft(request.value.conversationId);
      await deps.drafts.stageModel(request.value.conversationId, command);
    }
    if (!deps.current(active.generation)) throw new Error('mobile.agent.scopeSuperseded');
    return deps.submit(command);
  };
  return {
    async create(agentId: string): Promise<string> {
      const active = write();
      if (!deps.snapshot().agents.some(agent => agent.agentId === agentId)) {
        throw new Error('mobile.agent.conversationMissing');
      }
      const result = await submit({ case: 'create', value: create(CreateConversationRequestSchema, { agentId, title: '' }) });
      if (!deps.current(active.generation)) throw new Error('mobile.agent.scopeSuperseded');
      const id = result.receipt.case === 'conversation' ? result.receipt.value.conversations[0]?.conversationId : '';
      if (!id || !deps.snapshot().conversations.some(item => item.conversationId === id && item.status === 'active')) {
        throw new Error('mobile.agent.conversationMissing');
      }
      return id;
    },
    update(conversationId: string, changes: Pick<UpdateConversationRequest, 'title' | 'providerId' | 'modelName'>) {
      const original = owned(conversationId);
      return submit({ case: 'update', value: create(UpdateConversationRequestSchema, {
        conversationId, expectedVersion: original.version, ...changes,
      }) });
    },
    archive(conversationId: string) {
      const original = owned(conversationId);
      return submit(original.status === 'archived'
        ? { case: 'restore', value: create(RestoreConversationRequestSchema, { conversationId, expectedVersion: original.version }) }
        : { case: 'archive', value: create(ArchiveConversationRequestSchema, { conversationId, expectedVersion: original.version }) });
    },
    pin(conversationId: string, pinned: boolean) {
      const original = owned(conversationId);
      return submit({ case: 'pin', value: create(PinConversationRequestSchema, {
        conversationId, expectedVersion: original.version, pinned,
      }) });
    },
    reorder(region: 'pinned' | 'unpinned', ids: string[]) {
      write();
      const order = completeAgentTaskOrder(deps.snapshot().conversations, region, ids);
      return submit({ case: 'reorder', value: create(ReorderConversationsRequestSchema, {
        pinned: region === 'pinned', targets: order.map(id => {
          const original = owned(id);
          return { conversationId: id, expectedVersion: original.version };
        }),
      }) });
    },
    delete(conversationIds: string[]) {
      if (!conversationIds.length || new Set(conversationIds).size !== conversationIds.length) {
        throw new Error('mobile.agent.conversationMissing');
      }
      const targets = conversationIds.map(id => {
        const original = owned(id);
        return { conversationId: id, expectedVersion: original.version };
      });
      return submit({ case: 'delete', value: create(DeleteConversationsRequestSchema, { targets }) });
    },
    async apply(lookup: LookupAgentCommandResponse): Promise<void> {
      const active = deps.active();
      const request = lookup.command?.request;
      if (request?.case !== 'conversation' || lookup.receipt.case !== 'conversation') {
        throw new Error('mobile.agent.invalidCommandCheckpoint');
      }
      const original = request.value.request;
      const results = lookup.receipt.value.conversations;
      const fail = () => { throw new Error('mobile.agent.invalidCommandCheckpoint'); };
      const expected = original.case === 'delete' || original.case === 'reorder' ? original.value.targets
        : original.case && original.case !== 'create' ? [original.value] : [];
      if (!original.case || !results.length || new Set(results.map(item => item.conversationId)).size !== results.length
        || results.some(item => !item.conversationId || item.actorPtid !== active.session.actorRef.ptid)
        || results.length !== (original.case === 'create' ? 1 : expected.length)) fail();
      for (const result of results) {
        if (original.case === 'create') {
          if (result.agentId !== original.value.agentId || result.status !== 'active' || result.version !== 1n) fail();
        } else {
          const target = expected.find(item => item.conversationId === result.conversationId);
          const deleted = original.case === 'delete' || (original.case === 'archive' && original.value.permanent);
          const increment = deleted && result.runtimeBinding?.runtimeKind === RuntimeKind.EXTERNAL_AGENT ? 2n : 1n;
          if (!target || result.version !== target.expectedVersion + increment
            || (deleted ? result.status !== 'deleted'
              : original.case === 'archive' ? result.status !== 'archived'
                : original.case === 'restore' ? result.status !== 'active' : result.status === 'deleted')) fail();
          if (original.case === 'update' && (
            (original.value.title !== undefined && result.title !== original.value.title)
            || (original.value.providerId !== undefined && result.providerId !== original.value.providerId.trim())
            || (original.value.modelName !== undefined && result.modelName !== original.value.modelName.trim()))) fail();
          if (original.case === 'pin' && result.meta.pinned !== String(original.value.pinned)) fail();
          if (original.case === 'reorder' && ((result.meta.pinned === 'true') !== original.value.pinned
            || result.meta.sort_order !== String(expected.findIndex(item => item.conversationId === result.conversationId)))) fail();
        }
      }
      const removed = new Set<string>();
      for (const result of results) {
        try {
          const read = await active.gateway.getConversation(result.conversationId, active.signal);
          if (!deps.current(active.generation)) throw new Error('mobile.agent.scopeSuperseded');
          if (!read.conversation || read.conversation.conversationId !== result.conversationId
            || (read.conversation.actorPtid || read.conversation.ptid) !== active.session.actorRef.ptid
            || read.conversation.agentId !== result.agentId || read.conversation.version < result.version
            || (result.status === 'deleted' && read.conversation.status !== 'deleted')) {
            throw new Error('mobile.agent.conversationReadbackMismatch');
          }
          if (read.conversation.status === 'deleted') removed.add(result.conversationId);
        } catch (error) {
          // A later deletion must never resurrect the immutable receipt object.
          if (!(error instanceof AgentGatewayError && error.response.status === 404)) throw error;
          removed.add(result.conversationId);
        }
      }
      if (!deps.current(active.generation)) throw new Error('mobile.agent.scopeSuperseded');
      await deps.refresh();
      for (const id of removed) {
        if (!deps.current(active.generation)) throw new Error('mobile.agent.scopeSuperseded');
        await deps.remove(id);
      }
      if (original.case === 'update' && original.value.providerId !== undefined && original.value.modelName !== undefined) {
        const currentModel = deps.snapshot().conversations.find(item => item.conversationId === original.value.conversationId);
        if (currentModel) {
          await deps.openDraft(currentModel.conversationId);
          await deps.drafts.settleModel(currentModel.conversationId, lookup.commandId, currentModel);
        }
      }
      if (!deps.current(active.generation)) throw new Error('mobile.agent.scopeSuperseded');
    },
  };
}
