import { clone, create, equals } from '@bufbuild/protobuf';
import { timestampFromMs } from '@bufbuild/protobuf/wkt';

import { ExecuteTurnRequestSchema, type ExecuteTurnRequest } from '../gen/proto/domain/agent/agent_pb';
import { AgentCommandSchema, type AgentCommand } from '../gen/proto/domain/agent/agent_command_pb';
import {
  AgentDecisionDraftSchema, AgentMaterialDraftSchema, AgentModelChangeDraftSchema, AgentDraftPayloadSchema, MobileDraftEnvelopeV2Schema, MobileDraftSurfaceKind,
  type AgentDraftPayload, type MobileDraftEnvelopeV2,
} from '../gen/proto/domain/mobile/reliability_pb';
import {
  getDraftRestorationPort, registerDraftRestorationConsumer,
  type DraftRestorationPort,
} from './commandRuntime';
import type { AgentDecisionProjection } from './agentDecisions';

export interface AgentDraftBinding {
  stationPeerId: string;
  actorPtid: string;
  conversationId: string;
  agentId: string;
}

type DraftRecord = {
  binding: AgentDraftBinding;
  payload: AgentDraftPayload;
  failure: unknown;
  opening: Promise<void> | null;
};

/** An adapter of the original native DraftStore, with no alternate persistence. */
export function createAgentDrafts(
  onChange: (conversationId: string, payload: AgentDraftPayload) => void,
  onError: (error: unknown) => void,
  port: DraftRestorationPort = getDraftRestorationPort(),
  register = registerDraftRestorationConsumer,
) {
  const records = new Map<string, DraftRecord>();
  const consumers = new Map<string, () => void>();
  let epoch = 0;
  let writes: Promise<void> = Promise.resolve();

  function read(conversationId: string): DraftRecord {
    const record = records.get(conversationId);
    if (!record) throw new Error('mobile.agent.draftNotLoaded');
    return record;
  }

  function restore(record: DraftRecord, envelope: MobileDraftEnvelopeV2): void {
    const binding = record.binding;
    if (envelope.stationPeerId !== binding.stationPeerId || envelope.actorPtid !== binding.actorPtid
      || envelope.targetId !== binding.conversationId || envelope.surfaceKind !== MobileDraftSurfaceKind.AGENT_COMPOSER
      || envelope.payload.case !== 'agent'
      || envelope.payload.value.requestSnapshot?.conversationId !== binding.conversationId
      || envelope.payload.value.requestSnapshot.agentId !== binding.agentId) {
      throw new Error('mobile.reliability.draftScopeMismatch');
    }
    const payload = clone(AgentDraftPayloadSchema, envelope.payload.value);
    const model = payload.pendingModelChange;
    if (model) {
      const command = model.command;
      const request = command?.request.case === 'conversation' ? command.request.value : undefined;
      if (!command || request?.request.case !== 'update'
        || request.request.value.conversationId !== binding.conversationId
        || request.request.value.providerId === undefined || request.request.value.modelName === undefined
        || command.commandId !== request.idempotencyKey || !model.authoredRevision
        || model.authoredRevision > payload.revision) {
        throw new Error('mobile.reliability.draftScopeMismatch');
      }
    }
    for (const draft of payload.decisionDrafts) {
      const pending = draft.pendingCommand;
      if (pending && (pending.request.case !== 'decision'
        || pending.request.value.conversationId !== binding.conversationId
        || pending.request.value.turnId !== draft.turnId
        || pending.request.value.request?.toolCallId !== draft.toolCallId
        || pending.request.value.request.approvalId !== draft.approvalId
        || pending.request.value.request.expectedRevision !== draft.decisionRevision
        || pending.commandId !== pending.request.value.request.idempotencyKey)) {
        throw new Error('mobile.reliability.draftScopeMismatch');
      }
    }
    record.payload = payload;
    record.failure = null;
    onChange(binding.conversationId, record.payload);
  }

  function persist(record: DraftRecord): Promise<void> {
    const revision = epoch;
    const payload = clone(AgentDraftPayloadSchema, record.payload);
    const envelope = create(MobileDraftEnvelopeV2Schema, {
      schemaRevision: 2, stationPeerId: record.binding.stationPeerId,
      actorPtid: record.binding.actorPtid, targetId: record.binding.conversationId,
      surfaceKind: MobileDraftSurfaceKind.AGENT_COMPOSER, updatedAt: timestampFromMs(Date.now()),
      payload: { case: 'agent', value: payload },
    });
    const operation = writes.then(async () => {
      if (revision !== epoch) throw new Error('mobile.agent.scopeSuperseded');
      await port.save(envelope);
      if (revision !== epoch) throw new Error('mobile.agent.scopeSuperseded');
      record.failure = null;
    });
    writes = operation.catch(error => {
      if (revision === epoch) { record.failure = error; onError(error); }
    });
    return operation;
  }

  function edit(conversationId: string, mutate: (draft: AgentDraftPayload) => void): Promise<void> {
    const record = read(conversationId);
    const next = clone(AgentDraftPayloadSchema, record.payload);
    mutate(next);
    const before = record.payload;
    const changed = (!!next.requestSnapshot !== !!before.requestSnapshot
      || (next.requestSnapshot && before.requestSnapshot && !equals(ExecuteTurnRequestSchema, next.requestSnapshot, before.requestSnapshot)))
      || next.materials.length !== before.materials.length
      || next.materials.some((item, index) => !equals(AgentMaterialDraftSchema, item, before.materials[index]))
      || (!!next.pendingModelChange && !before.pendingModelChange);
    if (changed) {
      if (next.revision >= 18446744073709551615n) throw new Error('mobile.agent.draftRevisionExhausted');
      next.revision += 1n;
    }
    record.payload = next;
    onChange(conversationId, next);
    return persist(record);
  }

  return {
    get(conversationId: string) { return records.get(conversationId)?.payload; },
    forget(conversationId: string) {
      consumers.get(conversationId)?.();
      consumers.delete(conversationId);
      records.delete(conversationId);
    },
    async remove(stationPeerId: string, actorPtid: string, conversationId: string): Promise<void> {
      const revision = epoch;
      consumers.get(conversationId)?.();
      consumers.delete(conversationId);
      records.delete(conversationId);
      await writes;
      if (revision !== epoch) throw new Error('mobile.agent.scopeSuperseded');
      await port.remove(stationPeerId, actorPtid, MobileDraftSurfaceKind.AGENT_COMPOSER, conversationId);
      if (revision !== epoch) throw new Error('mobile.agent.scopeSuperseded');
    },
    async open(binding: AgentDraftBinding, initial: ExecuteTurnRequest): Promise<void> {
      const previous = records.get(binding.conversationId);
      if (previous) {
        if (previous.binding.stationPeerId !== binding.stationPeerId || previous.binding.actorPtid !== binding.actorPtid) {
          throw new Error('mobile.reliability.draftScopeMismatch');
        }
        await previous.opening;
        return;
      }
      const revision = epoch;
      const record: DraftRecord = {
        binding, payload: create(AgentDraftPayloadSchema, { requestSnapshot: clone(ExecuteTurnRequestSchema, initial) }),
        failure: null, opening: null,
      };
      records.set(binding.conversationId, record);
      record.opening = (async () => {
        // Opening a selected editor uses the original typed restoration port.
        const envelope = await port.load(binding.stationPeerId, binding.actorPtid,
          MobileDraftSurfaceKind.AGENT_COMPOSER, binding.conversationId);
        if (revision !== epoch) throw new Error('mobile.agent.scopeSuperseded');
        if (records.get(binding.conversationId) !== record) return;
        if (envelope) restore(record, envelope); else onChange(binding.conversationId, record.payload);
        consumers.set(binding.conversationId, register(binding.stationPeerId, binding.actorPtid,
          MobileDraftSurfaceKind.AGENT_COMPOSER, binding.conversationId, restored => {
            if (revision !== epoch) throw new Error('mobile.agent.scopeSuperseded');
            if (records.get(binding.conversationId) !== record) return;
            restore(record, restored);
          }));
      })();
      try { await record.opening; }
      catch (error) {
        if (revision === epoch) records.delete(binding.conversationId);
        throw error;
      } finally { record.opening = null; }
    },
    edit,
    async stageModel(conversationId: string, command: AgentCommand): Promise<void> {
      if (command.request.case !== 'conversation' || command.request.value.request.case !== 'update'
        || command.request.value.request.value.conversationId !== conversationId
        || command.request.value.request.value.providerId === undefined || command.request.value.request.value.modelName === undefined) {
        throw new Error('mobile.agent.invalidCommandCheckpoint');
      }
      await edit(conversationId, draft => {
        if (draft.pendingModelChange) throw new Error('mobile.agent.submissionOutcomeUnknown');
        draft.pendingModelChange = create(AgentModelChangeDraftSchema, {
          command: clone(AgentCommandSchema, command), authoredRevision: draft.revision + 1n,
        });
      });
    },
    async settleModel(conversationId: string, commandId: string, currentModel?: { providerId: string; modelName: string }): Promise<void> {
      const draft = read(conversationId).payload;
      if (draft.pendingModelChange?.command?.commandId !== commandId) return;
      const unchanged = draft.revision === draft.pendingModelChange.authoredRevision;
      await edit(conversationId, payload => {
        if (unchanged && currentModel && payload.requestSnapshot) {
          payload.requestSnapshot.provider = currentModel.providerId;
          payload.requestSnapshot.model = currentModel.modelName;
        }
        payload.pendingModelChange = undefined;
      });
    },
    async editDecision(conversationId: string, target: AgentDecisionProjection, answer: string): Promise<void> {
      await edit(conversationId, payload => {
        let draft = payload.decisionDrafts.find(item => item.turnId === target.turnId
          && item.toolCallId === target.toolCallId && item.approvalId === target.approvalId
          && item.decisionRevision === target.revision);
        if (draft?.pendingCommand) throw new Error('mobile.agent.submissionOutcomeUnknown');
        if (!draft) {
          if (payload.decisionDrafts.length >= 100) throw new Error('mobile.agent.decisionDraftCapacity');
          draft = create(AgentDecisionDraftSchema, {
            turnId: target.turnId, toolCallId: target.toolCallId,
            approvalId: target.approvalId, decisionRevision: target.revision,
          });
          payload.decisionDrafts.push(draft);
        }
        draft.answer = answer;
      });
    },
    async stageDecision(conversationId: string, command: AgentCommand): Promise<void> {
      if (command.request.case !== 'decision' || command.request.value.conversationId !== conversationId
        || !command.request.value.request) throw new Error('mobile.agent.decisionIdentityMismatch');
      const target = command.request.value;
      const request = target.request!;
      await edit(conversationId, payload => {
        let draft = payload.decisionDrafts.find(item => item.turnId === target.turnId
          && item.toolCallId === request.toolCallId && item.approvalId === request.approvalId
          && item.decisionRevision === request.expectedRevision);
        if (draft?.pendingCommand) {
          if (!equals(AgentCommandSchema, draft.pendingCommand, command)) throw new Error('mobile.agent.submissionOutcomeUnknown');
          return;
        }
        if (!draft) {
          if (payload.decisionDrafts.length >= 100) throw new Error('mobile.agent.decisionDraftCapacity');
          draft = create(AgentDecisionDraftSchema, { turnId: target.turnId,
            toolCallId: request.toolCallId, approvalId: request.approvalId,
            decisionRevision: request.expectedRevision, answer: request.answer });
          payload.decisionDrafts.push(draft);
        }
        draft.pendingCommand = clone(AgentCommandSchema, command);
      });
    },
    async settleDecision(conversationId: string, commandId: string, accepted: boolean): Promise<void> {
      if (!read(conversationId).payload.decisionDrafts.some(item => item.pendingCommand?.commandId === commandId)) return;
      await edit(conversationId, payload => {
        for (const draft of payload.decisionDrafts) {
          const pending = draft.pendingCommand;
          if (pending?.commandId !== commandId || pending.request.case !== 'decision') continue;
          const request = pending.request.value.request;
          if (accepted && request?.approved && draft.answer === request.answer) draft.answer = '';
          draft.pendingCommand = undefined;
        }
      });
    },
    async flush(conversationId: string): Promise<void> {
      await writes;
      const record = read(conversationId);
      if (record.failure) throw record.failure;
    },
    async stageSubmission(conversationId: string, request: ExecuteTurnRequest): Promise<void> {
      const record = read(conversationId);
      if (record.payload.pendingCommandId) throw new Error('mobile.agent.submissionOutcomeUnknown');
      await edit(conversationId, draft => {
        draft.pendingCommandId = request.clientIdempotencyKey;
        draft.pendingRequest = clone(ExecuteTurnRequestSchema, request);
      });
    },
    async confirmSubmission(conversationId: string, commandId: string): Promise<void> {
      const record = read(conversationId);
      if (record.payload.pendingCommandId !== commandId || !record.payload.pendingRequest) {
        throw new Error('mobile.agent.submissionIdentityMismatch');
      }
      await edit(conversationId, draft => {
        const pending = clone(ExecuteTurnRequestSchema, draft.pendingRequest!);
        pending.clientIdempotencyKey = '';
        const current = clone(ExecuteTurnRequestSchema, draft.requestSnapshot!);
        current.clientIdempotencyKey = '';
        if (equals(ExecuteTurnRequestSchema, current, pending)) {
          draft.requestSnapshot!.userInput = '';
          draft.requestSnapshot!.attachments = [];
          draft.materials = [];
        }
        draft.pendingCommandId = '';
        draft.pendingRequest = undefined;
      });
    },
    async rejectSubmission(conversationId: string, commandId: string): Promise<void> {
      const record = read(conversationId);
      if (record.payload.pendingCommandId !== commandId) return;
      // Rejection releases tracking only; the authored text/materials remain.
      await edit(conversationId, draft => {
        draft.pendingCommandId = '';
        draft.pendingRequest = undefined;
      });
    },
    fence() {
      epoch += 1;
      consumers.forEach(unregister => unregister());
      consumers.clear(); records.clear();
      // In-flight native writes remain fenced by their captured exact scope.
    },
  };
}
