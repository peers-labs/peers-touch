import { clone, create } from '@bufbuild/protobuf';
import { invoke } from '@tauri-apps/api/core';
import type { AgentChatCache, CachedAgentMessage, TurnReadingRecord } from '@peers-touch/client-chat-core';

import type { MobileRuntimeContext, MobileRuntimeDescriptor } from '../app/lifecycle/types';
import { isAccessGranted, type MobileAuthSession } from '../features/auth/authSession';
import { mobileAuthScopeKey } from '../features/auth/mobileAuthIdentity';
import { useAuthStore } from '../features/auth/authStore';
import {
  TurnAdmissionIntent, TurnAdmissionStatus, TurnQueueControlAction, TurnStatus,
  ExecuteTurnRequestSchema, TurnQueueEntrySchema,
  EditQueuedTurnRequestSchema, CancelQueuedTurnRequestSchema, ControlTurnQueueRequestSchema,
  type Agent, type Conversation, type ListQueuedTurnsResponse, type TurnQueueEntry,
} from '../gen/proto/domain/agent/agent_pb';
import { AgentCommandSchema, type AgentCommand, type LookupAgentCommandResponse } from '../gen/proto/domain/agent/agent_command_pb';
import { SubmitToolApprovalDecisionRequestSchema, ToolApprovalDecisionErrorCode } from '../gen/proto/domain/agent/agent_config_pb';
import type { AvailableModelInfo, RuntimeDefault } from '../gen/proto/domain/agent/provider_pb';
import type { TurnStreamEvent } from '../gen/proto/domain/agent/turn_stream_pb';
import { AgentQueueEditDraftSchema, AgentViewCheckpointSchema, type AgentDraftPayload, type AgentViewCheckpoint } from '../gen/proto/domain/mobile/reliability_pb';
import { createMobileAgentCache, type MobileAgentCache, type AgentReaderCheckpoint } from '../services/gateways/agentCache';
import { createAgentGateway, type AgentGateway } from '../services/gateways/agentGateway';
import { decodeAgentTurnFrame, readAgentStream } from '../services/gateways/agentRealtime';
import { createAgentDirectoryEvents, saveAgentDirectoryCursor } from './agentDirectoryEvents';
import { secureRandomUuid } from '../utils/randomIdentity';
import { assertSessionWriteAdmission } from './sessionRuntime';
import { createAgentDrafts } from './agentDrafts';
import { AgentCommandRejectedError, createAgentCommands, type AgentCommandPort } from './agentCommands';
import { registerAgentCommandRecovery, type DraftRestorationPort } from './commandRuntime';
import { consumeAgentTurnReading, readAgentTurn, retainAgentEvents } from './agentEvents';
import { validateAgentViewCheckpoint } from './agentViewCheckpoint';
import { agentDecisionHash, readAgentDecisions, readAgentQuestion, type AgentToolReadback } from './agentDecisions';
import { createAgentMaterials } from './agentMaterials';
import type { AgentMaterialPort, AgentPickerCapability } from '../services/agentMaterials';
import { createAgentArtifacts, type AgentArtifactSnapshot } from './agentArtifacts';
import type { AgentArtifactPort } from '../services/agentArtifacts';
import { createAgentManagement } from './agentManagement';
import { createAgentConversations } from './agentConversations';
import { readAgentDirectory } from './agentDirectory';
import { createAgentSearch, type AgentSearchSnapshot } from './agentSearch';
import { findAgentHistoryWindow, findAgentReadingMessage } from './agentHistoryWindow';
import { createAgentReminders, type AgentReminderSnapshot } from './agentReminders';
import type { AgentManagementTarget } from './agentManagement';
import { createAgentTools, originalAgentToolView, type AgentToolViewSnapshot } from './agentTools';
import { agentPlatformReceiptHints, type AgentPlatformReceiptHint } from './agentPlatformEffects';

function decisionReceiptError(code: ToolApprovalDecisionErrorCode): string {
  switch (code) {
    case ToolApprovalDecisionErrorCode.STALE_REVISION: return 'mobile.agent.decisionChanged';
    case ToolApprovalDecisionErrorCode.EXPIRED: return 'mobile.agent.decisionExpired';
    case ToolApprovalDecisionErrorCode.EXECUTOR_UNAVAILABLE: return 'mobile.agent.decisionExecutorUnavailable';
    case ToolApprovalDecisionErrorCode.CONNECTOR_UNAVAILABLE: return 'mobile.agent.decisionConnectorUnavailable';
    default: return 'mobile.agent.decisionRejected';
  }
}

export interface MobileAgentRuntimeSnapshot {
  readonly session: MobileAuthSession | null;
  readonly generation: number;
  readonly phase: 'inactive' | 'loading' | 'ready' | 'stale' | 'failed';
  readonly error: string;
  readonly agents: readonly Agent[];
  readonly conversations: readonly Conversation[];
  readonly messages: Readonly<Record<string, readonly CachedAgentMessage[]>>;
  readonly queue: Readonly<Record<string, ListQueuedTurnsResponse>>;
  readonly events: Readonly<Record<string, readonly TurnStreamEvent[]>>;
  readonly readings: Readonly<Record<string, TurnReadingRecord>>;
  readonly history?: Readonly<Record<string, { hasOlder: boolean; hasNewer: boolean; loading: boolean; revision: number }>>;
  readonly models: readonly AvailableModelInfo[];
  readonly runtimeDefault: RuntimeDefault | undefined;
  readonly selectedAgentId: string;
  readonly selectedConversationId: string;
  readonly submitting: boolean;
  readonly drafts: Readonly<Record<string, AgentDraftPayload>>;
  readonly viewCheckpoint?: AgentViewCheckpoint;
  readonly toolReadbacks?: Readonly<Record<string, AgentToolReadback>>;
  readonly artifacts?: AgentArtifactSnapshot;
  readonly search?: AgentSearchSnapshot;
  readonly reminders?: AgentReminderSnapshot;
  readonly toolView?: AgentToolViewSnapshot;
}

type RuntimeDependencies = {
  gateway: (session: MobileAuthSession) => AgentGateway;
  cache: (session: MobileAuthSession, gateway: AgentGateway, signal: AbortSignal) => AgentChatCache & Partial<MobileAgentCache>;
  stream: typeof readAgentStream;
  assertWrite: typeof assertSessionWriteAdmission;
  draftPort?: DraftRestorationPort;
  commandPort?: (session: MobileAuthSession) => AgentCommandPort;
  materialPort?: AgentMaterialPort;
  artifactPort?: AgentArtifactPort;
  platformChanged?: (session: MobileAuthSession, signal: AbortSignal, domains: readonly AgentPlatformReceiptHint['domain'][]) => Promise<void>;
};

const empty = (generation = 0): MobileAgentRuntimeSnapshot => ({
  session: null, generation, phase: 'inactive', error: '', agents: [], conversations: [],
  messages: {}, queue: {}, events: {}, readings: {}, models: [], runtimeDefault: undefined,
  selectedAgentId: '', selectedConversationId: '', submitting: false, drafts: {},
  toolReadbacks: {}, history: {}, viewCheckpoint: undefined,
});

/** Session lifetime owns reads and active streams; pages only consume it. */
export function createAgentRuntime(deps: RuntimeDependencies = {
  gateway: createAgentGateway, cache: createMobileAgentCache,
  stream: readAgentStream, assertWrite: assertSessionWriteAdmission,
}) {
  let snapshot = empty();
  const listeners = new Set<() => void>();
  let scope = new AbortController();
  let turnReader: AbortController | null = null;
  let directoryReader: AbortController | null = null;
  const directoryEvents = createAgentDirectoryEvents(deps.stream);
  let followedTurn = '';
  let followedConversation = '';
  let gateway: AgentGateway | null = null;
  let cache: (AgentChatCache & Partial<MobileAgentCache>) | null = null;
  let commands: ReturnType<typeof createAgentCommands> | null = null;
  let unregisterCommandRecovery: (() => void) | null = null;
  let selectionEpoch = 0;
  let reconcileInFlight: Promise<void> | null = null;
  let directoryDirty = false;
  let eventTimer: ReturnType<typeof setTimeout> | null = null;
  let liveRetryTimer: ReturnType<typeof setTimeout> | null = null;
  let liveRetryAttempt = 0;
  let eventWrites: Promise<void> = Promise.resolve();
  let viewWrites: Promise<void> = Promise.resolve();
  const readerCheckpoints = new Map<string, AgentReaderCheckpoint & { conversationId: string }>();
  const platformReceipts = new Set<string>();
  const readerReadings = new Map<string, TurnReadingRecord>();
  const dirtyReaders = new Set<string>();
  const queueEdits = new Map<string, { entry: TurnQueueEntry; wasPaused: boolean }>();
  const toolReads = new Map<string, Promise<void>>();
  let toolReadOperations: Promise<void> = Promise.resolve();
  const decisionWrites = new Set<string>();
  const publish = (next: Partial<MobileAgentRuntimeSnapshot>) => {
    snapshot = { ...snapshot, ...next };
    listeners.forEach(listener => listener());
  };
  const current = (generation: number) => !scope.signal.aborted && generation === snapshot.generation;
  const requireActive = () => {
    if (!gateway || !cache || !snapshot.session || scope.signal.aborted) throw new Error('mobile.agent.runtimeInactive');
    return { gateway, cache, session: snapshot.session, generation: snapshot.generation, signal: scope.signal };
  };
  const drafts = createAgentDrafts((conversationId, draft) => {
    publish({ drafts: { ...snapshot.drafts, [conversationId]: draft } });
    if (draft.queueEdit?.originalEntry) queueEdits.set(conversationId, {
      entry: draft.queueEdit.originalEntry, wasPaused: draft.queueEdit.wasPaused,
    });
    else queueEdits.delete(conversationId);
  }, error => publish({ error: errorText(error) }), deps.draftPort);
  const errorText = (error: unknown) => error instanceof Error ? error.message : 'mobile.agent.requestFailed';
  const markStale = (generation: number, error: unknown) => {
    if (current(generation)) publish({ phase: 'stale', error: errorText(error), submitting: false });
  };
  const clearLiveRetry = () => {
    if (liveRetryTimer) clearTimeout(liveRetryTimer);
    liveRetryTimer = null;
  };
  // Backoff only resets when a realtime frame proves the stream is healthy.
  // A successful REST reconcile must NOT reset it: on deployments where SSE
  // opens and closes immediately, resetting there would pin reconnects to the
  // minimum interval and flood the station with directory/list calls.
  const markLiveStreamHealthy = () => { liveRetryAttempt = 0; };
  // A background realtime stream dropping after the directory is ready must not
  // revoke REST read/write readiness: commands still travel over HTTP. Keep the
  // runtime ready, surface a dismissible live warning, and reconnect with
  // bounded backoff while a REST reconcile catches the missed changes.
  const scheduleLiveReconnect = (generation: number) => {
    if (liveRetryTimer || !current(generation) || snapshot.phase !== 'ready') return;
    const delayMs = Math.min(1000 * 2 ** liveRetryAttempt, 15_000);
    liveRetryAttempt += 1;
    liveRetryTimer = setTimeout(() => {
      liveRetryTimer = null;
      void reconnectLive(generation);
    }, delayMs);
  };
  const reconnectLive = async (generation: number) => {
    if (!current(generation) || snapshot.phase !== 'ready') return;
    try {
      await readDirectory();
      if (!current(generation)) return;
      await requireCommands().reconcile();
      if (snapshot.selectedConversationId) await readConversation(snapshot.selectedConversationId);
      if (!current(generation)) return;
      publish({ error: '' });
      tailDirectory(snapshot.selectedAgentId);
      const messages = snapshot.messages[snapshot.selectedConversationId] ?? [];
      const activeTurn = [...messages].reverse()
        .find(item => item.turnId && ['pending', 'streaming'].includes(item.status ?? ''));
      if (activeTurn?.turnId) tailTurn(snapshot.selectedConversationId, activeTurn.turnId);
    } catch (error) {
      if (current(generation) && snapshot.phase === 'ready') {
        publish({ error: errorText(error) });
        scheduleLiveReconnect(generation);
      }
    }
  };
  const reportLiveStreamFailure = (generation: number, error: unknown) => {
    if (!current(generation)) return;
    if (snapshot.phase !== 'ready') { markStale(generation, error); return; }
    publish({ error: errorText(error) });
    scheduleLiveReconnect(generation);
  };
  const materials = createAgentMaterials({
    drafts, active: requireActive, current, report: error => publish({ error: errorText(error) }),
  }, deps.materialPort);
  const artifacts = createAgentArtifacts({
    active: requireActive, current, publish: artifacts => publish({ artifacts }),
    save: catalogs => requireActive().cache.saveArtifacts?.(catalogs) ?? Promise.resolve(),
  }, deps.artifactPort);
  const search = createAgentSearch({ active: requireActive, current, publish: search => publish({ search }) });
  const reminders = createAgentReminders({
    active: requireActive, current, publish: reminders => publish({ reminders }),
    ownsAgent: id => snapshot.agents.some(agent => agent.agentId === id && agent.ownerActorPtid === snapshot.session?.actorRef.ptid),
  });
  const toolView = createAgentTools({
    active: requireActive, current, publish: toolView => publish({ toolView }),
    original: target => target.conversationId === snapshot.selectedConversationId
      && snapshot.conversations.some(item => item.conversationId === target.conversationId)
      && !!snapshot.readings[target.turnId]?.rows.some(row => row.kind === 'tool_call'
        && row.callId === target.toolCallId && String(row.sequence) === target.sequence)
      && (!target.resultSequence || !!snapshot.readings[target.turnId]?.rows.some(row => row.kind === 'tool_result'
        && row.callId === target.toolCallId && String(row.sequence) === target.resultSequence))
      && originalAgentToolView(target, snapshot.events[target.turnId] ?? []),
  });
  const management = createAgentManagement({
    active: requireActive, current, ready: () => snapshot.phase === 'ready',
    assertWrite: deps.assertWrite, submit: submitCommand, refresh: readDirectory,
    snapshot: () => snapshot, createConversation,
    busy: () => snapshot.submitting, pending: submitting => publish({ submitting, error: submitting ? '' : snapshot.error }),
    seedDraft: async (conversationId, text) => {
      await drafts.edit(conversationId, draft => {
        if (!draft.requestSnapshot || draft.requestSnapshot.userInput.trim()
          || draft.requestSnapshot.attachments.length || draft.materials.length || draft.queueEdit || draft.pendingCommandId) {
          throw new Error('mobile.agent.managementDraftChanged');
        }
        draft.requestSnapshot.userInput = text;
      });
    },
  });
  const conversations = createAgentConversations({
    active: requireActive, current, ready: () => snapshot.phase === 'ready', assertWrite: deps.assertWrite,
    submit: submitCommand, refresh: readDirectory, snapshot: () => snapshot, drafts, openDraft,
    remove: async id => {
      const active = requireActive();
      await active.cache.clearConversation(id);
      if (!current(active.generation)) throw new Error('mobile.agent.scopeSuperseded');
      await drafts.remove(active.session.stationPeerId, active.session.actorRef.ptid, id);
    },
  });
  const closeReaders = () => {
    clearLiveRetry();
    liveRetryAttempt = 0;
    directoryEvents.stop();
    turnReader?.abort(); directoryReader?.abort();
    turnReader = null; directoryReader = null;
    followedTurn = ''; followedConversation = '';
  };
  function flushEvents(): void {
    if (eventTimer) clearTimeout(eventTimer);
    eventTimer = null;
    if (!dirtyReaders.size || scope.signal.aborted) return;
    const active = requireActive();
    const updates = [...dirtyReaders].map(id => [id, readerCheckpoints.get(id)!] as const);
    dirtyReaders.clear();
    publish({ events: { ...snapshot.events, ...Object.fromEntries(updates.map(([, checkpoint]) =>
      [checkpoint.turnId, checkpoint.events])) },
      readings: { ...snapshot.readings, ...Object.fromEntries(updates.map(([, checkpoint]) =>
        [checkpoint.turnId, readerReadings.get(checkpoint.turnId)!])) },
    });
    for (const [, checkpoint] of updates) refreshPlatformFromReceipt(checkpoint.turnId, active.generation);
    eventWrites = eventWrites.catch(() => undefined).then(async () => {
      for (const [, checkpoint] of updates) {
        const { conversationId } = checkpoint;
        if (!current(active.generation)) return;
        if (active.cache.saveReader) await active.cache.saveReader(conversationId, checkpoint);
        if (!current(active.generation)) return;
        if (snapshot.selectedConversationId === conversationId && followedTurn === checkpoint.turnId) {
          await drafts.edit(conversationId, draft => {
            draft.turnId = checkpoint.turnId; draft.attemptId = checkpoint.attemptId;
            draft.turnEventSequence = checkpoint.sequence;
          });
        }
      }
    }).catch(error => markStale(active.generation, error));
  }

  function refreshPlatformFromReceipt(turnId: string, generation: number): void {
    if (!deps.platformChanged || !current(generation) || !snapshot.session) return;
    const reading = snapshot.readings[turnId];
    if (!reading) return;
    const hints = agentPlatformReceiptHints(reading, snapshot.events[turnId] ?? [], snapshot.session.actorRef.ptid);
    const pending = hints.filter(hint => !platformReceipts.has(hint.key));
    if (!pending.length) return;
    pending.forEach(hint => platformReceipts.add(hint.key));
    while (platformReceipts.size > 128) platformReceipts.delete(platformReceipts.values().next().value!);
    // This calls only the original session's read/reconcile owner. A failed
    // wake retains existing content; its ordinary periodic repair remains.
    void deps.platformChanged(snapshot.session, scope.signal, [...new Set(pending.map(hint => hint.domain))]).catch(() => {
      if (current(generation)) pending.forEach(hint => platformReceipts.delete(hint.key));
    });
  }
  const fence = () => {
    if (eventTimer) clearTimeout(eventTimer);
    eventTimer = null; readerCheckpoints.clear(); readerReadings.clear(); dirtyReaders.clear(); directoryDirty = false;
    platformReceipts.clear();
    closeReaders(); scope.abort(); selectionEpoch += 1; artifacts.fence(); toolView.close(); gateway = null; cache = null;
    reconcileInFlight = null;
    viewWrites = Promise.resolve();
    queueEdits.clear(); drafts.fence(); commands?.fence(); commands = null; search.reset(); reminders.reset();
    toolReads.clear(); decisionWrites.clear();
    toolReadOperations = Promise.resolve();
    unregisterCommandRecovery?.(); unregisterCommandRecovery = null;
    publish(empty(snapshot.generation + 1));
  };

  async function openDraft(conversationId: string): Promise<void> {
    const active = requireActive();
    const conversation = snapshot.conversations.find(item => item.conversationId === conversationId);
    if (!conversation) throw new Error('mobile.agent.conversationMissing');
    await drafts.open({
      stationPeerId: active.session.stationPeerId, actorPtid: active.session.actorRef.ptid,
      conversationId, agentId: conversation.agentId,
    }, create(ExecuteTurnRequestSchema, {
      conversationId, agentId: conversation.agentId,
      provider: conversation.providerId,
      model: conversation.modelName,
      admissionIntent: TurnAdmissionIntent.QUEUE_ONLY,
    }));
    if (!current(active.generation)) throw new Error('mobile.agent.scopeSuperseded');
  }

  async function resolvePendingDraft(conversationId: string): Promise<void> {
    const active = requireActive();
    await materials.resolve(conversationId);
    const draft = drafts.get(conversationId);
    const pending = draft?.pendingCommandId;
    for (const decision of draft?.decisionDrafts ?? []) {
      if (!decision.pendingCommand) continue;
      await requireCommands().submit(decision.pendingCommand);
      if (!current(active.generation)) throw new Error('mobile.agent.scopeSuperseded');
    }
    if (draft?.pendingModelChange?.command) {
      await requireCommands().submit(draft.pendingModelChange.command);
      if (!current(active.generation)) throw new Error('mobile.agent.scopeSuperseded');
    }
    if (!pending) return;
    if (!commands || !draft.pendingRequest) throw new Error('mobile.agent.submissionOutcomeUnknown');
    // Covers a crash between saving the draft and native ledger admission.
    // The original key/request is re-admitted; native queries before dispatch.
    await commands.submit(create(AgentCommandSchema, {
      commandId: pending, request: { case: 'submit', value: draft.pendingRequest },
    }));
    if (!current(active.generation)) throw new Error('mobile.agent.scopeSuperseded');
  }

  async function applyCommand(lookup: LookupAgentCommandResponse): Promise<void> {
    const active = requireActive();
    const request = lookup.command?.request;
    if (!request?.value) throw new Error('mobile.agent.invalidCommandCheckpoint');
    if (request.case === 'create' || request.case === 'mutate') { await management.apply(lookup); return; }
    if (request.case === 'conversation') { await conversations.apply(lookup); return; }
    const conversationId = request.value.conversationId;
    if (!snapshot.conversations.some(item => item.conversationId === conversationId)) {
      const result = await active.gateway.getConversation(conversationId, active.signal);
      if (!current(active.generation) || !result.conversation) throw new Error('mobile.agent.scopeSuperseded');
      publish({ conversations: [...snapshot.conversations, result.conversation] });
    }
    await openDraft(conversationId);
    if (!current(active.generation)) throw new Error('mobile.agent.scopeSuperseded');
    if (request.case === 'submit' && lookup.receipt.case === 'submit') {
      if (drafts.get(conversationId)?.pendingCommandId === lookup.commandId) {
        await drafts.confirmSubmission(conversationId, lookup.commandId);
      }
    } else if (request.case === 'edit' && lookup.receipt.case === 'edit') {
      const entry = lookup.receipt.value.entry;
      await drafts.edit(conversationId, draft => {
        if (draft.queueEdit?.originalEntry?.queueEntryId === request.value.queueEntryId && entry) {
          draft.queueEdit.originalEntry = entry;
          draft.queueEdit.committedCommandId = lookup.commandId;
        }
      });
    } else if (request.case === 'control' && lookup.receipt.case === 'control') {
      if (lookup.receipt.value.queue) publish({
        queue: { ...snapshot.queue, [conversationId]: lookup.receipt.value.queue },
      });
    } else if (request.case === 'decision' && lookup.receipt.case === 'decision') {
      await drafts.settleDecision(conversationId, lookup.commandId, lookup.receipt.value.accepted);
      if (!lookup.receipt.value.accepted || lookup.receipt.value.outcomeError) {
        publish({ error: lookup.receipt.value.accepted && lookup.receipt.value.outcomeError
          ? 'mobile.agent.decisionOutcomeUnknown' : decisionReceiptError(lookup.receipt.value.errorCode) });
      }
    } else if (request.case !== 'cancel' || lookup.receipt.case !== 'cancel') {
      throw new Error('mobile.agent.invalidCommandCheckpoint');
    }
    await readConversation(conversationId);
    if (!current(active.generation)) throw new Error('mobile.agent.scopeSuperseded');
  }

  async function rejectCommand(command: AgentCommand): Promise<void> {
    const request = command.request;
    if (request.case === 'submit') {
      await openDraft(request.value.conversationId);
      await drafts.rejectSubmission(request.value.conversationId, command.commandId);
    } else if (request.case === 'decision') {
      await openDraft(request.value.conversationId);
      await drafts.settleDecision(request.value.conversationId, command.commandId, false);
    } else if (request.case === 'conversation' && request.value.request.case === 'update'
      && request.value.request.value.providerId !== undefined && request.value.request.value.modelName !== undefined) {
      const id = request.value.request.value.conversationId;
      if (snapshot.conversations.some(item => item.conversationId === id)) {
        await openDraft(id); await drafts.settleModel(id, command.commandId);
      }
    }
    publish({ error: 'mobile.agent.commandRejected' });
  }

  function refreshTools(conversationId: string, turnId: string): Promise<void> {
    const existing = toolReads.get(turnId);
    if (existing) return existing;
    const active = requireActive();
    const selection = selectionEpoch;
    const sequence = readerCheckpoints.get(turnId)?.sequence ?? 0n;
    const work = toolReadOperations.catch(() => undefined).then(async () => {
      if (!current(active.generation) || selection !== selectionEpoch || snapshot.selectedConversationId !== conversationId) return;
      const result = await active.gateway.getTurnDiagnostics(turnId, active.signal);
      if (!current(active.generation) || selection !== selectionEpoch || snapshot.selectedConversationId !== conversationId) return;
      const replay = result.replay;
      const conversation = snapshot.conversations.find(item => item.conversationId === conversationId);
      if (!replay || replay.turnId !== turnId || replay.conversationId !== conversationId
        || replay.agentId !== conversation?.agentId) throw new Error('mobile.agent.toolReadbackMismatch');
      publish({ toolReadbacks: { ...snapshot.toolReadbacks, [turnId]: { replay, sequence } } });
    }).finally(() => { if (toolReads.get(turnId) === work) toolReads.delete(turnId); });
    toolReadOperations = work;
    toolReads.set(turnId, work);
    return work;
  }

  function decisionTarget(conversationId: string, turnId: string, toolCallId: string) {
    const conversation = snapshot.conversations.find(item => item.conversationId === conversationId);
    if (snapshot.selectedConversationId !== conversationId || !conversation || conversation.status !== 'active'
      || (conversation.actorPtid || conversation.ptid) !== snapshot.session?.actorRef.ptid) {
      throw new Error('mobile.agent.decisionUnavailable');
    }
    const reading = readerReadings.get(turnId) ?? snapshot.readings[turnId];
    if (!reading || reading.terminal || reading.phase !== 'ready') throw new Error('mobile.agent.decisionUnavailable');
    const target = readAgentDecisions(turnId, reading.attemptId, readerCheckpoints.get(turnId)?.events
      ?? snapshot.events[turnId] ?? [], snapshot.toolReadbacks?.[turnId])
      .find(item => item.toolCallId === toolCallId && item.status === 'waiting');
    if (!target?.approvalId || !target.toolCallId || (target.expiresAt !== undefined && target.expiresAt <= Date.now())) {
      throw new Error('mobile.agent.decisionUnavailable');
    }
    return target;
  }

  function requireCommands() {
    if (!commands) throw new Error('mobile.agent.runtimeInactive');
    return commands;
  }

  async function submitCommand(command: AgentCommand): Promise<LookupAgentCommandResponse> {
    const active = requireActive();
    try { return await requireCommands().submit(command); }
    catch (error) {
      if (error instanceof AgentCommandRejectedError && current(active.generation)) {
        publish({ error: error.message });
      } else markStale(active.generation, error);
      throw error;
    }
  }

  async function readDirectory(): Promise<void> {
    const active = requireActive();
    const { personal, agents, conversations, models, runtimeDefault } = await readAgentDirectory(active);
    const visibleIds = new Set(agents.map(agent => agent.agentId));
    if (!current(active.generation)) return;
    const selectedAgentId = visibleIds.has(snapshot.selectedAgentId) ? snapshot.selectedAgentId : personal.agentId;
    const agentRemoved = !!snapshot.selectedAgentId && !visibleIds.has(snapshot.selectedAgentId);
    const selectedConversationId = conversations.some(item =>
      item.conversationId === snapshot.selectedConversationId && item.agentId === selectedAgentId) ? snapshot.selectedConversationId : '';
    const ids = new Set(conversations.map(item => item.conversationId));
    const selectedRemoved = snapshot.selectedConversationId && !selectedConversationId;
    if (selectedRemoved) {
      flushEvents(); await eventWrites;
      if (!current(active.generation)) return;
      selectionEpoch += 1; turnReader?.abort(); turnReader = null; followedTurn = ''; followedConversation = '';
      artifacts.closePreview();
      toolView.close();
      readerCheckpoints.clear(); readerReadings.clear(); dirtyReaders.clear(); toolReads.clear();
    }
    const selection = selectionEpoch;
    for (const id of Object.keys(snapshot.drafts)) if (!ids.has(id)) {
      drafts.forget(id); queueEdits.delete(id);
    }
    await active.cache.saveDirectory?.({ agents, conversations, models, runtimeDefault });
    await active.cache.saveSelection?.(selectedAgentId, selectedConversationId);
    if (!current(active.generation)) return;
    if (selection !== selectionEpoch) {
      await active.cache.saveSelection?.(snapshot.selectedAgentId, snapshot.selectedConversationId);
      if (!current(active.generation)) return;
    }
    publish({ agents, conversations, models, runtimeDefault, error: '',
      ...(selection === selectionEpoch ? { selectedAgentId, selectedConversationId } : {}),
      drafts: Object.fromEntries(Object.entries(snapshot.drafts).filter(([id]) => ids.has(id))),
      queue: Object.fromEntries(Object.entries(snapshot.queue).filter(([id]) => ids.has(id))),
      ...(selectedRemoved && selection === selectionEpoch ? { messages: {}, events: {}, readings: {}, toolReadbacks: {}, history: {} } : {}) });
    if (agentRemoved && selection === selectionEpoch) tailDirectory(selectedAgentId);
  }

  async function createConversation(agentId: string, select = true): Promise<string> {
    const active = requireActive();
    const selection = selectionEpoch;
    const id = await conversations.create(agentId);
    if (!current(active.generation)) throw new Error('mobile.agent.scopeSuperseded');
    const selected = select && selection === selectionEpoch;
    if (selected) { selectionEpoch += 1; turnReader?.abort(); artifacts.closePreview(); toolView.close(); }
    if (selected) publish({ messages: {}, history: {}, events: {}, readings: {}, toolReadbacks: {},
      selectedAgentId: agentId, selectedConversationId: id });
    if (selected) await active.cache.saveSelection?.(agentId, id);
    await openDraft(id);
    if (!current(active.generation)) throw new Error('mobile.agent.scopeSuperseded');
    if (selected) tailDirectory(agentId);
    return id;
  }

  async function readConversation(conversationId: string, selection = selectionEpoch): Promise<void> {
    const active = requireActive();
    const [readback, messages, queue] = await Promise.all([
      active.gateway.getConversation(conversationId, active.signal),
      active.cache.refreshConversation(conversationId),
      active.gateway.listQueue(conversationId, active.signal),
    ]);
    if (!current(active.generation)) return;
    const conversation = readback.conversation;
    if (!conversation || conversation.conversationId !== conversationId) throw new Error('mobile.agent.conversationMissing');
    const selected = selection === selectionEpoch && snapshot.selectedConversationId === conversationId;
    const window = selected ? await active.cache.getMessageWindow?.(conversationId) : undefined;
    if (!current(active.generation)) return;
    publish({
      conversations: [...snapshot.conversations.filter(item => item.conversationId !== conversationId), conversation],
      ...(selected ? { messages: { [conversationId]: window?.messages ?? messages },
        history: { [conversationId]: { hasOlder: window?.hasOlder ?? false, hasNewer: window?.hasNewer ?? false,
          loading: false, revision: snapshot.history?.[conversationId]?.revision ?? 0 } } } : {}),
      queue: { ...snapshot.queue, [conversationId]: queue },
    });
    if (selected) followConversationTurn(conversationId);
    if (selected && followedConversation === conversationId && followedTurn) await refreshTools(conversationId, followedTurn);
    if (selected) await artifacts.load(conversationId, [...new Set(messages.map(item => item.turnId ?? '').filter(Boolean))]);
  }

  function followConversationTurn(conversationId: string): void {
    // Older pages do not replace a still-running tail with a historical turn.
    if (followedConversation === conversationId && followedTurn && turnReader && !turnReader.signal.aborted
      && !readerReadings.get(followedTurn)?.terminal) return;
    const pending = new Set(snapshot.queue[conversationId]?.entries.map(item => item.admittedTurnId) ?? []);
    const terminal = (turnId: string) => (snapshot.events[turnId] ?? []).some(event =>
      event.payload.case === 'done' || event.payload.case === 'cancelled' ||
      (event.payload.case === 'error' && event.payload.value.terminal) ||
      (event.payload.case === 'snapshot' && [TurnStatus.COMPLETED, TurnStatus.CANCELLED, TurnStatus.FAILED, TurnStatus.INTERRUPTED]
        .includes(event.payload.value.status)));
    const history = [...(snapshot.messages[conversationId] ?? [])].reverse();
    const message = history.find(item =>
      item.turnId && !pending.has(item.turnId) && !terminal(item.turnId)
      && ['pending', 'streaming'].includes(item.status ?? ''))
      ?? history.find(item => item.turnId && !pending.has(item.turnId));
    if (message?.turnId && (message.turnId !== followedTurn || conversationId !== followedConversation
      || !turnReader || turnReader.signal.aborted)) {
      tailTurn(conversationId, message.turnId);
    }
  }

  function tailTurn(conversationId: string, turnId: string, restart = false): void {
    const active = requireActive();
    if (!restart && turnReader && !turnReader.signal.aborted && followedTurn === turnId && followedConversation === conversationId) return;
    turnReader?.abort();
    const retainedIds = new Set([turnId, ...(snapshot.messages[conversationId] ?? []).map(message => message.turnId ?? '')]);
    for (const [id, checkpoint] of readerCheckpoints) {
      if (checkpoint.conversationId !== conversationId || !retainedIds.has(id)) {
        readerCheckpoints.delete(id); readerReadings.delete(id); dirtyReaders.delete(id);
      }
    }
    publish({
      events: Object.fromEntries(Object.entries(snapshot.events).filter(([id]) => retainedIds.has(id))),
      readings: Object.fromEntries(Object.entries(snapshot.readings).filter(([id]) => retainedIds.has(id))),
      toolReadbacks: Object.fromEntries(Object.entries(snapshot.toolReadbacks ?? {}).filter(([id]) => retainedIds.has(id))),
    });
    const reader = new AbortController();
    turnReader = reader;
    followedTurn = turnId; followedConversation = conversationId;
    const selection = selectionEpoch;
    void (async () => {
      await openDraft(conversationId);
      const readingScope = { ptid: active.session.actorRef.ptid,
        stationPeerId: active.session.stationPeerId, sessionEpoch: active.generation };
      const isCurrent = () => current(active.generation) && !reader.signal.aborted && selection === selectionEpoch;
      const restore = async (id: string) => {
        const retained = readerCheckpoints.get(id);
        const restored = retained?.conversationId === conversationId ? retained
          : await active.cache.loadReader?.(conversationId, id);
        if (!isCurrent()) return;
        const checkpoint = restored?.turnId === id ? restored : { turnId: id, attemptId: '', sequence: 0n, events: [] };
        readerCheckpoints.set(id, { ...checkpoint, conversationId });
        const reading = readAgentTurn(checkpoint.events, readingScope);
        readerReadings.set(id, reading);
        if (checkpoint.events.length) publish({ events: { ...snapshot.events, [id]: checkpoint.events },
          readings: { ...snapshot.readings, [id]: reading } });
        refreshPlatformFromReceipt(id, active.generation);
      };
      const receive = (id: string, name: string, payload: unknown) => {
        if (!isCurrent()) return;
        const event = decodeAgentTurnFrame(name, payload);
        if (!event) return;
        if ((event.turnId && event.turnId !== id)
          || (event.conversationId && event.conversationId !== conversationId)) throw new Error('mobile.agent.eventScopeMismatch');
        event.turnId = id; event.conversationId = conversationId;
        const previous = readerCheckpoints.get(id)!;
        if (event.sourceEventType === 'catchup_done') {
          const reading = readerReadings.get(id)!;
          if (reading.phase === 'unavailable' || !previous.events.some(item => item.payload.case === 'snapshot')) {
            throw new Error('mobile.agent.readingIncomplete');
          }
          flushEvents();
          return;
        }
        const before = readerReadings.get(id)!;
        const events = retainAgentEvents(previous.events, event, readingScope, before);
        if (events === previous.events) return;
        const reading = event.payload.case === 'snapshot' ? readAgentTurn(events, readingScope)
          : consumeAgentTurnReading(before, event, readingScope);
        readerReadings.set(id, reading);
        readerCheckpoints.set(id, {
          conversationId, turnId: id, events,
          attemptId: reading.attemptId || previous.attemptId,
          sequence: event.sequence > previous.sequence ? event.sequence : previous.sequence,
        });
        dirtyReaders.add(id);
        if (event.payload.case !== 'text' && event.payload.case !== 'thinking') flushEvents();
        else if (!eventTimer) eventTimer = setTimeout(flushEvents, 16);
        if (id === turnId && ['toolApprovalRequired', 'toolApprovalDecision', 'toolResult'].includes(event.payload.case ?? '')) {
          void refreshTools(conversationId, id).catch(error => markStale(active.generation, error));
        }
      };
      const replay = async (id: string) => {
        const replayReader = new AbortController();
        const signal = AbortSignal.any([reader.signal, replayReader.signal, AbortSignal.timeout(30_000)]);
        let complete = false;
        await deps.stream(active.session, {
          purpose: 'agent_turn', conversation_id: conversationId, turn_id: id,
          attempt_id: '', after_sequence: '0', replay_only: true,
        }, signal, (name, payload) => {
          receive(id, name, payload);
          if (name === 'catchup_done' && isCurrent()) {
            complete = true;
            replayReader.abort(); // The original replay is read-only; execution continues.
          }
        });
        if (isCurrent() && !complete) throw new Error('mobile.agent.readingIncomplete');
        flushEvents(); await eventWrites;
      };
      await restore(turnId);
      if (!isCurrent()) return;
      const first = readerReadings.get(turnId)!;
      if (!['ready', 'legacy'].includes(first.phase)) await replay(turnId);
      // The original native purpose has one slot. History replays are serial,
      // bounded to the loaded message page, before reopening the current tail.
      const pending = new Set(snapshot.queue[conversationId]?.entries.map(entry => entry.admittedTurnId) ?? []);
      const history = [...new Set((snapshot.messages[conversationId] ?? [])
        .filter(message => ['user', 'assistant'].includes(message.role) && message.turnId && message.turnId !== turnId
          && !pending.has(message.turnId)).map(message => message.turnId!))];
      for (const id of history) {
        await restore(id);
        if (!isCurrent()) return;
        const reading = readerReadings.get(id)!;
        if (!reading.terminal || !['ready', 'legacy'].includes(reading.phase)) await replay(id);
      }
      if (!isCurrent()) return;
      await refreshTools(conversationId, turnId);
      if (!isCurrent()) return;
      const checkpoint = readerCheckpoints.get(turnId)!;
      const latest = readerReadings.get(turnId)!;
      if (!latest.terminal) await deps.stream(active.session, {
        purpose: 'agent_turn', conversation_id: conversationId, turn_id: turnId,
        attempt_id: latest.attemptId, after_sequence: checkpoint.sequence.toString(), replay_only: false,
      }, reader.signal, (name, payload) => receive(turnId, name, payload));
      flushEvents();
      await eventWrites;
    })().then(async () => {
      if (current(active.generation) && !reader.signal.aborted && selection === selectionEpoch) {
        await readConversation(conversationId, selection);
      }
    }).catch(error => {
      if (!reader.signal.aborted) { flushEvents(); reader.abort(); reportLiveStreamFailure(active.generation, error); }
    });
  }

  function tailDirectory(agentId: string): void {
    const active = requireActive();
    directoryReader?.abort();
    const reader = new AbortController();
    directoryReader = reader;
    const conversation = snapshot.conversations.find(item => item.conversationId === snapshot.selectedConversationId);
    const taskId = conversation?.agentId === agentId ? conversation.taskId : '';
    let cursor = 0n;
    const reconcile = () => {
        if (!current(active.generation) || reader.signal.aborted) return;
        directoryDirty = true;
        if (reconcileInFlight) return;
        reconcileInFlight = (async () => {
          while (directoryDirty && current(active.generation) && !reader.signal.aborted) {
            directoryDirty = false;
            const through = cursor;
            await requireCommands().reconcile();
            await readDirectory();
            if (snapshot.selectedConversationId) await readConversation(snapshot.selectedConversationId);
            await saveAgentDirectoryCursor(active.cache, drafts, taskId, through, snapshot.selectedConversationId,
              () => current(active.generation) && !reader.signal.aborted);
          }
        })().catch(error => reportLiveStreamFailure(active.generation, error))
          .finally(() => {
            if (!current(active.generation)) return;
            reconcileInFlight = null;
            if (directoryDirty && !reader.signal.aborted) reconcile();
          });
    };
    directoryEvents.start(active.session, () => current(active.generation), name => {
      if (name !== 'connected') markLiveStreamHealthy();
      reconcile();
    },
      error => reportLiveStreamFailure(active.generation, error));
    void (async () => {
      cursor = taskId ? await active.cache.loadTaskCursor?.(taskId) ?? 0n : 0n;
      if (!current(active.generation) || reader.signal.aborted) return;
      await deps.stream(active.session, { purpose: 'agent_events', agent_id: agentId, task_id: taskId || undefined,
        after_event_seq: cursor.toString() }, reader.signal, (name, payload) => {
        if (!current(active.generation) || reader.signal.aborted) return;
        if (name === 'error') throw new Error('mobile.agent.directoryStreamFailed');
        // The 'connected' handshake proves the transport opened, not that the
        // stream stays alive; do not use it to reset reconnect backoff.
        if (name !== 'connected') markLiveStreamHealthy();
        if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
          const raw = payload as Record<string, unknown>;
          if (raw.agent_id && raw.agent_id !== agentId) throw new Error('mobile.agent.eventScopeMismatch');
          if (raw.actor_ptid && raw.actor_ptid !== active.session.actorRef.ptid) throw new Error('mobile.agent.eventScopeMismatch');
          const metadata = raw.metadata;
          if (taskId && metadata && typeof metadata === 'object' && !Array.isArray(metadata)) {
            const data = metadata as Record<string, unknown>;
            if (data.task_id && data.task_id !== taskId) throw new Error('mobile.agent.eventScopeMismatch');
            if (data.event_seq !== undefined) {
              if (typeof data.event_seq !== 'string' || !/^\d+$/.test(data.event_seq)) throw new Error('mobile.agent.invalidTaskCursor');
              const next = BigInt(data.event_seq);
              if (next > cursor) cursor = next;
            }
          }
        }
        reconcile();
      }).catch(error => {
        if (!reader.signal.aborted) reportLiveStreamFailure(active.generation, error);
      });
    })().catch(error => { if (!reader.signal.aborted) reportLiveStreamFailure(active.generation, error); });
  }

  async function controlQueue(conversationId: string, action: TurnQueueControlAction, options: {
    entryId?: string; revision?: bigint; ids?: string[]; turnId?: string; commandId?: string;
  } = {}) {
    const active = requireActive(); deps.assertWrite();
    flushEvents(); await eventWrites;
    if (!current(active.generation)) throw new Error('mobile.agent.scopeSuperseded');
    if (snapshot.phase !== 'ready') throw new Error('mobile.agent.reconcileRequired');
    const queue = snapshot.queue[conversationId];
    const conversation = snapshot.conversations.find(item => item.conversationId === conversationId);
    if (!queue || !conversation || conversation.status !== 'active') throw new Error('mobile.agent.conversationReadOnly');
    try {
      const input = create(ControlTurnQueueRequestSchema, {
        conversationId, action, expectedConversationVersion: queue.conversationVersion,
        idempotencyKey: options.commandId ?? secureRandomUuid('mobile.agent.randomUnavailable'),
        queueEntryId: options.entryId, expectedEntryRevision: options.revision,
        orderedQueueEntryIds: options.ids, currentTurnId: options.turnId,
      });
      const receipt = await submitCommand(create(AgentCommandSchema, {
        commandId: input.idempotencyKey, request: { case: 'control', value: input },
      }));
      const result = receipt.receipt.case === 'control' ? receipt.receipt.value : undefined;
      if (!current(active.generation)) throw new Error('mobile.agent.scopeSuperseded');
      if (!result?.commandId || !result.queue) throw new Error('mobile.agent.invalidQueueReceipt');
      publish({ queue: { ...snapshot.queue, [conversationId]: result.queue } });
      await readConversation(conversationId);
      return result;
    } catch (error) {
      // A failed mutation is never retried with a new identity here.
      markStale(active.generation, error);
      throw error;
    }
  }

  async function restoreQueueEditPause(conversationId: string) {
    const edit = queueEdits.get(conversationId);
    if (!edit) return;
    if (!edit.wasPaused) await controlQueue(conversationId, TurnQueueControlAction.RESUME);
    const handles = drafts.get(conversationId)?.queueEdit?.materials.map(item => item.handle) ?? [];
    await drafts.edit(conversationId, draft => { draft.queueEdit = undefined; });
    await materials.discardHandles(conversationId, handles);
  }

  function validateModelSelection(providerId: string, modelId: string): void {
    if (!!providerId !== !!modelId) throw new Error('mobile.agent.modelUnavailable');
    const provider = providerId || snapshot.runtimeDefault?.providerId;
    const model = modelId || snapshot.runtimeDefault?.modelId;
    if (!provider || !model || !snapshot.models.some(item =>
      item.enabled && item.providerId === provider && item.id === model)) throw new Error('mobile.agent.modelUnavailable');
  }

  async function restoreReadingWindow(conversationId: string, selection: number, turnId = '', locator?: { messageId: string; seq: number }): Promise<void> {
    const active = requireActive();
    const window = await findAgentHistoryWindow(active.cache, conversationId,
      () => current(active.generation) && selection === selectionEpoch,
      locator ?? { turnId, messageId: turnId ? '' : drafts.get(conversationId)?.readMessageId });
    if (!window || !current(active.generation) || selection !== selectionEpoch) return;
    if (locator) await drafts.edit(conversationId, draft => { draft.readMessageId = locator.messageId; });
    if (!current(active.generation) || selection !== selectionEpoch) return;
    publish({ messages: { [conversationId]: window.messages }, history: { [conversationId]: {
      hasOlder: window.hasOlder, hasNewer: window.hasNewer, loading: false,
      revision: (snapshot.history?.[conversationId]?.revision ?? 0) + 1,
    } } });
    if (followedConversation === conversationId && followedTurn) tailTurn(conversationId, followedTurn, true);
    else followConversationTurn(conversationId);
  }

  return {
    search: search.query, nextSearchPage: search.next, retrySearch: search.retry,
    async resolveSearchHit(id: string) {
      const result = await search.resolve(id);
      publish({ agents: [...snapshot.agents.filter(item => item.agentId !== result.agent!.agentId), result.agent!],
        conversations: result.conversation ? [...snapshot.conversations.filter(item => item.conversationId !== result.conversation!.conversationId), result.conversation] : snapshot.conversations });
      return result.hit!;
    },
    async editAnswer(conversationId: string, turnId: string, toolCallId: string, answer: string): Promise<void> {
      const active = requireActive();
      const target = decisionTarget(conversationId, turnId, toolCallId);
      if (target.toolName !== 'ask_user') throw new Error('mobile.agent.decisionUnavailable');
      await openDraft(conversationId);
      if (!current(active.generation)) throw new Error('mobile.agent.scopeSuperseded');
      await drafts.editDecision(conversationId, target, answer);
    },
    async submitDecision(conversationId: string, turnId: string, toolCallId: string, approved: boolean): Promise<boolean> {
      const active = requireActive(); deps.assertWrite();
      const key = JSON.stringify([conversationId, turnId, toolCallId]);
      if (decisionWrites.has(key) || snapshot.phase !== 'ready') throw new Error('mobile.agent.submissionOutcomeUnknown');
      decisionWrites.add(key);
      publish({ submitting: true, error: '' });
      try {
        await refreshTools(conversationId, turnId);
        if (!current(active.generation)) throw new Error('mobile.agent.scopeSuperseded');
        const target = decisionTarget(conversationId, turnId, toolCallId);
        await openDraft(conversationId);
        await drafts.flush(conversationId);
        if (!current(active.generation)) throw new Error('mobile.agent.scopeSuperseded');
        const draft = drafts.get(conversationId)?.decisionDrafts.find(item => item.turnId === turnId
          && item.toolCallId === toolCallId && item.approvalId === target.approvalId && item.decisionRevision === target.revision);
        if (draft?.pendingCommand) throw new Error('mobile.agent.submissionOutcomeUnknown');
        const question = target.toolName === 'ask_user' ? readAgentQuestion(target.arguments) : undefined;
        const answer = target.toolName === 'ask_user' && approved ? draft?.answer ?? '' : '';
        if (target.toolName === 'ask_user' && approved && (!question || question.browser || !answer.trim()
          || new TextEncoder().encode(answer).length > 16_000)) throw new Error('mobile.agent.answerUnavailable');
        const id = target.decisionId || secureRandomUuid('mobile.agent.randomUnavailable');
        const request = create(SubmitToolApprovalDecisionRequestSchema, {
          approvalId: target.approvalId, toolCallId, decisionId: id, idempotencyKey: id,
          expectedRevision: target.revision, approved, answer,
        });
        request.payloadHash = await agentDecisionHash(request);
        if (!current(active.generation)) throw new Error('mobile.agent.scopeSuperseded');
        const command = create(AgentCommandSchema, {
          commandId: id, request: { case: 'decision', value: { conversationId, turnId, request } },
        });
        await drafts.stageDecision(conversationId, command);
        if (!current(active.generation)) throw new Error('mobile.agent.scopeSuperseded');
        const receipt = await submitCommand(command);
        return receipt.receipt.case === 'decision' && receipt.receipt.value.accepted;
      } finally {
        if (current(active.generation)) { decisionWrites.delete(key); publish({ submitting: false }); }
      }
    },
    async refreshDecision(conversationId: string, turnId: string): Promise<void> {
      const active = requireActive();
      await refreshTools(conversationId, turnId);
      if (current(active.generation)) publish({ error: '' });
    },
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) { listeners.add(listener); return () => listeners.delete(listener); },
    fence,
    controlQueue,
    readArtifact: artifacts.read,
    outputArtifact: artifacts.output,
    closeArtifact: artifacts.closePreview,
    async loadHistory(conversationId: string, direction: 'older' | 'newer' | 'latest'): Promise<void> {
      const active = requireActive();
      const selection = selectionEpoch;
      const history = snapshot.history?.[conversationId];
      if (snapshot.selectedConversationId !== conversationId || history?.loading) return;
      if (!active.cache.loadMessageWindow) throw new Error('mobile.agent.historyPagingUnavailable');
      publish({ history: { [conversationId]: { hasOlder: history?.hasOlder ?? false, hasNewer: history?.hasNewer ?? false,
        revision: history?.revision ?? 0, loading: true } }, error: '' });
      try {
        flushEvents(); await eventWrites;
        const window = await active.cache.loadMessageWindow(conversationId, direction);
        if (!current(active.generation) || selection !== selectionEpoch) return;
        publish({ messages: { [conversationId]: window.messages }, history: { [conversationId]: {
          hasOlder: window.hasOlder, hasNewer: window.hasNewer, loading: false, revision: (history?.revision ?? 0) + 1,
        } } });
        if (followedConversation === conversationId && followedTurn) tailTurn(conversationId, followedTurn, true);
        else followConversationTurn(conversationId);
      } catch (error) {
        if (current(active.generation) && selection === selectionEpoch) {
          publish({ history: { [conversationId]: { ...snapshot.history![conversationId], loading: false } }, error: errorText(error) });
        }
        throw error;
      }
    },
    async saveView(checkpoint: AgentViewCheckpoint): Promise<void> {
      const active = requireActive();
      const value = validateAgentViewCheckpoint(checkpoint, snapshot.agents, snapshot.conversations, active.session.actorRef.ptid);
      const operation = viewWrites.catch(() => undefined).then(async () => {
        if (!current(active.generation)) throw new Error('mobile.agent.scopeSuperseded');
        await active.cache.saveView?.(clone(AgentViewCheckpointSchema, value));
        if (current(active.generation)) publish({ viewCheckpoint: value });
      });
      viewWrites = operation;
      await operation;
    },
    async updateReading(conversationId: string, turnId: string, expandedProcessIds: string[], messageId?: string): Promise<void> {
      requireActive();
      const messages = snapshot.messages[conversationId] ?? [];
      const message = findAgentReadingMessage(messages, turnId, messageId);
      if (!drafts.get(conversationId)) return;
      const existing = drafts.get(conversationId)!;
      const ids = [...new Set(expandedProcessIds)].filter(id => messages.some(item => item.turnId === id));
      if (existing.readMessageId === (message?.messageId ?? '') &&
        existing.expandedProcessIds.length === ids.length && existing.expandedProcessIds.every((id, index) => id === ids[index])) return;
      await drafts.edit(conversationId, draft => {
        draft.readMessageId = message?.messageId ?? '';
        draft.expandedProcessIds = ids;
      });
    },
    async updateDraft(conversationId: string, changes: {
      text?: string; providerId?: string; modelId?: string; attachmentIds?: string[]; queueExpanded?: boolean;
    }): Promise<void> {
      requireActive();
      await drafts.edit(conversationId, draft => {
        const input = draft.queueEdit?.requestSnapshot ?? draft.requestSnapshot;
        if (!input) throw new Error('mobile.agent.draftNotLoaded');
        if (changes.text !== undefined) input.userInput = changes.text;
        if (changes.providerId !== undefined) input.provider = changes.providerId;
        if (changes.modelId !== undefined) input.model = changes.modelId;
        if (changes.attachmentIds) input.attachments = input.attachments.filter(file => changes.attachmentIds!.includes(file.attachmentId));
        if (changes.queueExpanded !== undefined) draft.queueExpanded = changes.queueExpanded;
      });
    },
    async pickMaterials(conversationId: string, capability: AgentPickerCapability) {
      requireActive(); deps.assertWrite();
      const conversation = snapshot.conversations.find(item => item.conversationId === conversationId);
      if (snapshot.phase !== 'ready' || conversation?.status !== 'active') throw new Error('mobile.agent.conversationReadOnly');
      await openDraft(conversationId);
      return materials.pick(conversationId, capability);
    },
    async retryMaterial(conversationId: string, handle: string) {
      requireActive(); deps.assertWrite();
      if (snapshot.phase !== 'ready') throw new Error('mobile.agent.reconcileRequired');
      return materials.retry(conversationId, handle);
    },
    removeMaterial: materials.remove,
    async beginQueueEdit(conversationId: string, entryId: string) {
      if (queueEdits.has(conversationId)) throw new Error('mobile.agent.queueEditAlreadyOpen');
      const observed = snapshot.queue[conversationId];
      if (!observed) throw new Error('mobile.agent.queueMissing');
      const wasPaused = observed.paused;
      if (!wasPaused) await controlQueue(conversationId, TurnQueueControlAction.PAUSE);
      const entry = snapshot.queue[conversationId]?.entries.find(item => item.queueEntryId === entryId);
      if (!entry?.requestSnapshot) {
        if (!wasPaused) await controlQueue(conversationId, TurnQueueControlAction.RESUME);
        throw new Error('mobile.agent.queueEntryNoLongerPending');
      }
      const edit = { entry: clone(TurnQueueEntrySchema, entry), wasPaused };
      await openDraft(conversationId);
      await drafts.edit(conversationId, draft => {
        draft.queueEdit = create(AgentQueueEditDraftSchema, {
          originalEntry: edit.entry, requestSnapshot: clone(ExecuteTurnRequestSchema, edit.entry.requestSnapshot!), wasPaused,
        });
      });
      return edit;
    },
    cancelQueueEdit: restoreQueueEditPause,
    async saveQueueEdit(conversationId: string, text: string, providerId: string, modelId: string, attachmentIds: string[]) {
      const active = requireActive(); deps.assertWrite();
      const edit = queueEdits.get(conversationId);
      const queue = snapshot.queue[conversationId];
      if (!edit?.entry.requestSnapshot || !queue || snapshot.phase !== 'ready') throw new Error('mobile.agent.queueEditMissing');
      if (drafts.get(conversationId)?.queueEdit?.committedCommandId) {
        await restoreQueueEditPause(conversationId);
        return;
      }
      const input = clone(ExecuteTurnRequestSchema,
        drafts.get(conversationId)?.queueEdit?.requestSnapshot ?? edit.entry.requestSnapshot);
      materials.assertReady(conversationId, true);
      validateModelSelection(providerId, modelId);
      input.userInput = text; input.provider = providerId; input.model = modelId;
      input.attachments = input.attachments.filter(item => attachmentIds.includes(item.attachmentId));
      if (input.attachments.length !== attachmentIds.length) throw new Error('mobile.agent.attachmentRefMissing');
      const request = create(EditQueuedTurnRequestSchema, {
        conversationId, queueEntryId: edit.entry.queueEntryId,
        expectedEntryRevision: edit.entry.revision, expectedConversationVersion: queue.conversationVersion,
        requestSnapshot: input, idempotencyKey: secureRandomUuid('mobile.agent.randomUnavailable'),
      });
      const receipt = await submitCommand(create(AgentCommandSchema, {
        commandId: request.idempotencyKey, request: { case: 'edit', value: request },
      }));
      const result = receipt.receipt.case === 'edit' ? receipt.receipt.value : undefined;
      if (!current(active.generation)) throw new Error('mobile.agent.scopeSuperseded');
      if (!result?.entry || result.entry.queueEntryId !== edit.entry.queueEntryId) throw new Error('mobile.agent.invalidQueueReceipt');
      await restoreQueueEditPause(conversationId);
    },
    async removeQueued(conversationId: string, entryId: string) {
      const active = requireActive(); deps.assertWrite();
      const queue = snapshot.queue[conversationId];
      if (!queue || snapshot.phase !== 'ready') throw new Error('mobile.agent.reconcileRequired');
      const input = create(CancelQueuedTurnRequestSchema, {
        conversationId, queueEntryId: entryId, expectedConversationVersion: queue.conversationVersion,
        idempotencyKey: secureRandomUuid('mobile.agent.randomUnavailable'),
      });
      const receipt = await submitCommand(create(AgentCommandSchema, {
        commandId: input.idempotencyKey, request: { case: 'cancel', value: input },
      }));
      const result = receipt.receipt.case === 'cancel' ? receipt.receipt.value : undefined;
      if (!current(active.generation)) throw new Error('mobile.agent.scopeSuperseded');
      if (!result?.entry || result.entry.queueEntryId !== entryId) throw new Error('mobile.agent.invalidQueueReceipt');
      if (queueEdits.get(conversationId)?.entry.queueEntryId === entryId) await restoreQueueEditPause(conversationId);
    },
    async runQueuedNow(conversationId: string, entryId: string, turnId: string) {
      const entry = snapshot.queue[conversationId]?.entries.find(item => item.queueEntryId === entryId);
      if (!entry) throw new Error('mobile.agent.queueEntryNoLongerPending');
      return controlQueue(conversationId, TurnQueueControlAction.RUN_NOW, {
        entryId, revision: entry.revision, turnId,
      });
    },
    async activate(session: MobileAuthSession): Promise<void> {
      const sameActor = snapshot.session?.stationPeerId === session.stationPeerId
        && snapshot.session.actorRef.ptid === session.actorRef.ptid
        && snapshot.session.deviceId === session.deviceId;
      if (sameActor) {
        flushEvents(); await eventWrites; await viewWrites.catch(() => undefined);
        commands?.fence();
        closeReaders(); scope.abort(); selectionEpoch += 1; artifacts.fence(); reminders.pause(); toolView.close();
        toolReads.clear(); decisionWrites.clear();
        toolReadOperations = Promise.resolve();
        publish({ generation: snapshot.generation + 1, submitting: false });
      } else fence();
      scope = new AbortController();
      gateway = deps.gateway(session); cache = deps.cache(session, gateway, scope.signal);
      publish({ session, phase: 'loading' });
      const generation = snapshot.generation;
      commands = createAgentCommands(session, async lookup => {
        if (!current(generation)) throw new Error('mobile.agent.scopeSuperseded');
        await applyCommand(lookup);
      }, async command => {
        if (!current(generation)) throw new Error('mobile.agent.scopeSuperseded');
        await rejectCommand(command);
      }, deps.commandPort?.(session));
      unregisterCommandRecovery?.();
      unregisterCommandRecovery = registerAgentCommandRecovery(async () => {
        if (!current(generation)) throw new Error('mobile.agent.scopeSuperseded');
        await requireCommands().reconcile();
      });
      try {
        const cached = await cache?.loadDirectory?.();
        const cachedArtifacts = await cache?.loadArtifacts?.();
        if (!current(generation)) return;
        if (cachedArtifacts) artifacts.restore(cachedArtifacts);
        const selected = await cache?.loadSelection?.();
        const storedView = await cache?.loadView?.();
        if (!current(generation)) return;
        if (cached) publish(cached);
        if (!snapshot.selectedConversationId && selected?.conversationId &&
          snapshot.conversations.some(item => item.conversationId === selected.conversationId && item.agentId === selected.agentId)) {
          publish({ selectedAgentId: selected.agentId, selectedConversationId: selected.conversationId });
        }
        if (snapshot.selectedConversationId) {
          const conversationId = snapshot.selectedConversationId;
          const messages = await cache?.getMessages(conversationId) ?? [];
          await openDraft(conversationId);
          const reader = await cache?.loadReader?.(conversationId);
          if (!current(generation)) return;
          publish({ messages: { ...snapshot.messages, [conversationId]: messages },
            events: reader ? { ...snapshot.events, [reader.turnId]: reader.events } : snapshot.events });
        }
        await readDirectory();
        if (!current(generation)) return;
        const viewCheckpoint = storedView
          ? validateAgentViewCheckpoint(storedView, snapshot.agents, snapshot.conversations, session.actorRef.ptid) : undefined;
        if (viewCheckpoint?.current?.conversationId) {
          publish({ selectedAgentId: viewCheckpoint.current.agentId,
            selectedConversationId: viewCheckpoint.current.conversationId });
        } else if (!snapshot.selectedConversationId && selected?.conversationId && snapshot.conversations.some(item =>
          item.conversationId === selected.conversationId && item.agentId === selected.agentId
          && (item.actorPtid || item.ptid) === session.actorRef.ptid && item.status !== 'deleted')) {
          publish({ selectedAgentId: selected.agentId, selectedConversationId: selected.conversationId });
        }
        publish({ viewCheckpoint });
        await commands.reconcile();
        if (snapshot.selectedConversationId) {
          await readConversation(snapshot.selectedConversationId);
          await openDraft(snapshot.selectedConversationId);
          await restoreReadingWindow(snapshot.selectedConversationId, selectionEpoch);
          await resolvePendingDraft(snapshot.selectedConversationId);
        }
        if (!current(generation)) return;
        await reminders.refresh();
        if (!current(generation)) return;
        publish({ phase: 'ready', error: '' });
        if (drafts.get(snapshot.selectedConversationId)?.queueEdit?.committedCommandId) {
          await restoreQueueEditPause(snapshot.selectedConversationId);
        }
        tailDirectory(snapshot.selectedAgentId);
        const messages = snapshot.messages[snapshot.selectedConversationId] ?? [];
        const last = [...messages].reverse().find(item => item.turnId && ['pending', 'streaming'].includes(item.status ?? ''));
        if (last?.turnId) tailTurn(snapshot.selectedConversationId, last.turnId);
      }
      catch (error) { if (current(generation)) publish({ phase: 'failed', error: errorText(error) }); throw error; }
    },
    async recover(): Promise<void> {
      const active = requireActive();
      publish({ phase: 'loading', error: '' });
      try {
        await readDirectory();
        if (!current(active.generation)) return;
        await requireCommands().reconcile();
        if (snapshot.selectedConversationId) {
          await readConversation(snapshot.selectedConversationId);
          await resolvePendingDraft(snapshot.selectedConversationId);
        }
        if (!current(active.generation)) return;
        await reminders.refresh();
        if (!current(active.generation)) return;
        publish({ phase: 'ready', error: '' });
        if (drafts.get(snapshot.selectedConversationId)?.queueEdit?.committedCommandId) {
          await restoreQueueEditPause(snapshot.selectedConversationId);
        }
        tailDirectory(snapshot.selectedAgentId);
      } catch (error) { markStale(active.generation, error); throw error; }
    },
    async suspend() {
      const controller = scope;
      closeReaders(); flushEvents();
      await eventWrites;
      await viewWrites.catch(() => undefined);
      controller.abort();
      artifacts.fence();
      toolView.close();
      reminders.pause();
      if (scope === controller) publish({ phase: snapshot.session ? 'stale' : 'inactive' });
    },
    async selectAgent(agentId: string): Promise<void> {
      if (!snapshot.agents.some(item => item.agentId === agentId)) throw new Error('mobile.agent.agentMissing');
      selectionEpoch += 1; turnReader?.abort();
      artifacts.closePreview();
      toolView.close();
      publish({ selectedAgentId: agentId, selectedConversationId: '', error: '' });
      await requireActive().cache.saveSelection?.(agentId, '');
      tailDirectory(agentId);
    },
    async selectConversation(conversationId: string, turnId = '', locator?: { messageId: string; seq: number }): Promise<void> {
      const active = requireActive();
      const selection = ++selectionEpoch;
      artifacts.closePreview();
      toolView.close();
      flushEvents(); await eventWrites;
      turnReader?.abort();
      const conversation = snapshot.conversations.find(item => item.conversationId === conversationId);
      if (!conversation) throw new Error('mobile.agent.conversationMissing');
      publish({ selectedAgentId: conversation.agentId, selectedConversationId: conversationId, error: '' });
      await active.cache.saveSelection?.(conversation.agentId, conversationId);
      const cached = await active.cache.getMessages(conversationId);
      if (current(active.generation) && selection === selectionEpoch) {
        publish({ messages: { [conversationId]: cached }, history: {} });
      }
      await openDraft(conversationId);
      await readConversation(conversationId, selection);
      if (!current(active.generation) || selection !== selectionEpoch) return;
      await restoreReadingWindow(conversationId, selection, turnId, locator);
      try { await resolvePendingDraft(conversationId); }
      catch (error) { markStale(active.generation, error); throw error; }
      if (!current(active.generation) || selection !== selectionEpoch) return;
      tailDirectory(conversation.agentId);
      const messages = snapshot.messages[conversationId] ?? [];
      const last = [...messages].reverse().find(item => item.turnId && ['pending', 'streaming'].includes(item.status ?? ''));
      if (last?.turnId) tailTurn(conversationId, last.turnId);
    },
    createConversation: (agentId: string) => management.run(() => createConversation(agentId)),
    async submit(conversationId: string, text: string, providerId: string, modelName: string, commandId: string): Promise<void> {
      const active = requireActive(); deps.assertWrite();
      if (snapshot.phase !== 'ready' || snapshot.submitting) throw new Error('mobile.agent.reconcileRequired');
      const conversation = snapshot.conversations.find(item => item.conversationId === conversationId);
      if (!conversation || conversation.status !== 'active') throw new Error('mobile.agent.conversationReadOnly');
      validateModelSelection(providerId, modelName);
      materials.assertReady(conversationId);
      publish({ submitting: true, error: '' });
      try {
        await openDraft(conversationId);
        await drafts.flush(conversationId);
        materials.assertReady(conversationId);
        const input = clone(ExecuteTurnRequestSchema, drafts.get(conversationId)!.requestSnapshot!);
        input.userInput = text; input.provider = providerId; input.model = modelName;
        input.clientIdempotencyKey = commandId; input.admissionIntent = TurnAdmissionIntent.QUEUE_ONLY;
        await drafts.stageSubmission(conversationId, input);
        if (!current(active.generation)) throw new Error('mobile.agent.scopeSuperseded');
        const receipt = await submitCommand(create(AgentCommandSchema, {
          commandId, request: { case: 'submit', value: input },
        }));
        const admission = receipt.receipt.case === 'submit' ? receipt.receipt.value : undefined;
        if (!current(active.generation)) throw new Error('mobile.agent.scopeSuperseded');
        if (!admission?.turnId) throw new Error('mobile.agent.admissionMissing');
        publish({ submitting: false });
        if (admission.status === TurnAdmissionStatus.STARTED) tailTurn(conversationId, admission.turnId);
      } catch (error) {
        if (error instanceof AgentCommandRejectedError && current(active.generation)) {
          publish({ submitting: false, error: error.message });
        } else markStale(active.generation, error);
        throw error;
      }
    },
    createAgent: (name: string, description: string, instructions: string) =>
      management.run(() => management.create(name, description, instructions)),
    updateAgent: (agentId: string, version: bigint, name: string, description: string, instructions: string) =>
      management.run(() => management.update(agentId, version, name, description, instructions)),
    deleteAgent: (agentId: string, scopeHash: string) => management.run(() => management.delete(agentId, scopeHash)),
    previewAgentDeletion: management.previewDeletion,
    prepareManagement: (request: string, target?: AgentManagementTarget, reusableConversationId?: string) =>
      management.run(() => management.prepare(request, target, reusableConversationId)),
    readReminders: reminders.list,
    readToolView: toolView.read,
    closeToolView: toolView.close,
    retryToolView: toolView.retry,
    nextToolViewOutput: toolView.next,
    nextReminderPage: reminders.next,
    retryReminders: reminders.retry,
    readReminder: reminders.read,
    retryReminderDetail: reminders.retryDetail,
    nextReminderRunPage: reminders.nextRuns,
    closeReminder: reminders.close,
    resolveReminderOrigin: reminders.origin,
    async refreshReminders() {
      const active = requireActive();
      await readDirectory();
      if (current(active.generation)) await reminders.refresh();
    },
    updateConversation: (conversationId: string, title: string) =>
      management.run(() => conversations.update(conversationId, { title })),
    archiveConversation: (conversationId: string) => management.run(() => conversations.archive(conversationId)),
    pinConversation: (conversationId: string, pinned: boolean) => management.run(() => conversations.pin(conversationId, pinned)),
    reorderConversations: (region: 'pinned' | 'unpinned', ids: string[]) => management.run(() => conversations.reorder(region, ids)),
    deleteConversations: (ids: string[]) => management.run(() => conversations.delete(ids)),
    setConversationModel: (conversationId: string, providerId: string, modelName: string) => management.run(async () => {
      const active = requireActive();
      if (!!providerId !== !!modelName || (providerId && !snapshot.models.some(item =>
        item.enabled && item.providerId === providerId && item.id === modelName))) {
        throw new Error('mobile.agent.modelUnavailable');
      }
      await conversations.update(conversationId, { providerId, modelName });
      if (!current(active.generation)) throw new Error('mobile.agent.scopeSuperseded');
    }),
    stop: (conversationId: string, turnId: string, all: boolean, commandId: string) =>
      controlQueue(conversationId, all ? TurnQueueControlAction.STOP_ALL : TurnQueueControlAction.STOP_CURRENT,
        { turnId, commandId }),
  };
}

export const mobileAgentRuntime = createAgentRuntime({
  gateway: createAgentGateway, cache: createMobileAgentCache,
  stream: readAgentStream, assertWrite: assertSessionWriteAdmission,
  platformChanged: async (session, signal, domains) => {
    const { reconcileSocialRuntimeDomains } = await import('../features/social/socialRuntime');
    const currentSession = useAuthStore.getState().session;
    if (signal.aborted || !currentSession || mobileAuthScopeKey(currentSession) !== mobileAuthScopeKey(session)) return;
    await reconcileSocialRuntimeDomains('agent-platform-receipt', domains, session);
  },
});

export function createAgentRuntimeDescriptor(): MobileRuntimeDescriptor {
  let unsubscribe: (() => void) | null = null;
  let context: MobileRuntimeContext | null = null;
  let suspended = false;
  let transition: Promise<void> = Promise.resolve();
  const admitted = (): MobileAuthSession | null => {
    const state = useAuthStore.getState();
    return isAccessGranted(state.accessDecision) ? state.session : null;
  };
  const rebind = async () => {
    const update = context?.beginReadinessUpdate();
    if (update && !(await update.waitForDependencies())) return;
    await invoke('agent_capability_stop');
    const session = admitted();
    if (!session) { mobileAgentRuntime.fence(); return; }
    try {
      await mobileAgentRuntime.activate(session);
      await invoke('agent_capability_start');
      if (update?.isCurrent()) update.ready();
    } catch (error) { if (update?.isCurrent()) update.fail(error); throw error; }
  };
  return {
    id: 'agent', title: 'Agent Runtime',
    responsibility: 'Owns Agent directory, original Turn admission, shared history cache and bounded event readers.',
    dependsOn: ['session', 'command', 'messaging', 'native-event-bridge'],
    async bootstrap(next) {
      context = next; suspended = false;
      unsubscribe = useAuthStore.subscribe((state, previous) => {
        const key = (session: MobileAuthSession | null) => session ? `${mobileAuthScopeKey(session)}|${session.sessionId}` : '';
        if (key(state.session) === key(previous.session) && state.accessDecision === previous.accessDecision) return;
        const session = state.session;
        const previousSession = previous.session;
        if (!session || !previousSession || session.stationPeerId !== previousSession.stationPeerId
          || session.actorRef.ptid !== previousSession.actorRef.ptid || session.deviceId !== previousSession.deviceId) {
          mobileAgentRuntime.fence();
        } else void mobileAgentRuntime.suspend().catch(() => undefined);
        if (!suspended) {
          transition = transition.catch(() => undefined).then(rebind);
          void transition.catch(() => undefined);
        }
      });
      await rebind();
    },
    async suspend() {
      suspended = true;
      await invoke('agent_capability_stop');
      await mobileAgentRuntime.suspend();
    },
    async resume(next) { context = next; suspended = false; await rebind(); },
    async teardown() {
      suspended = true; unsubscribe?.(); unsubscribe = null; context = null;
      mobileAgentRuntime.fence(); await transition.catch(() => undefined);
      await invoke('agent_capability_stop');
      return { runtimeId: 'agent', success: true, durationMs: 0 };
    },
  };
}
