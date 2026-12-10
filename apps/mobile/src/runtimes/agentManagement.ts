import { create } from '@bufbuild/protobuf';

import type { MobileAuthSession } from '../features/auth/authSession';
import {
  AgentCommandSchema, type AgentCommand, type LookupAgentCommandResponse,
} from '../gen/proto/domain/agent/agent_command_pb';
import { AgentGatewayError, type AgentGateway } from '../services/gateways/agentGateway';
import { secureRandomUuid } from '../utils/randomIdentity';
import type { Agent, Conversation } from '../gen/proto/domain/agent/agent_pb';
import type { AgentDraftPayload } from '../gen/proto/domain/mobile/reliability_pb';

type ManagementDependencies = {
  active(): { gateway: AgentGateway; session: MobileAuthSession; generation: number; signal: AbortSignal };
  current(generation: number): boolean;
  ready(): boolean;
  assertWrite(): unknown;
  submit(command: AgentCommand): Promise<LookupAgentCommandResponse>;
  refresh(): Promise<void>;
  snapshot(): { agents: readonly Agent[]; conversations: readonly Conversation[];
    drafts: Readonly<Record<string, AgentDraftPayload>> };
  createConversation(agentId: string, select: boolean): Promise<string>;
  seedDraft(conversationId: string, text: string): Promise<void>;
  busy(): boolean;
  pending(value: boolean): void;
};
export type AgentManagementTarget = { kind: 'agent' | 'reminder'; id: string };

/** Ordinary object mutations remain original Agent commands, never UI plans. */
export function createAgentManagement(deps: ManagementDependencies) {
  const write = () => {
    deps.assertWrite();
    if (!deps.ready()) throw new Error('mobile.agent.reconcileRequired');
    return deps.active();
  };
  return {
    async run<T>(operation: () => Promise<T>): Promise<T> {
      const active = deps.active();
      if (deps.busy()) throw new Error('mobile.agent.reconcileRequired');
      deps.pending(true);
      try { return await operation(); }
      finally { if (deps.current(active.generation)) deps.pending(false); }
    },
    async prepare(request: string, target?: AgentManagementTarget, reusableConversationId?: string): Promise<string> {
      const active = write();
      request = request.trim();
      if (!request || new TextEncoder().encode(request).length > 16_000) {
        throw new Error('mobile.agent.managementRequestRequired');
      }
      const peer = deps.snapshot().agents.find(agent =>
        agent.builtinKey === 'peer' && agent.ownerActorPtid === active.session.actorRef.ptid);
      if (!peer) throw new Error('mobile.agent.invalidPersonalAssistant');
      let text = request;
      if (target?.kind === 'reminder') {
        const { job } = await active.gateway.getReminder(target.id, active.signal);
        if (!deps.current(active.generation)) throw new Error('mobile.agent.scopeSuperseded');
        if (!job || job.jobId !== target.id || !job.revision || !job.conversationId) {
          throw new Error('mobile.agent.managementTargetUnavailable');
        }
        const { agent } = await active.gateway.getAgent(job.agentId, active.signal);
        if (!deps.current(active.generation)) throw new Error('mobile.agent.scopeSuperseded');
        if (!agent || agent.agentId !== job.agentId || agent.ownerActorPtid !== active.session.actorRef.ptid) {
          throw new Error('mobile.agent.managementTargetUnavailable');
        }
        text += `\n\n目标提醒（请先读取原对象，再给出改动预览）：${JSON.stringify({
          job_id: job.jobId, agent_id: job.agentId, conversation_id: job.conversationId,
          name: job.name, observed_revision: String(job.revision), enabled: job.enabled,
        })}`;
      } else if (target) {
        const { agent } = await active.gateway.getAgent(target.id, active.signal);
        if (!deps.current(active.generation)) throw new Error('mobile.agent.scopeSuperseded');
        if (!agent || agent.agentId !== target.id || agent.ownerActorPtid !== active.session.actorRef.ptid) {
          throw new Error('mobile.agent.managementTargetUnavailable');
        }
        // Visible source context is an ordinary user draft. Only the original
        // model ToolCall and its approval can authorize an object mutation.
        text += `\n\n目标助手（请先读取原对象，再给出改动预览）：${JSON.stringify({
          agent_id: agent.agentId, name: agent.name, observed_version: String(agent.version),
          ...(agent.builtinKey ? { builtin_key: agent.builtinKey } : {}),
        })}`;
      }
      const state = deps.snapshot();
      const conversation = state.conversations.find(item => item.conversationId === reusableConversationId
        && item.agentId === peer.agentId && (item.actorPtid || item.ptid) === active.session.actorRef.ptid
        && item.status === 'active');
      const draft = conversation && state.drafts[conversation.conversationId];
      const reuse = conversation && draft?.requestSnapshot && !draft.requestSnapshot.userInput.trim()
        && !draft.requestSnapshot.attachments.length && !draft.materials.length && !draft.queueEdit && !draft.pendingCommandId;
      const id = reuse ? conversation.conversationId : await deps.createConversation(peer.agentId, false);
      if (!deps.current(active.generation)) throw new Error('mobile.agent.scopeSuperseded');
      await deps.seedDraft(id, text);
      if (!deps.current(active.generation)) throw new Error('mobile.agent.scopeSuperseded');
      return id;
    },
    async previewDeletion(agentId: string) {
      const active = deps.active();
      const result = await active.gateway.previewAgentDeletion(agentId, active.signal);
      if (!deps.current(active.generation)) throw new Error('mobile.agent.scopeSuperseded');
      if (result.agentId !== agentId || !/^[a-f0-9]{64}$/.test(result.scopeHash)) {
        throw new Error('mobile.agent.agentReadbackMismatch');
      }
      return result;
    },
    async create(name: string, description: string, instructions: string): Promise<string> {
      const active = write();
      name = name.trim(); description = description.trim();
      if (!name || !description) throw new Error('mobile.agent.agentDetailsRequired');
      const id = secureRandomUuid('mobile.agent.randomUnavailable');
      const lookup = await deps.submit(create(AgentCommandSchema, {
        commandId: id, request: { case: 'create', value: {
          idempotencyKey: id, request: { name, title: name, description, agentConfigPrompt: instructions },
        } },
      }));
      if (!deps.current(active.generation)) throw new Error('mobile.agent.scopeSuperseded');
      if (lookup.receipt.case !== 'create' || !lookup.receipt.value.agent?.agentId) {
        throw new Error('mobile.agent.invalidCommandCheckpoint');
      }
      return lookup.receipt.value.agent.agentId;
    },
    async update(agentId: string, expectedVersion: bigint, name: string, description: string, instructions: string): Promise<void> {
      write();
      const id = secureRandomUuid('mobile.agent.randomUnavailable');
      await deps.submit(create(AgentCommandSchema, {
        commandId: id, request: { case: 'mutate', value: {
          idempotencyKey: id, request: { case: 'details', value: {
            agentId, expectedVersion, name, description, agentConfigPrompt: instructions,
          } },
        } },
      }));
    },
    async delete(agentId: string, expectedScopeHash: string): Promise<void> {
      write();
      const id = secureRandomUuid('mobile.agent.randomUnavailable');
      await deps.submit(create(AgentCommandSchema, {
        commandId: id, request: { case: 'mutate', value: {
          idempotencyKey: id, request: { case: 'delete', value: { agentId, expectedScopeHash } },
        } },
      }));
    },
    async apply(lookup: LookupAgentCommandResponse): Promise<void> {
      const active = deps.active();
      const request = lookup.command?.request;
      const receipt = lookup.receipt;
      let agentId = '';
      let deleted = false;
      let acknowledgedVersion = 0n;
      if (request?.case === 'create' && receipt.case === 'create') {
        const original = request.value.request;
        const agent = receipt.value.agent;
        if (!original || !agent?.agentId || agent.ownerActorPtid !== active.session.actorRef.ptid ||
          agent.builtinKey || agent.version !== 1n || agent.name !== original.name.trim()) {
          throw new Error('mobile.agent.invalidCommandCheckpoint');
        }
        agentId = agent.agentId; acknowledgedVersion = agent.version;
      } else if (request?.case === 'mutate' && receipt.case === 'mutate') {
        const original = request.value.request;
        const result = receipt.value.result;
        agentId = original.value?.agentId ?? '';
        if (original.case === 'delete') {
          if (result.case !== 'delete' || !result.value.success) throw new Error('mobile.agent.invalidCommandCheckpoint');
          deleted = true;
        } else if ((original.case === 'update' || original.case === 'details') && result.case === 'update') {
          const agent = result.value.agent;
          const version = original.case === 'update' ? original.value.version : original.value.expectedVersion;
          if (!agent || agent.agentId !== agentId || agent.ownerActorPtid !== active.session.actorRef.ptid ||
            agent.version !== version + 1n) throw new Error('mobile.agent.invalidCommandCheckpoint');
          if (original.case === 'details' && (
            (original.value.name !== undefined && agent.name !== original.value.name.trim()) ||
            (original.value.description !== undefined && agent.description !== original.value.description.trim()) ||
            (original.value.agentConfigPrompt !== undefined && agent.agentConfigPrompt !== original.value.agentConfigPrompt))) {
            throw new Error('mobile.agent.invalidCommandCheckpoint');
          }
          acknowledgedVersion = agent.version;
        } else throw new Error('mobile.agent.invalidCommandCheckpoint');
      } else {
        throw new Error('mobile.agent.invalidCommandCheckpoint');
      }
      if (!agentId) throw new Error('mobile.agent.invalidCommandCheckpoint');
      try {
        const read = await active.gateway.getAgent(agentId, active.signal);
        if (!deps.current(active.generation)) throw new Error('mobile.agent.scopeSuperseded');
        if (deleted || !read.agent || read.agent.agentId !== agentId ||
          read.agent.ownerActorPtid !== active.session.actorRef.ptid || read.agent.version < acknowledgedVersion) {
          throw new Error('mobile.agent.agentReadbackMismatch');
        }
      } catch (error) {
        // A subsequently deleted object cannot be recreated by recovery.
        if (!(error instanceof AgentGatewayError && error.response.status === 404)) throw error;
      }
      if (!deps.current(active.generation)) throw new Error('mobile.agent.scopeSuperseded');
      await deps.refresh();
      if (!deps.current(active.generation)) throw new Error('mobile.agent.scopeSuperseded');
    },
  };
}
