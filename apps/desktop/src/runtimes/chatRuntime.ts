import type { RuntimeDescriptor } from '../kernel/runtime';
import { EVENT, eventBus } from '../kernel/events';
import { isDocumentHidden, onDocumentForeground } from '../kernel/documentVisibility';
import type { AgentTurnStreamEventPayload } from '../kernel/events/types';
import {
  classifyAgentTurnTerminalEvent,
  projectAgentTurnErrorPayload,
  streamAgentTurnReplay,
  type AgentTurnSourceDelivery,
  type StreamEvent,
} from '../services/desktop_api';
import { createDesktopClientStorageRuntime } from '../storage/desktopClientStorage';
import {
  type ActiveAgentTurnRecovery,
  type AgentTurnRecoveryPhase,
  useAgentTurnRecoveryStore,
} from '../store/agentTurnRecovery';
import {
  type RecoveredTurnTerminal,
  chatComposerDraftOwner,
  useChatStore,
} from '../store/chat';
import { isAgentDraftKey } from '../store/agentDraft';
import { terminalReasonFromStreamData } from '../store/streaming/handler';
import { log } from '../utils/logger';
import { createChatTurnReadingOwner } from './chatTurnReading';
import { useChatQueueEditStore } from '../store/chatQueueEdits';
import { createChatTurnDirectionsOwner } from './chatTurnDirections';

const RECOVERY_STORAGE_KEY = 'agent-turn-recovery';
const RECOVERY_RECONCILE_INTERVAL_MS = 15_000;
const RECOVERY_PHASES = new Set<AgentTurnRecoveryPhase>([
  'CONNECTED',
  'CONNECTION_LOST',
  'RECONNECTING',
  'REPLAYING',
  'RECONCILING',
  'RECOVERY_FAILED',
]);
const AUTHORITATIVE_SNAPSHOT_STATUSES = new Set([
  'queued',
  'running',
  'waiting_local_tool',
  'completed',
  'failed',
  'cancelled',
  'interrupted',
]);

// #region debug-point A-D:native-replay-delivery
function reportNativeReplayDebug(
  hypothesisId: string,
  location: string,
  msg: string,
  data: Record<string, unknown>,
): void {
  if (import.meta.env.VITE_ACCEPTANCE_HARNESS !== '1') return;
  void fetch('http://127.0.0.1:7777/event', {
    method: 'POST',
    body: JSON.stringify({
      sessionId: 'native-replay-timeout',
      runId: 'post-fix',
      hypothesisId,
      location,
      msg: `[DEBUG] ${msg}`,
      data,
      ts: Date.now(),
    }),
  }).catch(() => {});
}
// #endregion

interface RecoverySubscription {
  turnId: string;
  streamGeneration: number;
  recoveryEpoch: number;
  liveTailEstablished: boolean;
  controller: AbortController;
  eventChain: Promise<void>;
}

interface AuthoritativeTurnSnapshot {
  event: StreamEvent;
  status: string;
  terminal: RecoveredTurnTerminal | null;
  sourceDelivery: AgentTurnSourceDelivery;
}

interface SourceBoundReplayDelivery extends AgentTurnStreamEventPayload {
  sourceDelivery: AgentTurnSourceDelivery;
  deliveryOnly: true;
}

export interface AgentTurnSnapshotReloadResult {
  source: 'station-snapshot-reconcile';
  actorId: string;
  conversationId: string;
  turnId: string;
  streamId: string;
  streamGeneration: number;
  status: string;
  sequence: number;
  terminal: boolean;
  terminalStatus: RecoveredTurnTerminal['status'] | null;
  sourceDelivery: AgentTurnSourceDelivery;
}

let installed = false;
let actorId: string | null = null;
let actorBootstrapSequence = 0;
let unsubscribeStream: (() => void) | null = null;
let unsubscribeRecoveryRetry: (() => void) | null = null;
let unsubscribeTurnAdmitted: (() => void) | null = null;
let unsubscribeTurnQueueCancelled: (() => void) | null = null;
let reconcileTimer: ReturnType<typeof setInterval> | null = null;
let unsubscribeForeground: (() => void) | null = null;
let persistence:
  | ReturnType<typeof createDesktopClientStorageRuntime>['repositories']['runtimeProjection']
  | null = null;
let persistenceChain: Promise<void> = Promise.resolve();
const recoverySubscriptions = new Map<string, RecoverySubscription>();
const readingOwner = createChatTurnReadingOwner();

/** Artifact recapture appends original events without admitting another Turn. */
export function refreshAgentTurnReading(conversationId: string, turnId: string): void {
  readingOwner.refreshTurn(conversationId, turnId);
}
const directionsOwner = createChatTurnDirectionsOwner();
export const submitCurrentTurnDirection = (originalKey?: string) => directionsOwner.submit(originalKey);
export const withdrawCurrentTurnDirection = (directionId: string, recordKey?: string) => directionsOwner.withdraw(directionId, recordKey);
let teardownRecoveryActorId: string | null = null;
let teardownFailedRecoveryRecords: Record<string, ActiveAgentTurnRecovery> = {};

function activeRecords(): Record<string, ActiveAgentTurnRecovery> {
  return useAgentTurnRecoveryStore.getState().active;
}

function sameRecoveryRecord(
  left: ActiveAgentTurnRecovery,
  right: ActiveAgentTurnRecovery,
): boolean {
  return (
    left.actorId === right.actorId
    && left.conversationId === right.conversationId
    && left.turnId === right.turnId
    && left.streamId === right.streamId
    && left.streamGeneration === right.streamGeneration
    && left.cursor === right.cursor
    && left.phase === right.phase
    && left.updatedAt === right.updatedAt
    && left.recoveryEpoch === right.recoveryEpoch
    && left.failureKey === right.failureKey
  );
}

export function parsePersistedAgentTurnRecoveries(
  expectedActorId: string,
  value: unknown,
): Record<string, ActiveAgentTurnRecovery> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const records: Record<string, ActiveAgentTurnRecovery> = {};
  for (const [mapKey, candidate] of Object.entries(value)) {
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) continue;
    const record = candidate as Partial<ActiveAgentTurnRecovery>;
    if (
      record.actorId !== expectedActorId
      || record.conversationId !== mapKey
      || typeof record.agentId !== 'string'
      || typeof record.turnId !== 'string'
      || typeof record.streamId !== 'string'
      || !Number.isSafeInteger(record.streamGeneration)
      || Number(record.streamGeneration) <= 0
      || !Number.isSafeInteger(record.cursor)
      || Number(record.cursor) < 0
      || typeof record.phase !== 'string'
      || !RECOVERY_PHASES.has(record.phase as AgentTurnRecoveryPhase)
      || !Number.isSafeInteger(record.startedAt)
      || !Number.isSafeInteger(record.updatedAt)
      || !Number.isSafeInteger(record.recoveryEpoch)
    ) {
      continue;
    }
    records[mapKey] = record as ActiveAgentTurnRecovery;
  }
  return records;
}

function persistActiveRecords(): Promise<void> {
  const repository = persistence;
  if (!repository || !actorId) return persistenceChain;
  const snapshot = { ...activeRecords() };
  persistenceChain = persistenceChain
    .then(async () => {
      await repository.write(RECOVERY_STORAGE_KEY, snapshot);
    })
    .catch((error) => {
      log.error('chatRuntime', 'failed to persist active Agent turns', {
        error: String(error),
      });
    });
  return persistenceChain;
}

export function flushAgentTurnRecoveryPersistence(): Promise<void> {
  return persistActiveRecords();
}

function streamEvent(
  record: ActiveAgentTurnRecovery,
  event: string,
  data: Record<string, unknown> = {},
): StreamEvent {
  return {
    event,
    data: {
      ...data,
      turnId: record.turnId,
      conversationId: record.conversationId,
      seq: data.seq ?? record.cursor,
      streamGeneration: record.streamGeneration,
    },
  };
}

function transition(
  record: ActiveAgentTurnRecovery,
  phase: AgentTurnRecoveryPhase,
  event: string,
  data: Record<string, unknown> = {},
): ActiveAgentTurnRecovery | null {
  const next = useAgentTurnRecoveryStore
    .getState()
    .setPhase(record.conversationId, record.turnId, phase, data.error as string | undefined);
  if (!next) return null;
  useChatStore
    .getState()
    .applyRecoveredTurnEvent(
      next.conversationId,
      next.agentId,
      next.turnId,
      streamEvent(next, event, data),
    );
  persistActiveRecords();
  return next;
}

function currentRecord(
  conversationId: string,
  turnId: string,
  streamGeneration: number,
  recoveryEpoch?: number,
): ActiveAgentTurnRecovery | null {
  const current = activeRecords()[conversationId];
  if (
    current?.turnId !== turnId
    || current.streamGeneration !== streamGeneration
    || (recoveryEpoch !== undefined && current.recoveryEpoch !== recoveryEpoch)
  ) {
    return null;
  }
  return current;
}

function terminalFromEvent(event: StreamEvent): RecoveredTurnTerminal | null {
  const status = classifyAgentTurnTerminalEvent(event);
  if (!status || status === 'queued') return null;
  const snapshotContent =
    event.event === 'snapshot' && typeof event.data.text === 'string'
      ? event.data.text
      : undefined;
  const typedError = status === 'failed' ? projectAgentTurnErrorPayload(event.data) : undefined;
  return {
    status,
    reason: typedError?.locale_key || typedError?.error
      || terminalReasonFromStreamData(event.data).trim() || undefined,
    ...(typedError ? { typedError } : {}),
    ...(snapshotContent !== undefined ? { content: snapshotContent } : {}),
  };
}

function parseAuthoritativeTurnSnapshot(
  record: ActiveAgentTurnRecovery,
  event: StreamEvent,
): AuthoritativeTurnSnapshot {
  const turnId = String(event.data.turnId || event.data.turn_id || '').trim();
  const conversationId = String(
    event.data.conversationId || event.data.conversation_id || '',
  ).trim();
  const status = String(event.data.status || '').trim().toLowerCase();
  const sequence = Number(event.data.seq ?? event.data.sequence);
  const sourceDelivery = event.sourceDelivery;
  if (
    event.event !== 'snapshot'
    || event.ptid !== record.actorId
    || turnId !== record.turnId
    || conversationId !== record.conversationId
    || !AUTHORITATIVE_SNAPSHOT_STATUSES.has(status)
    || !Number.isSafeInteger(sequence)
    || sequence < record.cursor
    || !sourceDelivery
    || sourceDelivery.transport !== 'station-sse'
    || sourceDelivery.ptid !== record.actorId
    || sourceDelivery.conversationId !== record.conversationId
    || sourceDelivery.turnId !== record.turnId
    || sourceDelivery.sequence !== sequence
    || sourceDelivery.rawPayload.eventType !== event.event
  ) {
    throw new Error('chat.agentTurnRecovery.snapshotInvalid');
  }
  return {
    event: {
      ...event,
      data: {
        ...event.data,
        turnId,
        conversationId,
        seq: sequence,
      },
    },
    status,
    terminal: terminalFromEvent(event),
    sourceDelivery,
  };
}

function loadAuthoritativeTurnSnapshot(
  record: ActiveAgentTurnRecovery,
): Promise<AuthoritativeTurnSnapshot> {
  // #region debug-point A:snapshot-reload-start
  reportNativeReplayDebug('A', 'chatRuntime.ts:loadAuthoritativeTurnSnapshot', 'snapshot reload started', {
    cursor: record.cursor,
    streamGeneration: record.streamGeneration,
  });
  // #endregion
  return new Promise((resolve, reject) => {
    let settled = false;
    let abortRequested = false;
    let controller: AbortController | null = null;
    const finish = (
      result: AuthoritativeTurnSnapshot | null,
      error?: Error,
    ) => {
      if (settled) return;
      settled = true;
      if (controller) controller.abort();
      else abortRequested = true;
      // #region debug-point A:reload-finished
      reportNativeReplayDebug('A', 'chatRuntime.ts:loadAuthoritativeTurnSnapshot.finish', 'snapshot reload finished', {
        outcome: error ? 'error' : 'snapshot',
        error: error?.message ?? null,
        eventType: result?.event.event ?? null,
        sequence: result?.sourceDelivery.sequence ?? null,
      });
      // #endregion
      if (error) reject(error);
      else if (result) resolve(result);
    };
    controller = streamAgentTurnReplay(
      {
        conversation_id: record.conversationId,
        turn_id: record.turnId,
        after_seq: record.cursor,
      },
      (event) => {
        // #region debug-point B-D:replay-event
        reportNativeReplayDebug('B-D', 'chatRuntime.ts:loadAuthoritativeTurnSnapshot.onEvent', 'replay event received', {
          eventType: event.event,
          hasSourceDelivery: Boolean(event.sourceDelivery),
          sequence: event.sourceDelivery?.sequence ?? null,
        });
        // #endregion
        if (event.event !== 'snapshot') {
          if (event.sourceDelivery) {
            eventBus.publish(EVENT.AGENT_TURN_STREAM_EVENT, {
              streamId: record.streamId,
              streamGeneration: record.streamGeneration,
              ptid: record.actorId,
              conversationId: record.conversationId,
              agentId: record.agentId,
              event: event.event,
              data: event.data,
              timestampMs: Date.now(),
              sourceDelivery: event.sourceDelivery,
              deliveryOnly: true,
            } as SourceBoundReplayDelivery);
          }
          return;
        }
        try {
          finish(parseAuthoritativeTurnSnapshot(record, event));
        } catch (error) {
          finish(
            null,
            error instanceof Error ? error : new Error(String(error)),
          );
        }
      },
      (error) => finish(null, error),
      record.actorId,
    );
    if (abortRequested) controller.abort();
  });
}

function stopRecoverySubscription(conversationId: string): void {
  const subscription = recoverySubscriptions.get(conversationId);
  if (!subscription) return;
  recoverySubscriptions.delete(conversationId);
  subscription.controller.abort();
}

async function failRecovery(
  record: ActiveAgentTurnRecovery,
  recoveryEpoch: number,
  reason: string,
  error: Error,
): Promise<void> {
  const current = currentRecord(
    record.conversationId,
    record.turnId,
    record.streamGeneration,
    recoveryEpoch,
  );
  if (!current) return;
  const failed = transition(current, 'RECOVERY_FAILED', 'recovery_failed', {
    reason,
    error: error.message || 'chat.agentTurnRecovery.recoveryFailed',
  });
  if (!failed) return;
  try {
    await useChatStore
      .getState()
      .reconcileRecoveredTurn(failed.conversationId, failed.turnId, null);
  } catch (snapshotError) {
    log.warn('chatRuntime', 'durable Agent snapshot reload failed', {
      conversationId: failed.conversationId,
      turnId: failed.turnId,
      error: String(snapshotError),
    });
  }
  await persistActiveRecords();
}

async function consumeRecoveryEvent(
  record: ActiveAgentTurnRecovery,
  recoveryEpoch: number,
  event: StreamEvent,
): Promise<void> {
  if (!event.ptid || event.ptid !== actorId) return;
  const current = currentRecord(
    record.conversationId,
    record.turnId,
    record.streamGeneration,
    recoveryEpoch,
  );
  if (!current) return;

  if (event.event === 'connected') {
    await useChatStore
      .getState()
      .reconcileRecoveredTurn(current.conversationId, current.turnId, null);
    if (!currentRecord(
      record.conversationId,
      record.turnId,
      record.streamGeneration,
      recoveryEpoch,
    )) {
      stopRecoverySubscription(record.conversationId);
      await persistActiveRecords();
      return;
    }
  }

  const payload: AgentTurnStreamEventPayload = {
    streamId: current.streamId,
    streamGeneration: current.streamGeneration,
    ptid: event.ptid,
    conversationId: current.conversationId,
    agentId: current.agentId,
    event: event.event,
    data: {
      ...event.data,
      turnId: current.turnId,
      conversationId: current.conversationId,
      streamGeneration: current.streamGeneration,
    },
    timestampMs: Date.now(),
  };
  if (event.sourceDelivery) {
    const sourceDelivery: SourceBoundReplayDelivery = {
      ...payload,
      sourceDelivery: event.sourceDelivery,
      deliveryOnly: true,
    };
    eventBus.publish(EVENT.AGENT_TURN_STREAM_EVENT, sourceDelivery);
  }
  const subscription = recoverySubscriptions.get(current.conversationId);
  if (
    !subscription
    || subscription.turnId !== current.turnId
    || subscription.streamGeneration !== current.streamGeneration
    || subscription.recoveryEpoch !== recoveryEpoch
  ) {
    return;
  }
  const terminal = terminalFromEvent(event);
  const liveTailEstablished = subscription.liveTailEstablished;
  const terminalClosesRecovery = Boolean(terminal)
    && (event.event === 'snapshot' || liveTailEstablished);
  if (event.event === 'catchup_done') {
    subscription.liveTailEstablished = true;
  }
  const reduction = useAgentTurnRecoveryStore.getState().consume(
    current.actorId,
    payload,
    { deferTerminalClosure: Boolean(terminal) && !terminalClosesRecovery },
  );
  // #region debug-point E:recovery-terminal-boundary
  reportNativeReplayDebug(
    'E',
    'chatRuntime.ts:consumeRecoveryEvent',
    'recovery event closure evaluated',
    {
      eventType: event.event,
      sequence: Number(event.data.seq ?? event.data.sequence ?? 0),
      terminalEvent: Boolean(terminal),
      liveTailEstablished,
      terminalClosesRecovery,
      reductionAccepted: reduction.accepted,
      reductionTerminal: reduction.terminal,
    },
  );
  // #endregion
  if (!reduction.accepted) return;

  try {
    useChatStore
      .getState()
      .applyRecoveredTurnEvent(
        current.conversationId,
        current.agentId,
        current.turnId,
        { event: event.event, data: payload.data },
      );
    if (terminalClosesRecovery && terminal) {
      await useChatStore
        .getState()
        .reconcileRecoveredTurn(current.conversationId, current.turnId, terminal);
    }
  } catch (error) {
    if (!terminalClosesRecovery) throw error;
    log.warn('chatRuntime', 'terminal Agent turn message sync failed', {
      conversationId: current.conversationId,
      turnId: current.turnId,
      error: String(error),
    });
  } finally {
    if (terminalClosesRecovery) {
      try {
        stopRecoverySubscription(current.conversationId);
      } finally {
        await persistActiveRecords();
      }
    } else {
      void persistActiveRecords();
    }
  }
  if (terminalClosesRecovery) {
    // The conversation slot is free; promote the next FIFO head immediately
    // instead of waiting for the periodic queue sync, so its first events are
    // never missed beyond replay catch-up.
    void syncPendingTurnQueues().catch(() => undefined);
  }
}

function recoverTurn(
  record: ActiveAgentTurnRecovery,
  reason: string,
  force = false,
): void {
  const existing = recoverySubscriptions.get(record.conversationId);
  if (
    existing
    && existing.turnId === record.turnId
    && existing.streamGeneration === record.streamGeneration
    && !force
  ) {
    return;
  }
  stopRecoverySubscription(record.conversationId);

  const reconnecting = transition(record, 'RECONNECTING', 'reconnecting', { reason });
  if (!reconnecting) return;
  const replaying = transition(reconnecting, 'REPLAYING', 'replaying', { reason });
  if (!replaying) return;
  const recoveryEpoch = replaying.recoveryEpoch;

  const subscription: RecoverySubscription = {
    turnId: replaying.turnId,
    streamGeneration: replaying.streamGeneration,
    recoveryEpoch,
    liveTailEstablished: false,
    controller: new AbortController(),
    eventChain: Promise.resolve(),
  };
  recoverySubscriptions.set(replaying.conversationId, subscription);
  let replayRecord = replaying;
  const controller = streamAgentTurnReplay(
    {
      conversation_id: replaying.conversationId,
      turn_id: replaying.turnId,
      after_seq: replaying.cursor,
    },
    (event) => {
      subscription.eventChain = subscription.eventChain
        .then(() => consumeRecoveryEvent(replayRecord, recoveryEpoch, event))
        .catch((error) => failRecovery(
          replayRecord,
          recoveryEpoch,
          reason,
          error instanceof Error ? error : new Error(String(error)),
        ));
    },
    (error) => {
      subscription.eventChain = subscription.eventChain
        .then(() => failRecovery(replayRecord, recoveryEpoch, reason, error));
    },
    replaying.actorId,
  );
  subscription.controller = controller;
  // Register the transport's actual identity before its asynchronous delivery.
  // The provisional queue record must never compete with an older live stream
  // under a fixed unit generation or reuse that stream's operation identity.
  const adopted = useAgentTurnRecoveryStore.getState().consume(replaying.actorId, {
    streamId: controller.streamId,
    streamGeneration: controller.streamGeneration,
    ptid: replaying.actorId,
    conversationId: replaying.conversationId,
    agentId: replaying.agentId,
    event: 'replaying',
    data: { turnId: replaying.turnId, conversationId: replaying.conversationId, seq: replaying.cursor },
    timestampMs: Date.now(),
  });
  if (!adopted.accepted || !adopted.record) {
    stopRecoverySubscription(replaying.conversationId);
    void failRecovery(replaying, recoveryEpoch, reason, new Error('chat.agentTurnRecovery.snapshotRejected'));
    return;
  }
  replayRecord = adopted.record;
  subscription.streamGeneration = replayRecord.streamGeneration;
  void persistActiveRecords();
}

const admittingTurns = new Set<string>();

/**
 * Tail the Turn pre-bound to a FIFO queue head. The Turn exists from enqueue
 * time on. The current Turn keeps the conversation's recovery slot until its
 * original terminal event or snapshot settles it. The FIFO head then catches
 * up through its own replay, including execution and approval events.
 */
function followAdmittedTurn(params: {
  conversationId: string;
  agentId: string;
  turnId: string;
  attemptId?: string;
}): void {
  const currentActorId = actorId;
  if (!currentActorId) return;
  const { conversationId, agentId, turnId, attemptId } = params;
  const followKey = `${conversationId}:${turnId}`;
  if (admittingTurns.has(followKey)) return;
  const existing = activeRecords()[conversationId];
  // Enqueue binds another Turn, but does not settle the running predecessor.
  // Its terminal consumer triggers queue sync before the next head attaches.
  if (existing && existing.turnId !== turnId) return;
  if (existing?.turnId === turnId && !attemptId) return;
  admittingTurns.add(followKey);
  try {
    if (attemptId) {
      stopRecoverySubscription(conversationId);
      useAgentTurnRecoveryStore.getState().clear(conversationId, turnId);
      readingOwner.refreshTurn(conversationId, turnId);
    }
    // Any replay transport opens with a per-session generation greater than
    // the execute stream's, so a unit seed is always older and gets advanced.
    const record = useAgentTurnRecoveryStore.getState().admit({
      actorId: currentActorId,
      conversationId,
      agentId,
      turnId,
      streamGeneration: 1,
    });
    void persistActiveRecords();
    // The prior Turn is already settled, or an explicit same-Turn retry has
    // replaced its attempt. Bind only this original head's replay identity.
    recoverTurn(record, 'queued-admission', true);
  } finally {
    admittingTurns.delete(followKey);
  }
}

/**
 * Close the tail immediately after an explicit queued cancellation. Station
 * also projects eventless cancellation through the original replay snapshot,
 * covering admission rejection and cancellation from another client.
 */
function cancelQueuedTurnFollow(params: {
  conversationId: string;
  turnId: string;
}): void {
  const { conversationId, turnId } = params;
  const existing = activeRecords()[conversationId];
  if (!existing || existing.turnId !== turnId) return;
  admittingTurns.delete(`${conversationId}:${turnId}`);
  stopRecoverySubscription(conversationId);
  useAgentTurnRecoveryStore.getState().clear(conversationId, turnId);
  void persistActiveRecords();
}

/**
 * Queue facts live in the chat store; keep polling a conversation while it
 * holds an awaiting-admission operation or visible queue entries so an
 * admitted entry is detected without a page reload.
 */
async function syncPendingTurnQueues(): Promise<void> {
  if (!actorId) return;
  const state = useChatStore.getState();
  const conversationIds = new Set<string>();
  for (const [key, queue] of Object.entries(state.turnQueues)) {
    if ((queue.entries?.length ?? 0) > 0) conversationIds.add(key);
  }
  for (const operation of Object.values(state.operations)) {
    if (operation.awaitingAdmission && operation.conversationId) {
      conversationIds.add(operation.conversationId);
    }
  }
  await Promise.all(
    Array.from(conversationIds)
      .filter((conversationId) => !isAgentDraftKey(conversationId))
      .map((conversationId) => state.syncTurnQueue(conversationId)),
  );
}

function consumeLiveEvent(payload: AgentTurnStreamEventPayload): void {
  readingOwner.consume(payload);
  directionsOwner.consume(payload);
  if ((payload as Partial<SourceBoundReplayDelivery>).deliveryOnly) return;
  const currentActorId = actorId;
  if (!currentActorId || payload.ptid !== currentActorId) return;
  const reduction = useAgentTurnRecoveryStore.getState().consume(currentActorId, payload);
  if (!reduction.accepted) return;

  const subscription = recoverySubscriptions.get(payload.conversationId);
  if (
    subscription
    && (
      payload.streamGeneration > subscription.streamGeneration
      || (reduction.terminal && payload.streamGeneration === subscription.streamGeneration)
    )
  ) {
    stopRecoverySubscription(payload.conversationId);
  }
  if (
    reduction.record?.phase === 'CONNECTION_LOST'
    && payload.data.recoveryHandoff === true
  ) {
    recoverTurn(reduction.record, 'connection-lost', true);
  }
  void persistActiveRecords();
}

function reconcileActiveTurns(
  reason: string,
  preservedFailedConversations: ReadonlySet<string> = new Set(),
): void {
  for (const record of Object.values(activeRecords())) {
    // A live stream owns CONNECTED until it reports transport loss. Bootstrap
    // is the only reconciliation pass without an existing live-stream owner.
    if (record.phase === 'CONNECTED' && reason !== 'bootstrap') {
      continue;
    }
    if (
      record.phase === 'RECOVERY_FAILED'
      && (
        reason !== 'bootstrap'
        || preservedFailedConversations.has(record.conversationId)
      )
    ) {
      continue;
    }
    recoverTurn(record, reason);
  }
}

function runPeriodicRecoveryReconcile(): void {
  readingOwner.reconcile();
  directionsOwner.reconcile();
  reconcileActiveTurns('periodic');
  void syncPendingTurnQueues().catch((error) => {
    log.warn('chatRuntime', 'Periodic turn-queue sync failed', {
      error: String(error),
    });
  });
}

function installTimer(): void {
  if (reconcileTimer) return;
  reconcileTimer = setInterval(() => {
    // Background tabs skip the recovery backstop; live events keep flowing
    // and the foreground listener runs one immediate catch-up.
    if (isDocumentHidden()) return;
    runPeriodicRecoveryReconcile();
  }, RECOVERY_RECONCILE_INTERVAL_MS);
  unsubscribeForeground = onDocumentForeground(runPeriodicRecoveryReconcile);
}

export function retryAgentTurnRecovery(conversationId: string): void {
  const record = activeRecords()[conversationId];
  if (!record || record.phase !== 'RECOVERY_FAILED') return;
  recoverTurn(record, 'user-retry', true);
}

export async function reloadAgentTurnSnapshot(
  conversationId: string,
): Promise<AgentTurnSnapshotReloadResult> {
  const record = activeRecords()[conversationId];
  if (!record) {
    throw new Error('chat.agentTurnRecovery.reloadTargetMissing');
  }
  stopRecoverySubscription(conversationId);
  try {
    const snapshot = await loadAuthoritativeTurnSnapshot(record);
    let current = currentRecord(
      record.conversationId,
      record.turnId,
      record.streamGeneration,
      record.recoveryEpoch,
    );
    if (!current) {
      throw new Error('chat.agentTurnRecovery.reloadTargetChanged');
    }
    await useChatStore
      .getState()
      .reconcileRecoveredTurn(
        current.conversationId,
        current.turnId,
        snapshot.terminal,
      );
    // #region debug-point A-D:post-snapshot-reconcile
    const reconciledChatState = useChatStore.getState();
    const reconciledMessages = Array.isArray(reconciledChatState.messages)
      ? reconciledChatState.messages
      : [];
    const reconciledMessage = [...reconciledMessages]
      .reverse()
      .find((message) => message.turnId === current?.turnId);
    reportNativeReplayDebug(
      'A-D',
      'chatRuntime.ts:reloadAgentTurnSnapshot.reconciled',
      'snapshot reconcile projected',
      {
        snapshotStatus: snapshot.status,
        snapshotTerminalStatus: snapshot.terminal?.status ?? null,
        snapshotContentLength: snapshot.terminal?.content?.length ?? null,
        operationStatus:
          reconciledChatState.operations?.[current.conversationId]?.status ?? null,
        messageTerminalStatus: reconciledMessage?.terminalStatus ?? null,
        messageContentLength: reconciledMessage?.content.length ?? null,
      },
    );
    // #endregion
    current = currentRecord(
      record.conversationId,
      record.turnId,
      record.streamGeneration,
      record.recoveryEpoch,
    );
    if (!current) {
      throw new Error('chat.agentTurnRecovery.reloadTargetChanged');
    }
    const reconciling = transition(
      current,
      'RECONCILING',
      'reconciling',
      {
        reason: 'user-snapshot-reload',
        status: snapshot.status,
      },
    );
    if (!reconciling) {
      throw new Error('chat.agentTurnRecovery.reloadTargetChanged');
    }
    const connected = transition(reconciling, 'CONNECTED', 'connected', {
      reason: 'user-snapshot-reload',
      status: snapshot.status,
    });
    if (!connected) {
      throw new Error('chat.agentTurnRecovery.reloadTargetChanged');
    }
    current = connected;
    const payload: AgentTurnStreamEventPayload = {
      streamId: current.streamId,
      streamGeneration: current.streamGeneration,
      ptid: current.actorId,
      conversationId: current.conversationId,
      agentId: current.agentId,
      event: snapshot.event.event,
      data: snapshot.event.data,
      timestampMs: Date.now(),
    };
    eventBus.publish(EVENT.AGENT_TURN_STREAM_EVENT, {
      ...payload,
      sourceDelivery: snapshot.sourceDelivery,
      deliveryOnly: true,
    } as SourceBoundReplayDelivery);
    const reduction = useAgentTurnRecoveryStore
      .getState()
      .consume(current.actorId, payload);
    if (!reduction.accepted || Boolean(snapshot.terminal) !== reduction.terminal) {
      throw new Error('chat.agentTurnRecovery.snapshotRejected');
    }
    const result: AgentTurnSnapshotReloadResult = {
      source: 'station-snapshot-reconcile',
      actorId: current.actorId,
      conversationId: current.conversationId,
      turnId: current.turnId,
      streamId: current.streamId,
      streamGeneration: current.streamGeneration,
      status: snapshot.status,
      sequence: Number(snapshot.event.data.seq),
      terminal: reduction.terminal,
      terminalStatus: snapshot.terminal?.status ?? null,
      sourceDelivery: snapshot.sourceDelivery,
    };
    if (reduction.terminal) {
      stopRecoverySubscription(current.conversationId);
      await persistActiveRecords();
      return result;
    }
    if (!reduction.record) {
      throw new Error('chat.agentTurnRecovery.snapshotRejected');
    }
    recoverTurn(reduction.record, 'user-snapshot-reload', true);
    await persistActiveRecords();
    return result;
  } catch (error) {
    const reloadError = error instanceof Error ? error : new Error(String(error));
    await failRecovery(
      record,
      record.recoveryEpoch,
      'user-snapshot-reload',
      reloadError,
    );
    throw reloadError;
  }
}

export const chatRuntime: RuntimeDescriptor = {
  id: 'agent-chat',
  scope: 'session',
  install() {
    if (installed) return;
    installed = true;
    unsubscribeStream = eventBus.subscribe(EVENT.AGENT_TURN_STREAM_EVENT, consumeLiveEvent);
    unsubscribeRecoveryRetry = eventBus.subscribe(
      EVENT.AGENT_TURN_RECOVERY_RETRY_REQUESTED,
      ({ conversationId }) => retryAgentTurnRecovery(conversationId),
    );
    unsubscribeTurnAdmitted = eventBus.subscribe(
      EVENT.AGENT_TURN_ADMITTED,
      (admission) => {
        followAdmittedTurn(admission);
      },
    );
    unsubscribeTurnQueueCancelled = eventBus.subscribe(
      EVENT.AGENT_TURN_QUEUE_CANCELLED,
      ({ conversationId, turnId }) => {
        cancelQueuedTurnFollow({ conversationId, turnId });
      },
    );
    installTimer();
  },
  teardown() {
    if (!installed) return;
    installed = false;
    readingOwner.teardown();
    directionsOwner.teardown();
    chatComposerDraftOwner.teardown();
    useChatQueueEditStore.getState().teardown();
    actorBootstrapSequence += 1;
    unsubscribeStream?.();
    unsubscribeStream = null;
    unsubscribeRecoveryRetry?.();
    unsubscribeRecoveryRetry = null;
    unsubscribeTurnAdmitted?.();
    unsubscribeTurnAdmitted = null;
    unsubscribeTurnQueueCancelled?.();
    unsubscribeTurnQueueCancelled = null;
    if (reconcileTimer) clearInterval(reconcileTimer);
    reconcileTimer = null;
    unsubscribeForeground?.();
    unsubscribeForeground = null;
    admittingTurns.clear();
    for (const conversationId of recoverySubscriptions.keys()) {
      stopRecoverySubscription(conversationId);
    }
    teardownRecoveryActorId = actorId;
    teardownFailedRecoveryRecords = Object.fromEntries(
      Object.entries(activeRecords())
        .filter(([, record]) => record.phase === 'RECOVERY_FAILED')
        .map(([conversationId, record]) => [
          conversationId,
          { ...record },
        ]),
    );
    actorId = null;
    persistence = null;
    useAgentTurnRecoveryStore.getState().reset();
  },
  async bootstrap(nextActorId) {
    if (!nextActorId) return;
    const bootstrapSequence = ++actorBootstrapSequence;
    const recoveryActorId = nextActorId;
    const preservedFailedConversations = new Set<string>();
    if (actorId === recoveryActorId) {
      for (const record of Object.values(activeRecords())) {
        if (record.phase === 'RECOVERY_FAILED') {
          preservedFailedConversations.add(record.conversationId);
        }
      }
    }
    actorId = recoveryActorId;
    readingOwner.bootstrap();
    directionsOwner.bootstrap();
    void chatComposerDraftOwner.bootstrap();
    void useChatQueueEditStore.getState().bootstrap();
    useAgentTurnRecoveryStore.getState().beginActor(recoveryActorId);
    const repository = createDesktopClientStorageRuntime({
      ptid: recoveryActorId,
    }).repositories.runtimeProjection;
    persistence = repository;
    const persisted = await repository.readValue(RECOVERY_STORAGE_KEY);
    if (
      !installed
      || actorId !== recoveryActorId
      || bootstrapSequence !== actorBootstrapSequence
      || persistence !== repository
    ) {
      return;
    }
    const persistedRecoveries =
      parsePersistedAgentTurnRecoveries(recoveryActorId, persisted);
    if (teardownRecoveryActorId === recoveryActorId) {
      for (const [conversationId, persistedRecord] of Object.entries(
        persistedRecoveries,
      )) {
        const teardownRecord = teardownFailedRecoveryRecords[conversationId];
        if (
          teardownRecord
          && sameRecoveryRecord(teardownRecord, persistedRecord)
        ) {
          preservedFailedConversations.add(conversationId);
        }
      }
    }
    teardownRecoveryActorId = null;
    teardownFailedRecoveryRecords = {};
    useAgentTurnRecoveryStore
      .getState()
      .mergePersisted(
        recoveryActorId,
        persistedRecoveries,
      );
    reconcileActiveTurns('bootstrap', preservedFailedConversations);
  },
  async reconcile(reason) {
    void chatComposerDraftOwner.bootstrap();
    void useChatQueueEditStore.getState().bootstrap();
    readingOwner.reconcile();
    reconcileActiveTurns(reason);
  },
};
