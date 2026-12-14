import { create, fromBinary, toBinary, toJsonString } from '@bufbuild/protobuf';
import type { AgentChatCache, CachedAgentMessage } from '@peers-touch/client-chat-core';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { MobileAuthSession } from '../features/auth/authSession';
import * as wire from '../gen/proto/domain/agent/agent_pb';
import * as commandWire from '../gen/proto/domain/agent/agent_command_pb';
import * as decisions from '../gen/proto/domain/agent/agent_config_pb';
import * as provider from '../gen/proto/domain/agent/provider_pb';
import * as notificationWire from '../gen/proto/domain/notification/notification_pb';
import * as actorWire from '../gen/proto/domain/actor/actor_pb';
import { AgentViewCheckpointSchema, MobileDraftEnvelopeV2Schema, type AgentViewCheckpoint, type MobileDraftEnvelopeV2 } from '../gen/proto/domain/mobile/reliability_pb';
import { createAgentGateway } from '../services/gateways/agentGateway';
import type { readAgentStream } from '../services/gateways/agentRealtime';
import type { executeStationOperation } from '../services/stationTransport';
import type { AgentReaderCheckpoint, MobileAgentCache } from '../services/gateways/agentCache';
import { createAgentRuntime } from './agentRuntime';
import type { AgentCommandPort } from './agentCommands';
import type { ReliabilityCheckpointProjection } from './commandRuntime';
import type { AgentMaterialPort } from '../services/agentMaterials';
import type { AgentPlatformReceiptHint } from './agentPlatformEffects';

const session: MobileAuthSession = {
  stationPeerId: 's1', stationUrl: 'https://station.example', sessionId: 'session-1',
  deviceId: 'device-1', lifecycleGeneration: 1, authenticatedAt: 1, actorRef: { ptid: 'ptid:alice' },
};
const user: CachedAgentMessage = {
  conversationId: 'c1', messageId: 'm1', turnId: 't1', role: 'user', status: 'pending',
  content: '原请求', seq: 1, createdAt: '', updatedAt: '',
};
const runtimes: ReturnType<typeof createAgentRuntime>[] = [];
afterEach(() => { runtimes.splice(0).forEach(runtime => runtime.fence()); });

function harness(materialPort?: AgentMaterialPort, platformChanged?: (session: MobileAuthSession, signal: AbortSignal, domains: readonly AgentPlatformReceiptHint['domain'][]) => Promise<void>) {
  const persistedDrafts = new Map<string, MobileDraftEnvelopeV2>();
  const checkpoints = new Map<string, ReliabilityCheckpointProjection>();
  const cachedReaders = new Map<string, AgentReaderCheckpoint>();
  const taskCursors = new Map<string, bigint>();
  let selection: { agentId: string; conversationId: string } | null = null;
  let viewCheckpoint: AgentViewCheckpoint | null = null;
  let loseNextReceipt = false;
  let messages: readonly CachedAgentMessage[] = [user];
  let diagnosticTools: wire.TurnDiagnosticToolFact[] = [];
  const createdAgents: wire.Agent[] = [];
  const createdConversations: wire.Conversation[] = [];
  const mutationDispatches: commandWire.AgentCommand[] = [];
  const conversationDispatches: commandWire.AgentCommand[] = [];
  const decisionDispatches: commandWire.AgentCommand[] = [];
  const readers: {
    subscription: Parameters<typeof readAgentStream>[1]; signal: AbortSignal;
    onFrame: Parameters<typeof readAgentStream>[3]; fail: (error: unknown) => void;
  }[] = [];
  const conversation = create(wire.ConversationSchema, {
    conversationId: 'c1', agentId: 'a1', actorPtid: session.actorRef.ptid, status: 'active', version: 1n, taskId: 'task-1',
  });
  let queue = create(wire.ListQueuedTurnsResponseSchema, { queueCapacity: 8, conversationVersion: 1n });
  const cache: AgentChatCache & Partial<MobileAgentCache> = {
    listConversations: async () => [], getMessages: async () => messages,
    getTurnEvents: async () => [], syncConversation: async () => messages,
    refreshConversation: async () => messages, upsertMessage: async () => undefined,
    clearConversation: vi.fn(async () => undefined),
    saveDirectory: async () => undefined,
    loadReader: async id => cachedReaders.get(id) ?? null,
    saveReader: async (id, checkpoint) => { cachedReaders.set(id, checkpoint); },
    loadTaskCursor: async id => taskCursors.get(id) ?? 0n,
    saveTaskCursor: async (id, cursor) => { taskCursors.set(id, cursor); },
    loadSelection: async () => selection,
    saveSelection: async (agentId, conversationId) => { selection = { agentId, conversationId }; },
    loadView: async () => viewCheckpoint,
    saveView: async value => { viewCheckpoint = fromBinary(AgentViewCheckpointSchema, toBinary(AgentViewCheckpointSchema, value)); },
  };
  const execute = vi.fn<typeof executeStationOperation>(async (activeSession, operation) => {
    if (operation.operationId !== 'agent') throw new Error('unexpected operation');
    const agent = create(wire.AgentSchema, {
      agentId: 'a1', builtinKey: 'peer', ownerActorPtid: activeSession.actorRef.ptid,
    });
    const response = (bodyBytes: Uint8Array) => ({ status: 200, contentType: 'application/protobuf', bodyBytes: [...bodyBytes] });
    switch (operation.operation) {
      case 'ensure_personal_assistant':
        return response(toBinary(wire.EnsurePersonalAssistantResponseSchema, create(wire.EnsurePersonalAssistantResponseSchema, { agent })));
      case 'list':
        return response(toBinary(wire.ListAgentsResponseSchema, create(wire.ListAgentsResponseSchema, { agents: [agent, ...createdAgents], total: 1 + createdAgents.length })));
      case 'get': {
        const request = fromBinary(wire.GetAgentRequestSchema, Uint8Array.from(operation.body_bytes));
        if (request.agentId !== agent.agentId && !createdAgents.some(item => item.agentId === request.agentId)) {
          return { status: 404, contentType: 'application/json', bodyBytes: [] };
        }
        return response(toBinary(wire.GetAgentResponseSchema, create(wire.GetAgentResponseSchema, {
          agent: createdAgents.find(item => item.agentId === request.agentId) ?? agent,
        })));
      }
      case 'models':
        return response(toBinary(provider.ListAvailableModelsResponseSchema, create(provider.ListAvailableModelsResponseSchema,
          { models: [{ id: 'model-1', providerId: 'provider-1', enabled: true },
            { id: 'model-2', providerId: 'provider-2', enabled: true }] })));
      case 'runtime_default':
        return response(toBinary(provider.GetRuntimeDefaultResponseSchema, create(provider.GetRuntimeDefaultResponseSchema,
          { runtimeDefault: { modelId: 'model-1', providerId: 'provider-1' } })));
      case 'conversation_list': {
        const input = fromBinary(wire.ListConversationsRequestSchema, Uint8Array.from(operation.body_bytes));
        return response(toBinary(wire.ListConversationsResponseSchema, create(wire.ListConversationsResponseSchema, {
          conversations: [conversation, ...createdConversations].filter(item => item.agentId === input.agentId),
        })));
      }
      case 'conversation_get': {
        const input = fromBinary(wire.GetConversationRequestSchema, Uint8Array.from(operation.body_bytes));
        const found = [conversation, ...createdConversations].find(item => item.conversationId === input.conversationId);
        if (!found || found.status === 'deleted') return { status: 404, contentType: 'application/json', bodyBytes: [] };
        return response(toBinary(wire.GetConversationResponseSchema, create(wire.GetConversationResponseSchema, { conversation: found })));
      }
      case 'queue_list':
        return response(toBinary(wire.ListQueuedTurnsResponseSchema, queue));
      case 'turn_diagnostics': {
        const input = fromBinary(wire.ExportTurnDiagnosticsRequestSchema, Uint8Array.from(operation.body_bytes));
        return response(toBinary(wire.ExportTurnDiagnosticsResponseSchema, create(wire.ExportTurnDiagnosticsResponseSchema, {
          replay: { turnId: input.turnId, conversationId: 'c1', agentId: 'a1', toolCalls: diagnosticTools },
        })));
      }
      case 'queue_control': {
        const input = fromBinary(wire.ControlTurnQueueRequestSchema, Uint8Array.from(operation.body_bytes));
        conversation.version += 1n;
        queue = create(wire.ListQueuedTurnsResponseSchema, {
          ...queue, conversationVersion: conversation.version,
          paused: input.action === wire.TurnQueueControlAction.PAUSE
            || (input.action !== wire.TurnQueueControlAction.RESUME && queue.paused),
        });
        return response(toBinary(wire.ControlTurnQueueResponseSchema, create(wire.ControlTurnQueueResponseSchema, {
          commandId: input.idempotencyKey, status: wire.TurnQueueControlStatus.APPLIED, queue,
          stoppedTurnId: input.currentTurnId, stoppedTurnStatus: input.currentTurnId ? 'cancelled' : '',
        })));
      }
      case 'queue_edit': {
        const input = fromBinary(wire.EditQueuedTurnRequestSchema, Uint8Array.from(operation.body_bytes));
        conversation.version += 1n;
        const previous = queue.entries.find(item => item.queueEntryId === input.queueEntryId);
        if (!previous) throw new Error('queue entry missing');
        const entry = create(wire.TurnQueueEntrySchema, {
          ...previous,
          revision: input.expectedEntryRevision + 1n, requestSnapshot: input.requestSnapshot,
        });
        queue = create(wire.ListQueuedTurnsResponseSchema, {
          ...queue, conversationVersion: conversation.version,
          entries: queue.entries.map(item => item.queueEntryId === entry.queueEntryId ? entry : item),
        });
        return response(toBinary(wire.EditQueuedTurnResponseSchema, create(wire.EditQueuedTurnResponseSchema, {
          entry, conversationVersion: conversation.version,
        })));
      }
      case 'submit_turn':
        return response(toBinary(wire.ExecuteTurnResponseSchema, create(wire.ExecuteTurnResponseSchema,
          { admission: { turnId: 't1', status: wire.TurnAdmissionStatus.STARTED } })));
      default: throw new Error(`unexpected operation ${operation.operation}`);
    }
  });
  const stream = vi.fn<typeof readAgentStream>(async (_session, subscription, signal, onFrame) => {
    let fail!: (error: unknown) => void;
    const failed = new Promise<never>((_resolve, reject) => { fail = reject; });
    readers.push({ subscription, signal, onFrame, fail });
    await Promise.race([
      new Promise<void>(resolve => {
        if (signal.aborted) resolve(); else signal.addEventListener('abort', () => resolve(), { once: true });
      }),
      failed,
    ]);
  });
  const runtime = createAgentRuntime({
    materialPort,
    platformChanged,
    gateway: current => createAgentGateway(current, execute),
    cache: () => cache, stream,
    commandPort: active => ({
      async submit(command) {
        const gateway = createAgentGateway(active, execute);
        let receipt: commandWire.LookupAgentCommandResponse['receipt'];
        switch (command.request.case) {
          case 'conversation': {
            conversationDispatches.push(fromBinary(commandWire.AgentCommandSchema, toBinary(commandWire.AgentCommandSchema, command)));
            const request = command.request.value.request;
            let results: wire.Conversation[];
            if (request.case === 'create') {
              const created = create(wire.ConversationSchema, {
                conversationId: `created-conversation-${createdConversations.length}`, agentId: request.value.agentId,
                actorPtid: active.actorRef.ptid, status: 'active', version: 1n,
              });
              createdConversations.push(created);
              results = [created];
            } else {
              const targets = request.case === 'delete' || request.case === 'reorder' ? request.value.targets : request.case ? [request.value] : [];
              results = targets.map(target => {
                const found = [conversation, ...createdConversations].find(item => item.conversationId === target.conversationId);
                if (!found || found.version !== target.expectedVersion) throw new Error('original CAS refused');
                return found;
              });
              for (const found of results) {
                found.version += 1n;
                if (request.case === 'delete') found.status = 'deleted';
                else if (request.case === 'archive') found.status = request.value.permanent ? 'deleted' : 'archived';
                else if (request.case === 'restore') found.status = 'active';
                else if (request.case === 'pin') found.meta.pinned = String(request.value.pinned);
                else if (request.case === 'reorder') {
                  found.meta.pinned = String(request.value.pinned);
                  found.meta.sort_order = String(results.indexOf(found));
                }
                else if (request.case === 'update') {
                  if (request.value.title !== undefined) found.title = request.value.title;
                  if (request.value.providerId !== undefined) found.providerId = request.value.providerId;
                  if (request.value.modelName !== undefined) found.modelName = request.value.modelName;
                }
              }
            }
            receipt = { case: 'conversation', value: create(commandWire.ConversationCommandReceiptSchema, { conversations: results }) };
            break;
          }
          case 'create': {
            const request = command.request.value.request!;
            const agent = create(wire.AgentSchema, { name: request.name, title: request.title,
              description: request.description, agentConfigPrompt: request.agentConfigPrompt,
              agentId: 'created-original', version: 1n, ownerActorPtid: active.actorRef.ptid });
            createdAgents.push(agent);
            receipt = { case: 'create', value: create(wire.CreateAgentResponseSchema, { agent }) };
            break;
          }
          case 'mutate': {
            mutationDispatches.push(fromBinary(commandWire.AgentCommandSchema, toBinary(commandWire.AgentCommandSchema, command)));
            const request = command.request.value.request;
            const index = createdAgents.findIndex(item => item.agentId === request.value?.agentId);
            if (index < 0) throw new Error('original Agent missing');
            if (request.case === 'details') {
              const original = createdAgents[index];
              if (original.version !== request.value.expectedVersion) throw new Error('original CAS refused');
              original.version += 1n;
              if (request.value.name !== undefined) original.name = original.title = request.value.name.trim();
              if (request.value.description !== undefined) original.description = request.value.description.trim();
              if (request.value.agentConfigPrompt !== undefined) original.agentConfigPrompt = request.value.agentConfigPrompt;
              receipt = { case: 'mutate', value: create(commandWire.AgentMutationReceiptSchema, {
                result: { case: 'update', value: { agent: original } },
              }) };
            } else if (request.case === 'delete') {
              const [deleted] = createdAgents.splice(index, 1);
              for (let i = createdConversations.length - 1; i >= 0; i -= 1) {
                if (createdConversations[i].agentId === deleted.agentId) createdConversations.splice(i, 1);
              }
              receipt = { case: 'mutate', value: create(commandWire.AgentMutationReceiptSchema, {
                result: { case: 'delete', value: { success: true } },
              }) };
            } else throw new Error('fixture requires original sparse mutation');
            break;
          }
          case 'submit':
            receipt = { case: 'submit', value: (await gateway.submitTurn(command.request.value)).admission! };
            break;
          case 'edit': receipt = { case: 'edit', value: await gateway.editQueue(command.request.value) }; break;
          case 'cancel': receipt = { case: 'cancel', value: await gateway.cancelQueue(command.request.value) }; break;
          case 'control': receipt = { case: 'control', value: await gateway.controlQueue(command.request.value) }; break;
          case 'decision': {
            decisionDispatches.push(fromBinary(commandWire.AgentCommandSchema, toBinary(commandWire.AgentCommandSchema, command)));
            const request = command.request.value.request!;
            diagnosticTools = diagnosticTools.map(fact => fact.toolCallId === request.toolCallId
              ? { ...fact, status: request.approved ? wire.ToolCallStatus.APPROVED : wire.ToolCallStatus.DENIED,
                decisionRevision: request.expectedRevision + 1n, decisionId: request.decisionId } : fact);
            receipt = { case: 'decision', value: create(decisions.SubmitToolApprovalDecisionResponseSchema, {
              accepted: true, decisionRevision: request.expectedRevision + 1n,
              approvalId: request.approvalId, toolCallId: request.toolCallId,
              decisionId: request.decisionId, idempotencyKey: request.idempotencyKey,
              payloadHash: request.payloadHash, approved: request.approved,
            }) };
            break;
          }
          default: throw new Error('missing original command');
        }
        const lookup = create(commandWire.LookupAgentCommandResponseSchema, {
          commandId: command.commandId, command, commandPayloadSha256: new Uint8Array(32),
          state: commandWire.AgentCommandLookupState.COMMITTED, receipt,
        });
        const bytes = [...toBinary(commandWire.LookupAgentCommandResponseSchema, lookup)];
        checkpoints.set(command.commandId, {
          commandId: command.commandId, payloadSha256: [...lookup.commandPayloadSha256],
          payloadCase: 'agent', authoritativeLookupBytes: bytes, createdAtMs: 1,
        });
        if (loseNextReceipt) { loseNextReceipt = false; throw new Error('mobile.agent.submissionOutcomeUnknown'); }
        return [bytes];
      },
      async reconcile() { return [...checkpoints.values()].map(item => item.authoritativeLookupBytes); },
      async list() { return { commands: [], checkpoints: [...checkpoints.values()] }; },
      async acknowledge(checkpoint) { checkpoints.delete(checkpoint.commandId); },
      async acknowledgeFailure() {},
    } satisfies AgentCommandPort),
    draftPort: {
      async save(envelope) { persistedDrafts.set(envelope.targetId, fromBinary(MobileDraftEnvelopeV2Schema, toBinary(MobileDraftEnvelopeV2Schema, envelope))); },
      async load(_station, _actor, _kind, targetId) { return persistedDrafts.get(targetId) ?? null; },
      async list() { return []; },
      async remove(_station, _actor, _kind, targetId) { return persistedDrafts.delete(targetId); },
    },
    assertWrite: () => ({
      stationPeerId: 's1', stationUrl: session.stationUrl, sessionId: session.sessionId,
      actorPtid: session.actorRef.ptid, deviceId: session.deviceId, lifecycleGeneration: 1, credentialOwner: 'native-oauth',
    }),
  });
  runtimes.push(runtime);
  return {
    runtime, execute, stream, readers, persistedDrafts, cachedReaders, taskCursors, cache, decisionDispatches, createdAgents,
    createdConversations, mutationDispatches, conversationDispatches, conversation,
    setMessages: (next: readonly CachedAgentMessage[]) => { messages = next; },
    loseReceipt: () => { loseNextReceipt = true; },
    setQueue: (next: typeof queue) => { queue = next; conversation.version = next.conversationVersion; },
    setView: (next: AgentViewCheckpoint) => { viewCheckpoint = next; },
    setTools: (next: wire.TurnDiagnosticToolFact[]) => { diagnosticTools = next; },
  };
}

describe('Mobile original Agent runtime', () => {
  it.each(['notification_preferences_update', 'personal_profile_update', 'local_social_public_publish'])(
    'refreshes the original projection once per admitted %s receipt and fences old callback scope', async toolName => {
    const changed = vi.fn(async (_session: MobileAuthSession, _signal: AbortSignal,
      _domains: readonly AgentPlatformReceiptHint['domain'][]) => undefined);
    const { runtime, readers } = harness(undefined, changed);
    await runtime.activate(session); await runtime.selectConversation('c1');
    await runtime.updateDraft('c1', { text: '保留原草稿' });
    await vi.waitFor(() => expect(readers.some(item => item.subscription.purpose === 'agent_turn')).toBe(true));
    const reader = readers.find(item => item.subscription.purpose === 'agent_turn')!;
    const identity = { conversationId: 'c1', turnId: 't1', attemptId: 'attempt' };
    const result = toolName === 'local_social_public_publish'
      ? JSON.stringify({ ok: true, toolName, callId: 'settings-call', output: {
        actor_ptid: session.actorRef.ptid, command_id: 'tool:original', state: 'COMMITTED',
        sequence: '1', visibility: 'public', post_id: '123', public_post_ref: 'oss://s1/post/123',
      } })
      : toolName === 'personal_profile_update'
      ? toJsonString(actorWire.UpdateProfileResponseSchema, create(actorWire.UpdateProfileResponseSchema, {
        outcome: actorWire.ProfileUpdateOutcome.APPLIED,
        profile: { profileRevision: 2n, ref: { ptid: session.actorRef.ptid, kind: actorWire.ActorKind.PERSON } },
      }))
      : toJsonString(notificationWire.UpdateNotificationPreferencesResponseSchema,
      create(notificationWire.UpdateNotificationPreferencesResponseSchema, {
        outcome: notificationWire.NotificationPreferencesUpdateOutcome.APPLIED,
        snapshot: { notificationPreferencesRevision: 2n,
          preferences: [1, 2, 3, 4].map(category => ({ category, actorPtid: session.actorRef.ptid })) },
      }));
    reader.onFrame('tool_call', { ...identity, seq: 1, toolName, toolCallId: 'settings-call', arguments: '{}' });
    const receipt = { ...identity, seq: 2, toolName, toolCallId: 'settings-call', result };
    reader.onFrame('tool_result', receipt);
    reader.onFrame('snapshot', { ...identity, seq: 2, firstSequence: 1, eventCount: 2, status: 'completed' });
    await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(1));
    expect(changed.mock.calls[0][0]).toEqual(session);
    expect(changed.mock.calls[0][2]).toEqual([toolName === 'local_social_public_publish' ? 'moments'
      : toolName === 'personal_profile_update' ? 'profile' : 'notification']);
    const signal = changed.mock.calls[0][1];
    expect(signal.aborted).toBe(false);
    reader.onFrame('tool_result', receipt);
    expect(changed).toHaveBeenCalledTimes(1);
    expect(runtime.getSnapshot().drafts.c1.requestSnapshot?.userInput).toBe('保留原草稿');
    runtime.fence();
    expect(signal.aborted).toBe(true);
    reader.onFrame('tool_result', { ...receipt, seq: 3 });
    expect(changed).toHaveBeenCalledTimes(1);
  });
  it('recovers a lost model acknowledgement into the unchanged encrypted draft without another dispatch', async () => {
    const { runtime, loseReceipt, conversationDispatches } = harness();
    await runtime.activate(session);
    await runtime.selectConversation('c1');
    await runtime.updateDraft('c1', { text: '模型确认后的请求' });
    loseReceipt();
    await expect(runtime.setConversationModel('c1', 'provider-2', 'model-2')).rejects.toThrow('submissionOutcomeUnknown');
    expect(runtime.getSnapshot().drafts.c1.pendingModelChange?.command).toBeDefined();
    await runtime.activate(session);
    expect(runtime.getSnapshot().drafts.c1).toMatchObject({
      requestSnapshot: { userInput: '模型确认后的请求', provider: 'provider-2', model: 'model-2' },
      pendingModelChange: undefined,
    });
    expect(conversationDispatches).toHaveLength(1);
  });
  it('preserves typing ahead across cold model-receipt recovery', async () => {
    const { runtime, loseReceipt, conversationDispatches } = harness();
    await runtime.activate(session);
    await runtime.selectConversation('c1');
    loseReceipt();
    await expect(runtime.setConversationModel('c1', 'provider-2', 'model-2')).rejects.toThrow('submissionOutcomeUnknown');
    await runtime.updateDraft('c1', { text: '后来输入', providerId: 'provider-1', modelId: 'model-1' });
    await runtime.activate(session);
    expect(runtime.getSnapshot().drafts.c1).toMatchObject({
      requestSnapshot: { userInput: '后来输入', provider: 'provider-1', model: 'model-1' }, pendingModelChange: undefined,
    });
    expect(conversationDispatches).toHaveLength(1);
  });
  it('recovers an unknown original Conversation creation without submitting a new key or stealing selection', async () => {
    const { runtime, loseReceipt, conversationDispatches, createdConversations } = harness();
    await runtime.activate(session);
    await runtime.selectConversation('c1');
    await runtime.updateDraft('c1', { text: '原工作草稿' });
    loseReceipt();
    await expect(runtime.createConversation('a1')).rejects.toThrow('submissionOutcomeUnknown');
    await expect(runtime.createConversation('a1')).rejects.toThrow('reconcileRequired');
    await runtime.recover();
    expect(conversationDispatches).toHaveLength(1);
    expect(createdConversations).toHaveLength(1);
    expect(runtime.getSnapshot()).toMatchObject({
      phase: 'ready', selectedConversationId: 'c1', drafts: { c1: { requestSnapshot: { userInput: '原工作草稿' } } },
    });
    expect(runtime.getSnapshot().conversations.map(item => item.conversationId)).toContain(createdConversations[0].conversationId);
  });
  it('recovers a lost Pin receipt, saves the complete original partition, and retains draft and restored order', async () => {
    const { runtime, loseReceipt, conversationDispatches } = harness();
    await runtime.activate(session);
    await runtime.selectConversation('c1');
    await runtime.updateDraft('c1', { text: '排序不应改变的原草稿' });
    loseReceipt();
    await expect(runtime.pinConversation('c1', true)).rejects.toThrow('submissionOutcomeUnknown');
    await runtime.recover();
    expect(runtime.getSnapshot().conversations[0]).toMatchObject({ version: 2n, meta: { pinned: 'true' } });
    await runtime.reorderConversations('pinned', ['c1']);
    expect(runtime.getSnapshot().conversations[0]).toMatchObject({ version: 3n, meta: { pinned: 'true', sort_order: '0' } });
    await runtime.archiveConversation('c1');
    await runtime.archiveConversation('c1');
    expect(runtime.getSnapshot().conversations[0]).toMatchObject({ status: 'active', meta: { pinned: 'true', sort_order: '0' } });
    expect(runtime.getSnapshot().drafts.c1.requestSnapshot?.userInput).toBe('排序不应改变的原草稿');
    expect(conversationDispatches).toHaveLength(4);
  });
  it('recovers rename and archive receipts and restores the same original draft and model', async () => {
    const { runtime, loseReceipt, conversationDispatches } = harness();
    await runtime.activate(session);
    await runtime.selectConversation('c1');
    await runtime.updateDraft('c1', { text: '稍后继续', providerId: 'provider-2', modelId: 'model-2' });
    loseReceipt();
    await expect(runtime.updateConversation('c1', '新的话题名')).rejects.toThrow('submissionOutcomeUnknown');
    await runtime.recover();
    expect(runtime.getSnapshot().conversations[0]).toMatchObject({ title: '新的话题名', version: 2n });
    loseReceipt();
    await expect(runtime.archiveConversation('c1')).rejects.toThrow('submissionOutcomeUnknown');
    await runtime.recover();
    expect(runtime.getSnapshot().conversations[0].status).toBe('archived');
    await runtime.archiveConversation('c1');
    expect(runtime.getSnapshot().conversations[0]).toMatchObject({ status: 'active', version: 4n });
    expect(runtime.getSnapshot().drafts.c1.requestSnapshot).toMatchObject({
      userInput: '稍后继续', provider: 'provider-2', model: 'model-2',
    });
    expect(conversationDispatches).toHaveLength(3);
  });
  it('keeps a later authored draft when a delayed model command is applied', async () => {
    const { runtime, cache, conversationDispatches } = harness();
    await runtime.activate(session);
    await runtime.selectConversation('c1');
    await runtime.updateDraft('c1', { text: '原草稿' });
    const read = vi.spyOn(cache, 'saveDirectory').mockImplementation(async () => {});
    read.mockImplementationOnce(async () => {
      await runtime.updateDraft('c1', { text: '后续草稿', providerId: 'provider-1', modelId: 'model-1' });
    });
    await runtime.setConversationModel('c1', 'provider-2', 'model-2');
    expect(conversationDispatches).toHaveLength(1);
    expect(runtime.getSnapshot().conversations[0]).toMatchObject({ providerId: 'provider-2', modelName: 'model-2' });
    expect(runtime.getSnapshot().drafts.c1.requestSnapshot).toMatchObject({
      userInput: '后续草稿', provider: 'provider-1', model: 'model-1',
    });
  });
  it('clears deleted original Conversations, typed drafts and cache only after receipt recovery', async () => {
    const { runtime, loseReceipt, conversationDispatches, persistedDrafts, cache } = harness();
    await runtime.activate(session);
    await runtime.selectConversation('c1');
    await runtime.updateDraft('c1', { text: '待删除草稿' });
    loseReceipt();
    await expect(runtime.deleteConversations(['c1'])).rejects.toThrow('submissionOutcomeUnknown');
    expect(persistedDrafts.has('c1')).toBe(true);
    await runtime.recover();
    expect(runtime.getSnapshot()).toMatchObject({ selectedConversationId: '', drafts: {}, messages: {}, events: {} });
    expect(runtime.getSnapshot().conversations.some(item => item.conversationId === 'c1')).toBe(false);
    expect(persistedDrafts.has('c1')).toBe(false);
    expect(cache.clearConversation).toHaveBeenCalledWith('c1');
    expect(conversationDispatches).toHaveLength(1);
  });
  it('recovers update and deletion receipts once and clears deleted selection and draft projection', async () => {
    const { runtime, loseReceipt, mutationDispatches } = harness();
    await runtime.activate(session);
    const id = await runtime.createAgent('译者', '保留引用', '按原文');
    loseReceipt();
    await expect(runtime.updateAgent(id, 1n, '译者新名', '保留引用', '保留术语')).rejects.toThrow('submissionOutcomeUnknown');
    await runtime.recover();
    expect(mutationDispatches).toHaveLength(1);
    expect(runtime.getSnapshot().agents.find(agent => agent.agentId === id)).toMatchObject({ version: 2n, name: '译者新名' });
    const conversationId = await runtime.createConversation(id);
    await runtime.updateDraft(conversationId, { text: '删除前草稿' });
    loseReceipt();
    await expect(runtime.deleteAgent(id, 'a'.repeat(64))).rejects.toThrow('submissionOutcomeUnknown');
    await runtime.recover();
    expect(mutationDispatches).toHaveLength(2);
    expect(runtime.getSnapshot()).toMatchObject({ selectedAgentId: 'a1', selectedConversationId: '',
      messages: {}, events: {}, readings: {}, toolReadbacks: {} });
    expect(runtime.getSnapshot().drafts[conversationId]).toBeUndefined();
    expect(runtime.getSnapshot().agents.some(agent => agent.agentId === id)).toBe(false);
  });
  it('prepares a Peer draft without admission and leaves the original conversation draft intact', async () => {
    const { runtime, execute, createdConversations } = harness();
    await runtime.activate(session);
    await runtime.selectConversation('c1');
    await runtime.updateDraft('c1', { text: '原工作草稿' });
    const id = await runtime.prepareManagement('整理新的资料', undefined, 'c1');
    expect(id).not.toBe('c1');
    expect(createdConversations).toHaveLength(1);
    expect(runtime.getSnapshot().drafts.c1.requestSnapshot?.userInput).toBe('原工作草稿');
    expect(runtime.getSnapshot().drafts[id].requestSnapshot?.userInput).toBe('整理新的资料');
    expect(execute.mock.calls.some(([, operation]) =>
      operation.operationId === 'agent' && ['submit_turn', 'execute_turn'].includes(operation.operation))).toBe(false);
  });
  it('recovers a lost ordinary Agent creation receipt by readback without creating another object', async () => {
    const { runtime, loseReceipt, createdAgents } = harness();
    await runtime.activate(session);
    expect(runtime.getSnapshot().agents[0]!.builtinKey).toBe('peer');
    loseReceipt();
    await expect(runtime.createAgent('Research', 'Read evidence', 'Cite sources')).rejects.toThrow('submissionOutcomeUnknown');
    expect(runtime.getSnapshot().phase).toBe('stale');
    expect(createdAgents).toHaveLength(1);
    await runtime.recover();
    expect(createdAgents).toHaveLength(1);
    expect(runtime.getSnapshot().agents.find(item => item.agentId === 'created-original')?.agentConfigPrompt).toBe('Cite sources');
    expect(runtime.getSnapshot().selectedConversationId).not.toBe('created-original');
  });
  it('captures native material into the original queued request and refuses unknown material before admission', async () => {
    const handle = '01KBN0R3VHPRNAQY0BAJNMWWZT';
    const reference = create(wire.AgentAttachmentRefSchema, { attachmentId: handle, filename: 'Selected.txt',
      mimeType: 'text/plain', sizeBytes: 8n, checksum: `sha256:${'00'.repeat(32)}`, objectRef: 'oss:original',
      authorizationScope: 'conversation:c1', expiresAt: { seconds: 1999999999n } });
    const transfer = vi.fn<AgentMaterialPort['transfer']>(async () => ({ state: 'unknown', errorKey: 'mobile.agent.materialUnknown', reference: undefined }));
    const port: AgentMaterialPort = {
      pick: async () => ({ outcome: 'selected', requestId: 'request', lifecycleGeneration: 1,
        items: [{ handle, filename: 'Selected.txt', mediaKind: 'file', mimeType: 'text/plain',
          byteLength: 8, sha256Base64: btoa('\0'.repeat(32)) }] }),
      transfer, discard: vi.fn(async () => {}),
    };
    const setup = harness(port);
    await setup.runtime.activate(session);
    await setup.runtime.selectConversation('c1');
    await setup.runtime.updateDraft('c1', { text: '真实材料请求' });
    await setup.runtime.pickMaterials('c1', 'document');
    await expect(setup.runtime.submit('c1', '真实材料请求', '', '', 'blocked')).rejects.toThrow('materialNotReady');
    expect(setup.runtime.getSnapshot().phase).toBe('ready');
    expect(setup.execute.mock.calls.filter(([, operation]) => operation.operationId === 'agent'
      && operation.operation === 'submit_turn')).toHaveLength(0);
    transfer.mockResolvedValue({ state: 'ready', errorKey: '', reference });
    await setup.runtime.retryMaterial('c1', handle);
    await setup.runtime.submit('c1', '真实材料请求', '', '', 'original-material-send');
    const sent = setup.execute.mock.calls.find(([, operation]) => operation.operationId === 'agent' && operation.operation === 'submit_turn')![1];
    if (sent.operationId !== 'agent') throw new Error('original Agent operation missing');
    const request = fromBinary(wire.ExecuteTurnRequestSchema, Uint8Array.from(sent.body_bytes));
    expect(request.attachments).toEqual([reference]);
    expect(request.admissionIntent).toBe(wire.TurnAdmissionIntent.QUEUE_ONLY);
    expect(setup.runtime.getSnapshot().drafts.c1.materials).toEqual([]);
    expect(transfer).toHaveBeenLastCalledWith(session, 'c1', handle, 'resolve');
  });

  async function waitingQuestion(setup: ReturnType<typeof harness>) {
    const fact = create(wire.TurnDiagnosticToolFactSchema, {
      toolCallId: 'call-1', attemptId: 'attempt-1', approvalId: 'approval-1', decisionRevision: 3n,
      toolName: 'ask_user', status: wire.ToolCallStatus.WAITING_APPROVAL, redactedArguments: '{"prompt":"实际问题","choices":["甲","乙"]}',
    });
    setup.setTools([fact]);
    setup.stream.mockImplementation(async (_session, subscription, signal, onFrame) => {
      if (subscription.purpose === 'agent_turn' && subscription.replay_only) {
        const identity = { turnId: subscription.turn_id, conversationId: 'c1', attemptId: 'attempt-1' };
        onFrame('progress', { ...identity, seq: 1, stage: 'turn_started' });
        onFrame('snapshot', { ...identity, seq: 1, firstSequence: 1, eventCount: 1, status: 'waiting_local_tool' });
        onFrame('catchup_done', { ...identity, seq: 1 });
        return;
      }
      await new Promise<void>(resolve => {
        if (signal.aborted) resolve(); else signal.addEventListener('abort', () => resolve(), { once: true });
      });
    });
    await setup.runtime.activate(session);
    await setup.runtime.selectConversation('c1');
    await vi.waitFor(() => expect(setup.runtime.getSnapshot().toolReadbacks?.t1.replay.toolCalls[0]?.toolCallId).toBe('call-1'));
    return fact;
  }

  it('restores a question from original diagnostics, recovers a lost decision receipt, and never resends its answer', async () => {
    const setup = harness();
    await waitingQuestion(setup);
    await setup.runtime.editAnswer('c1', 't1', 'call-1', '确切回答');
    await setup.runtime.updateDraft('c1', { text: '下一轮的草稿' });
    setup.loseReceipt();
    await expect(setup.runtime.submitDecision('c1', 't1', 'call-1', true)).rejects.toThrow('submissionOutcomeUnknown');
    const pending = setup.runtime.getSnapshot().drafts.c1.decisionDrafts[0].pendingCommand!;
    expect(pending.request).toMatchObject({ case: 'decision', value: { turnId: 't1',
      request: { expectedRevision: 3n, answer: '确切回答', payloadHash: expect.stringMatching(/^[a-f0-9]{64}$/) } } });
    await setup.runtime.suspend();
    await setup.runtime.activate({ ...session, sessionId: 'reopened' });
    expect(setup.runtime.getSnapshot().drafts.c1.decisionDrafts[0]).toMatchObject({ answer: '', pendingCommand: undefined });
    expect(setup.runtime.getSnapshot().drafts.c1.requestSnapshot?.userInput).toBe('下一轮的草稿');
    expect(setup.runtime.getSnapshot().toolReadbacks?.t1.replay.toolCalls[0].decisionRevision).toBe(4n);
    expect(setup.decisionDispatches).toHaveLength(1);
    expect(setup.execute.mock.calls.filter(([, request]) => request.operationId === 'agent' && request.operation === 'submit_turn')).toHaveLength(0);
  });

  it('rejects a competing answer while retaining an answer already handled by another device', async () => {
    const setup = harness();
    const fact = await waitingQuestion(setup);
    await setup.runtime.editAnswer('c1', 't1', 'call-1', '保留回答');
    setup.setTools([{ ...fact, status: wire.ToolCallStatus.DENIED, decisionRevision: 4n }]);
    const first = setup.runtime.submitDecision('c1', 't1', 'call-1', true);
    await expect(setup.runtime.submitDecision('c1', 't1', 'call-1', false)).rejects.toThrow('submissionOutcomeUnknown');
    await expect(first).rejects.toThrow('decisionUnavailable');
    expect(setup.runtime.getSnapshot().drafts.c1.decisionDrafts[0].answer).toBe('保留回答');
    expect(setup.runtime.getSnapshot().drafts.c1.decisionDrafts[0].pendingCommand).toBeUndefined();
    expect(setup.decisionDispatches).toHaveLength(0);
  });

  it('fences a late diagnostic callback after an account change', async () => {
    const setup = harness();
    await waitingQuestion(setup);
    // Finish the initial replay's coalesced read before holding the new,
    // explicit refresh. A UI publication can precede its promise cleanup.
    await setup.runtime.refreshDecision('c1', 't1');
    const original = setup.execute.getMockImplementation()!;
    let release!: () => void;
    let blocked = false;
    setup.execute.mockImplementation(async (session, operation, signal) => {
      if (!blocked && operation.operationId === 'agent' && operation.operation === 'turn_diagnostics') {
        blocked = true;
        await new Promise<void>(resolve => { release = resolve; });
      }
      return original(session, operation, signal);
    });
    const late = setup.runtime.refreshDecision('c1', 't1');
    await vi.waitFor(() => expect(blocked).toBe(true));
    setup.runtime.fence();
    await setup.runtime.activate({ ...session, actorRef: { ptid: 'ptid:bob' } });
    release(); await late;
    expect(setup.runtime.getSnapshot().toolReadbacks).toEqual({});
    expect(setup.runtime.getSnapshot().drafts).toEqual({});
  });
  it('pages older history through one slot and reopens the current active tail at its exact cursor', async () => {
    const { runtime, cache, stream, setMessages } = harness();
    const all = Array.from({ length: 160 }, (_, i) => ({
      ...user, messageId: `m${i + 1}`, turnId: `t${i + 1}`, seq: i + 1,
      status: i === 159 ? 'streaming' : 'completed',
    }));
    let page = all.slice(-100);
    setMessages(page);
    cache.getMessageWindow = async () => ({
      messages: page, hasOlder: page[0].seq > 1, hasNewer: page.at(-1)!.seq < 160,
    });
    cache.loadMessageWindow = async () => {
      page = all.slice(0, 60); setMessages(page); return cache.getMessageWindow!('c1');
    };
    let active = 0;
    let peak = 0;
    const tails: { signal: AbortSignal; onFrame: Parameters<typeof readAgentStream>[3] }[] = [];
    stream.mockImplementation(async (_session, subscription, signal, onFrame) => {
      if (subscription.purpose !== 'agent_turn') {
        await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }));
        return;
      }
      active += 1; peak = Math.max(peak, active);
      if (subscription.replay_only) {
        const identity = { conversationId: 'c1', turnId: subscription.turn_id, attemptId: 'attempt-1' };
        onFrame('text', { ...identity, seq: 1, text: '原回答' });
        onFrame('snapshot', { ...identity, seq: 1, firstSequence: 1, eventCount: 1,
          status: subscription.turn_id === 't160' ? 'running' : 'completed' });
        onFrame('catchup_done', { ...identity, seq: 1 });
      } else {
        tails.push({ signal, onFrame });
        await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }));
      }
      active -= 1;
    });
    await runtime.activate(session); await runtime.selectConversation('c1');
    await vi.waitFor(() => expect(tails).toHaveLength(1));
    tails[0].onFrame('text', { conversationId: 'c1', turnId: 't160', attemptId: 'attempt-1', seq: 2, text: '继续' });
    await runtime.loadHistory('c1', 'older');
    await vi.waitFor(() => expect(tails).toHaveLength(2));
    const latest = stream.mock.calls.map(call => call[1]).filter(value => value.purpose === 'agent_turn' && !value.replay_only);
    expect(latest.at(-1)).toMatchObject({ turn_id: 't160', after_sequence: '2', attempt_id: 'attempt-1' });
    expect(tails[0].signal.aborted).toBe(true);
    expect(peak).toBe(1);
    expect(runtime.getSnapshot().messages.c1).toHaveLength(60);
    expect(Object.keys(runtime.getSnapshot().readings).length).toBeLessThanOrEqual(61);
    expect(runtime.getSnapshot().readings.t160.rows.some(row => row.kind === 'text' && row.text.includes('继续'))).toBe(true);
  });
  it('restores a cold older reading anchor and evicts readings outside the bounded selected page', async () => {
    const { runtime, cache, stream, setMessages } = harness();
    const all = Array.from({ length: 220 }, (_, i) => ({
      ...user, messageId: `m${i + 1}`, turnId: `t${i + 1}`, seq: i + 1, status: 'completed',
    }));
    let page = all.slice(-100);
    setMessages(page);
    cache.getMessageWindow = async () => ({
      messages: page, hasOlder: page[0].seq > 1, hasNewer: page.at(-1)!.seq < 220,
    });
    cache.loadMessageWindow = vi.fn(async (_id, direction) => {
      page = direction === 'latest' ? all.slice(-100)
        : direction === 'older' ? all.filter(message => message.seq < page[0].seq).slice(-100)
          : all.filter(message => message.seq > page.at(-1)!.seq).slice(0, 100);
      setMessages(page);
      return cache.getMessageWindow!('c1');
    });
    stream.mockImplementation(async (_session, subscription, signal, onFrame) => {
      if (subscription.purpose !== 'agent_turn') {
        await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }));
        return;
      }
      const identity = { conversationId: subscription.conversation_id, turnId: subscription.turn_id, attemptId: 'attempt-1' };
      onFrame('text', { ...identity, seq: 1, text: `原回答 ${subscription.turn_id}` });
      onFrame('done', { ...identity, seq: 2 });
      onFrame('snapshot', { ...identity, seq: 2, firstSequence: 1, eventCount: 2, status: 'completed' });
      onFrame('catchup_done', { ...identity, seq: 2 });
    });
    await runtime.activate(session); await runtime.selectConversation('c1');
    await vi.waitFor(() => expect(Object.keys(runtime.getSnapshot().readings)).toHaveLength(100));
    await runtime.loadHistory('c1', 'older');
    await vi.waitFor(() => expect(runtime.getSnapshot().readings.t21?.terminal).toBe(true));
    expect(runtime.getSnapshot().messages.c1).toHaveLength(100);
    expect(runtime.getSnapshot().history?.c1.hasNewer).toBe(true);
    expect(runtime.getSnapshot().readings.t200).toBeUndefined();
    await runtime.updateReading('c1', 't30', ['t30']);
    await runtime.suspend();
    page = all.slice(-100); setMessages(page);
    await runtime.activate({ ...session, sessionId: 'reopened' });
    expect(runtime.getSnapshot().messages.c1.some(message => message.messageId === 'm30')).toBe(true);
    expect(runtime.getSnapshot().drafts.c1.readMessageId).toBe('m30');
    expect(runtime.getSnapshot().history?.c1.hasNewer).toBe(true);
    await runtime.loadHistory('c1', 'latest');
    expect(runtime.getSnapshot().messages.c1.at(-1)?.seq).toBe(220);
    expect(runtime.getSnapshot().history?.c1.hasNewer).toBe(false);
  });
  it('restores a cold page against authority and removes foreign and missing locations', async () => {
    const { runtime, setView } = harness();
    setView(create(AgentViewCheckpointSchema, {
      current: { page: 'conversation', agentId: 'a1', conversationId: 'c1' }, activePrimary: true, homePane: 'tasks',
      backStack: [
        { page: 'home', agentId: 'a1' },
        { page: 'conversation', agentId: 'a1', conversationId: 'deleted' },
        { page: 'profile', profileAgentId: 'foreign' },
      ],
      managementOrigin: { page: 'conversation', agentId: 'a1', conversationId: 'c1' },
      managementBackStack: [{ page: 'home', agentId: 'a1' }, { page: 'profile', profileAgentId: 'foreign' }],
    }));
    await runtime.activate(session);
    expect(runtime.getSnapshot()).toMatchObject({
      selectedAgentId: 'a1', selectedConversationId: 'c1',
      viewCheckpoint: { homePane: 'tasks', activePrimary: true, backStack: [{ page: 'home', agentId: 'a1' }],
        managementOrigin: { page: 'conversation', conversationId: 'c1' }, managementBackStack: [{ page: 'home', agentId: 'a1' }] },
    });
    runtime.fence();
    await runtime.activate({ ...session, actorRef: { ptid: 'ptid:bob' } });
    expect(runtime.getSnapshot().viewCheckpoint?.current).toBeUndefined();
    expect(runtime.getSnapshot().viewCheckpoint?.managementOrigin).toBeUndefined();
    expect(runtime.getSnapshot().viewCheckpoint?.managementBackStack).toEqual([]);
    expect(runtime.getSnapshot().selectedConversationId).toBe('');
  });

  it('saves inherited queue model fields as empty overrides and rejects half or unavailable tuples', async () => {
    const { runtime, execute, setQueue } = harness();
    setQueue(create(wire.ListQueuedTurnsResponseSchema, {
      conversationVersion: 3n, queueCapacity: 8, paused: true,
      entries: [{ queueEntryId: 'q1', admittedTurnId: 't2', revision: 2n, requestSnapshot: {
        conversationId: 'c1', agentId: 'a1', provider: 'provider-1', model: 'model-1',
        userInput: '原请求', clientIdempotencyKey: 'original-key',
      } }],
    }));
    await runtime.activate(session); await runtime.selectConversation('c1');
    await runtime.beginQueueEdit('c1', 'q1');
    await expect(runtime.saveQueueEdit('c1', '新请求', 'provider-1', '', [])).rejects.toThrow('modelUnavailable');
    await expect(runtime.saveQueueEdit('c1', '新请求', 'missing', 'missing', [])).rejects.toThrow('modelUnavailable');
    await runtime.saveQueueEdit('c1', '新请求', '', '', []);
    const operation = execute.mock.calls.map(call => call[1]).find(item =>
      item.operationId === 'agent' && item.operation === 'queue_edit')!;
    if (operation.operationId !== 'agent') throw new Error('wrong operation');
    const input = fromBinary(wire.EditQueuedTurnRequestSchema, Uint8Array.from(operation.body_bytes));
    expect(input.requestSnapshot).toMatchObject({ provider: '', model: '', userInput: '新请求', clientIdempotencyKey: 'original-key' });
  });

  it('replays every loaded original turn serially through the single native slot', async () => {
    const { runtime, stream, setMessages } = harness();
    setMessages(Array.from({ length: 75 }, (_, index) => [
      { ...user, messageId: `request-${index + 1}`, turnId: `t${index + 1}`, seq: index * 2 + 1 },
      { ...user, messageId: `answer-${index + 1}`, turnId: `t${index + 1}`,
        role: 'assistant' as const, status: 'completed' as const, seq: index * 2 + 2 },
    ]).flat());
    let activeReaders = 0;
    let peakReaders = 0;
    stream.mockImplementation(async (_session, subscription, signal, onFrame) => {
      if (subscription.purpose !== 'agent_turn') {
        await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }));
        return;
      }
      activeReaders += 1; peakReaders = Math.max(peakReaders, activeReaders);
      const identity = { conversationId: subscription.conversation_id, turnId: subscription.turn_id, attemptId: 'attempt-1' };
      onFrame('progress', { ...identity, seq: 1, stage: 'turn_started' });
      onFrame('text', { ...identity, seq: 2, text: `原事件 ${subscription.turn_id}` });
      onFrame('done', { ...identity, seq: 3 });
      onFrame('snapshot', { ...identity, seq: 3, firstSequence: 1, eventCount: 3,
        text: '不能替换原事件', status: 'completed' });
      onFrame('catchup_done', { ...identity, seq: 3 });
      activeReaders -= 1;
    });
    await runtime.activate(session); await runtime.selectConversation('c1');
    await vi.waitFor(() => expect(Object.keys(runtime.getSnapshot().events)).toHaveLength(75));
    const replayRequests = stream.mock.calls.map(call => call[1]).filter(item => item.purpose === 'agent_turn');
    expect(replayRequests).toHaveLength(75);
    expect(replayRequests.every(item => item.purpose === 'agent_turn' && item.replay_only && item.after_sequence === '0')).toBe(true);
    expect(peakReaders).toBe(1);
    runtime.fence();
  });

  it('persists reading position locally without opening a Station read-receipt write cycle', async () => {
    const { runtime, execute, persistedDrafts } = harness();
    await runtime.activate(session); await runtime.selectConversation('c1');
    const before = execute.mock.calls.length;
    await runtime.updateReading('c1', 't1', ['t1', 't1', 'unknown-turn']);
    expect(execute.mock.calls.length).toBe(before);
    expect(persistedDrafts.get('c1')?.payload).toMatchObject({
      case: 'agent', value: { readMessageId: 'm1', expandedProcessIds: ['t1'] },
    });
    await expect(runtime.updateReading('c1', 'foreign-turn', [])).rejects.toThrow('readPositionMissing');
    await runtime.activate({ ...session, sessionId: 'session-2' });
    expect(runtime.getSnapshot().drafts.c1).toMatchObject({ readMessageId: 'm1', expandedProcessIds: ['t1'] });
    runtime.fence();
  });

  it('persists an exact assistant or legacy-message anchor and refuses another Turn or tool message', async () => {
    const { runtime, setMessages, persistedDrafts } = harness();
    setMessages([
      { messageId: 'request', conversationId: 'c1', turnId: 't1', role: 'user', content: 'request', seq: 1, createdAt: '', updatedAt: '' },
      { messageId: 'answer', conversationId: 'c1', turnId: 't1', role: 'assistant', content: 'answer', seq: 2, createdAt: '', updatedAt: '' },
      { messageId: 'tool', conversationId: 'c1', turnId: 't1', role: 'tool', content: 'result', seq: 3, createdAt: '', updatedAt: '' },
      { messageId: 'legacy', conversationId: 'c1', role: 'assistant', content: 'legacy', seq: 4, createdAt: '', updatedAt: '' },
    ]);
    await runtime.activate(session); await runtime.selectConversation('c1');
    await runtime.updateReading('c1', 't1', ['t1'], 'answer');
    expect(runtime.getSnapshot().drafts.c1.readMessageId).toBe('answer');
    await expect(runtime.updateReading('c1', 'another-turn', [], 'answer')).rejects.toThrow('readPositionMissing');
    await expect(runtime.updateReading('c1', 't1', [], 'tool')).rejects.toThrow('readPositionMissing');
    expect(runtime.getSnapshot().drafts.c1.readMessageId).toBe('answer');
    await runtime.updateReading('c1', 'legacy', [], 'legacy');
    expect(persistedDrafts.get('c1')?.payload).toMatchObject({ case: 'agent', value: { readMessageId: 'legacy' } });
    runtime.fence();
  });

  it('restores the exact attempt/text cursor separately from the original Task event cursor', async () => {
    const { runtime, readers, taskCursors } = harness();
    await runtime.activate(session); await runtime.selectConversation('c1');
    await vi.waitFor(() => expect(readers.some(item => item.subscription.purpose === 'agent_turn')).toBe(true));
    const reader = readers.find(item => item.subscription.purpose === 'agent_turn')!;
    reader.onFrame('text', { turnId: 't1', conversationId: 'c1', attemptId: 'attempt-1', seq: 9, text: '保留部分输出' });
    reader.onFrame('snapshot', { turnId: 't1', conversationId: 'c1', attemptId: 'attempt-1',
      seq: 9, firstSequence: 9, eventCount: 1, status: 'running', text: '保留部分输出' });
    await vi.waitFor(() => expect(runtime.getSnapshot().drafts.c1?.turnEventSequence).toBe(9n));
    taskCursors.set('task-1', 27n);
    await runtime.activate({ ...session, sessionId: 'session-2' });
    await vi.waitFor(() => expect(readers.filter(item => item.subscription.purpose === 'agent_turn').at(-1)?.subscription).toMatchObject({
      purpose: 'agent_turn', attempt_id: 'attempt-1', after_sequence: '9',
    }));
    expect(readers.filter(item => item.subscription.purpose === 'agent_events').at(-1)?.subscription)
      .toMatchObject({ task_id: 'task-1', after_event_seq: '27' });
    expect(runtime.getSnapshot().events.t1?.find(item => item.payload.case === 'snapshot')?.payload)
      .toMatchObject({ case: 'snapshot', value: { text: '保留部分输出' } });
    runtime.fence();
  });

  it('coalesces text frames and saves received output before suspending', async () => {
    const { runtime, readers, cachedReaders } = harness();
    await runtime.activate(session); await runtime.selectConversation('c1');
    await vi.waitFor(() => expect(readers.some(item => item.subscription.purpose === 'agent_turn')).toBe(true));
    const reader = readers.find(item => item.subscription.purpose === 'agent_turn')!;
    const changes = vi.fn();
    const unsubscribe = runtime.subscribe(changes);
    for (let seq = 1; seq <= 20; seq += 1) reader.onFrame('text', {
      turnId: 't1', conversationId: 'c1', attemptId: 'attempt-1', seq, text: `${seq} `,
    });
    expect(changes).not.toHaveBeenCalled();
    await runtime.suspend();
    expect(cachedReaders.get('c1')).toMatchObject({ turnId: 't1', sequence: 20n });
    expect(cachedReaders.get('c1')?.events).toHaveLength(20);
    expect(runtime.getSnapshot().phase).toBe('stale');
    unsubscribe(); runtime.fence();
  });

  it('runs a trailing authoritative refresh for directory events received during an in-flight refresh', async () => {
    const { runtime, readers, execute, taskCursors } = harness();
    await runtime.activate(session); await runtime.selectConversation('c1');
    const reader = readers.filter(item => item.subscription.purpose === 'agent_events').at(-1)!;
    const original = execute.getMockImplementation()!;
    let release!: () => void;
    let blocked = false;
    let lists = 0;
    const barrier = new Promise<void>(resolve => { release = resolve; });
    execute.mockImplementation(async (...args) => {
      if (args[1].operationId === 'agent' && args[1].operation === 'list') {
        lists += 1;
        if (lists === 1) { blocked = true; await barrier; }
      }
      return original(...args);
    });
    reader.onFrame('agent.turn.started', { agent_id: 'a1', actor_ptid: session.actorRef.ptid,
      metadata: { task_id: 'task-1', event_seq: '11' } });
    await vi.waitFor(() => expect(blocked).toBe(true));
    reader.onFrame('agent.turn.completed', { agent_id: 'a1', actor_ptid: session.actorRef.ptid,
      metadata: { task_id: 'task-1', event_seq: '12' } });
    release();
    await vi.waitFor(() => expect(taskCursors.get('task-1')).toBe(12n));
    expect(lists).toBe(2);
    expect(runtime.getSnapshot().drafts.c1?.directoryEventSequence).toBe(12n);
    runtime.fence();
  });

  it('keeps REST read/write readiness when a background realtime stream drops after ready', async () => {
    const { runtime, readers } = harness();
    await runtime.activate(session);
    await runtime.selectConversation('c1');
    await vi.waitFor(() => expect(readers.some(item => item.subscription.purpose === 'agent_directory')).toBe(true));
    const directory = readers.find(item => item.subscription.purpose === 'agent_directory')!;
    directory.fail(new Error('mobile.agent.directoryStreamFailed'));
    await vi.waitFor(() => expect(runtime.getSnapshot().error).toBe('mobile.agent.directoryStreamFailed'));
    // A background stream outage must not downgrade the runtime to stale/offline.
    expect(runtime.getSnapshot().phase).toBe('ready');
    // The write gate stays open: submit must reach admission, not reconcileRequired.
    await expect(runtime.submit('c1', '断线后仍可发送', 'provider-1', 'model-1', 'live-after-drop'))
      .resolves.toBeUndefined();
    expect(runtime.getSnapshot().phase).toBe('ready');
    runtime.fence();
  });

  it('does not pin reconnects to one second when every realtime stream closes immediately', async () => {
    vi.useFakeTimers();
    try {
      const setup = harness();
      // Mirror the broken proxy: each SSE subscription rejects at once.
      setup.stream.mockImplementation(async () => { throw new Error('mobile.agent.streamUnavailable'); });
      await setup.runtime.activate(session);
      await setup.runtime.selectConversation('c1');
      const directoryCalls = () => setup.stream.mock.calls
        .filter(([, subscription]) => (subscription as { purpose?: string })?.purpose === 'agent_directory').length;
      const baseline = directoryCalls();
      await vi.advanceTimersByTimeAsync(30_000);
      // One agent_directory subscription per reconnect round. Exponential
      // backoff (1,2,4,8,15s...) allows ~5 rounds in 30s; a reset-on-success/
      // handshake 1s loop would allow ~30.
      expect(directoryCalls() - baseline).toBeLessThan(12);
      setup.runtime.fence();
    } finally {
      vi.useRealTimers();
    }
  });

  it('binds subject-owned identity and preserves selection/history during credential refresh', async () => {
    const { runtime } = harness();
    await runtime.activate(session);
    await runtime.selectConversation('c1');
    const observed: string[] = [];
    runtime.subscribe(() => observed.push(runtime.getSnapshot().selectedConversationId));
    await runtime.activate({ ...session, sessionId: 'session-2' });
    expect(observed).not.toContain('');
    expect(runtime.getSnapshot().messages.c1).toEqual([user]);
    runtime.fence();
  });

  it('drops old reader callbacks immediately when switching actors', async () => {
    const { runtime, readers } = harness();
await runtime.activate(session); await runtime.selectConversation('c1');
    await vi.waitFor(() => expect(readers.some(item => item.subscription.purpose === 'agent_turn')).toBe(true));
    const previous = readers.find(item => item.subscription.purpose === 'agent_turn')!;
    runtime.fence();
    await runtime.activate({ ...session, actorRef: { ptid: 'ptid:bob' } });
    previous.onFrame('text', { turnId: 't1', conversationId: 'c1', seq: 2, text: '旧账号内容' });
    expect(runtime.getSnapshot().events).toEqual({});
    expect(previous.signal.aborted).toBe(true);
    runtime.fence();
  });

  it('captures explicit model/provider and QUEUE_ONLY in the original admission request', async () => {
    const { runtime, execute } = harness();
    await runtime.activate(session);
    await runtime.selectConversation('c1');
    await runtime.submit('c1', '新的请求', 'provider-1', 'model-1', 'command-original');
    const operation = execute.mock.calls.find(call => call[1].operationId === 'agent' && call[1].operation === 'submit_turn')?.[1];
    if (!operation || operation.operationId !== 'agent') throw new Error('missing submission');
    expect(fromBinary(wire.ExecuteTurnRequestSchema, Uint8Array.from(operation.body_bytes))).toMatchObject({
      conversationId: 'c1', agentId: 'a1', userInput: '新的请求',
      provider: 'provider-1', model: 'model-1', clientIdempotencyKey: 'command-original',
      admissionIntent: wire.TurnAdmissionIntent.QUEUE_ONLY,
    });
    runtime.fence();
  });

  it('queries the original uncertain submission before reopening admission without sending again', async () => {
    const { runtime, execute, loseReceipt } = harness();
    await runtime.activate(session); await runtime.selectConversation('c1');
    await runtime.updateDraft('c1', { text: '原请求' });
    loseReceipt();
    await expect(runtime.submit('c1', '原请求', 'provider-1', 'model-1', 'original-uncertain')).rejects.toThrow('submissionOutcomeUnknown');
    expect(runtime.getSnapshot().drafts.c1?.pendingCommandId).toBe('original-uncertain');
    await runtime.updateDraft('c1', { text: '后续草稿' });
    await runtime.recover();
    expect(execute.mock.calls.filter(call => call[1].operationId === 'agent' && call[1].operation === 'submit_turn')).toHaveLength(1);
    expect(runtime.getSnapshot()).toMatchObject({
      phase: 'ready', drafts: { c1: { requestSnapshot: { userInput: '后续草稿' }, pendingCommandId: '' } },
    });
    runtime.fence();
  });

  it('retains history and closes writes after a failed authoritative read', async () => {
    const { runtime, execute } = harness();
    await runtime.activate(session); await runtime.selectConversation('c1');
    execute.mockRejectedValueOnce(new Error('offline'));
    await expect(runtime.recover()).rejects.toThrow('offline');
    expect(runtime.getSnapshot().messages.c1).toEqual([user]);
    await expect(runtime.submit('c1', '不复制未知结果', 'provider-1', 'model-1', 'command-2')).rejects.toThrow('reconcileRequired');
    runtime.fence();
  });

  it('updates an original terminal snapshot at the same sequence without duplicating text', async () => {
    const { runtime, readers } = harness();
    await runtime.activate(session); await runtime.selectConversation('c1');
    await vi.waitFor(() => expect(readers.some(item => item.subscription.purpose === 'agent_turn')).toBe(true));
    const reader = readers.find(item => item.subscription.purpose === 'agent_turn')!;
    reader.onFrame('text', { turnId: 't1', conversationId: 'c1', attemptId: 'a1', seq: 1, text: '部分结果' });
    reader.onFrame('snapshot', { turnId: 't1', conversationId: 'c1', attemptId: 'a1',
      seq: 1, firstSequence: 1, eventCount: 1, text: '部分结果', status: 'running' });
    reader.onFrame('snapshot', { turnId: 't1', conversationId: 'c1', attemptId: 'a1',
      seq: 1, firstSequence: 1, eventCount: 1, text: '部分结果', status: 'cancelled' });
    expect(runtime.getSnapshot().events.t1).toHaveLength(2);
    expect(runtime.getSnapshot().events.t1?.find(event => event.payload.case === 'snapshot')?.payload).toMatchObject({
      case: 'snapshot', value: { status: wire.TurnStatus.CANCELLED },
    });
    runtime.fence();
  });

  it('pauses before editing and commits the complete original snapshot with immutable identity', async () => {
    const { runtime, execute, setQueue } = harness();
    const frozen = create(wire.ExecuteTurnRequestSchema, {
      conversationId: 'c1', agentId: 'a1', clientIdempotencyKey: 'original-enqueue',
      userInput: '原请求', provider: 'provider-1', model: 'model-1',
      clientCapabilitySessionId: 'original-device', admissionIntent: wire.TurnAdmissionIntent.QUEUE_ONLY,
      attachments: [
        { attachmentId: 'file-keep', objectRef: 'opaque:keep', filename: 'keep.txt' },
        { attachmentId: 'file-remove', objectRef: 'opaque:remove', filename: 'remove.txt' },
      ],
    });
    setQueue(create(wire.ListQueuedTurnsResponseSchema, {
      conversationVersion: 3n, queueCapacity: 8,
      entries: [{ queueEntryId: 'q1', admittedTurnId: 't2', revision: 2n, requestSnapshot: frozen }],
    }));
    await runtime.activate(session); await runtime.selectConversation('c1');
    const edit = await runtime.beginQueueEdit('c1', 'q1');
    expect(edit.wasPaused).toBe(false);
    expect(runtime.getSnapshot().queue.c1?.paused).toBe(true);
    await runtime.saveQueueEdit('c1', '编辑后的请求', 'provider-2', 'model-2', ['file-keep']);
    const calls = execute.mock.calls.map(call => call[1]).filter(item => item.operationId === 'agent');
    const controls = calls.filter(item => item.operation === 'queue_control').map(item =>
      fromBinary(wire.ControlTurnQueueRequestSchema, Uint8Array.from(item.body_bytes)));
    expect(controls.map(item => item.action)).toEqual([wire.TurnQueueControlAction.PAUSE, wire.TurnQueueControlAction.RESUME]);
    const operation = calls.find(item => item.operation === 'queue_edit')!;
    const input = fromBinary(wire.EditQueuedTurnRequestSchema, Uint8Array.from(operation.body_bytes));
    expect(input).toMatchObject({ queueEntryId: 'q1', expectedEntryRevision: 2n, expectedConversationVersion: 4n });
    expect(input.requestSnapshot).toMatchObject({
      userInput: '编辑后的请求', provider: 'provider-2', model: 'model-2',
      clientIdempotencyKey: 'original-enqueue', clientCapabilitySessionId: 'original-device',
      attachments: [{ attachmentId: 'file-keep', objectRef: 'opaque:keep' }],
    });
    expect(runtime.getSnapshot().queue.c1?.paused).toBe(false);
    runtime.fence();
  });

  it('binds stop-all and run-now to observed original Turn and entry revisions', async () => {
    const { runtime, execute, setQueue } = harness();
    setQueue(create(wire.ListQueuedTurnsResponseSchema, {
      conversationVersion: 7n, queueCapacity: 8,
      entries: [{ queueEntryId: 'q2', admittedTurnId: 't2', revision: 5n }],
    }));
    await runtime.activate(session); await runtime.selectConversation('c1');
    await runtime.stop('c1', 't1', true, 'original-stop-command');
    await runtime.runQueuedNow('c1', 'q2', 't1');
    const controls = execute.mock.calls.map(call => call[1]).filter(item =>
      item.operationId === 'agent' && item.operation === 'queue_control');
    expect(controls).toHaveLength(2);
    if (controls[0]!.operationId !== 'agent' || controls[1]!.operationId !== 'agent') throw new Error('wrong operation');
    expect(fromBinary(wire.ControlTurnQueueRequestSchema, Uint8Array.from(controls[0]!.body_bytes))).toMatchObject({
      action: wire.TurnQueueControlAction.STOP_ALL, currentTurnId: 't1',
      idempotencyKey: 'original-stop-command', expectedConversationVersion: 7n,
    });
    expect(fromBinary(wire.ControlTurnQueueRequestSchema, Uint8Array.from(controls[1]!.body_bytes))).toMatchObject({
      action: wire.TurnQueueControlAction.RUN_NOW, currentTurnId: 't1',
      queueEntryId: 'q2', expectedEntryRevision: 5n,
    });
    runtime.fence();
  });
});
