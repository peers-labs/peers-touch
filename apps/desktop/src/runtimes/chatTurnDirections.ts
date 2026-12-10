import { create, fromJson, toJson } from '@bufbuild/protobuf';
import { replaceEqualDeep } from '@tanstack/query-core';
import { ListTurnDirectionsResponseSchema, SubmitTurnDirectionRequestSchema, type SubmitTurnDirectionRequest } from '../gen/proto/domain/agent/agent_pb';
import type { AgentTurnStreamEventPayload } from '../kernel/events/types';
import { turnDirectionApi } from '../services/desktop_api';
import { createDesktopClientStorageRuntime } from '../storage/desktopClientStorage';
import { getChatProjectionEpoch, useChatStore } from '../store/chat';
import { useSessionStore } from '../store/session';
import { isActiveOperation } from '../store/streaming/operations';
import {
  turnDirectionKey, useChatTurnDirectionsStore, type TurnDirectionProjection,
} from '../store/chatTurnDirections';
import type { TurnReadingScope } from '../store/chatTurnReading';

const STORAGE_KEY = 'turn-direction-commands';
const MAX_RECORDS = 80;
const MAX_TEXT_BYTES = 16 * 1024;
// Captured repositories keep writes bound to the original Station/Actor even
// after teardown. Returning to that scope waits for the same write chain.
let persistenceChain: Promise<unknown> = Promise.resolve();

function currentScope(): TurnReadingScope | null {
  const session = useSessionStore.getState();
  const actorId = session.currentUser?.actorPtid;
  return session.authenticated && actorId && session.stationPeerId
    ? { actorId, stationPeerId: session.stationPeerId, epoch: session.sessionEpoch } : null;
}

function sameScope(a: TurnReadingScope | null, b: TurnReadingScope | null): boolean {
  return !!a && !!b && a.actorId === b.actorId
    && a.stationPeerId === b.stationPeerId && a.epoch === b.epoch;
}

export function createChatTurnDirectionsOwner() {
  let scope: TurnReadingScope | null = null;
  let generation = 0;
  let unsubscribe: (() => void) | null = null;
  let commands: Record<string, SubmitTurnDirectionRequest> = {};
  const confirmedKeys = new Set<string>();
  const reads = new Map<string, Promise<void>>();
  const revisions = new Map<string, number>();
  const invalidatedReads = new Set<string>();
  const readQueue: Array<() => void> = [];
  let runningReads = 0;
  let hydration: Promise<void> | null = null;

  function current(requestGeneration = generation) {
    return requestGeneration === generation && sameScope(scope, currentScope());
  }

  function update(key: string, patch: Partial<TurnDirectionProjection>) {
    if (!current()) return;
    const state = useChatTurnDirectionsStore.getState();
    const record = state.records[key];
    if (!record) return;
    const next = replaceEqualDeep(record, { ...record, ...patch });
    if (next !== record) useChatTurnDirectionsStore.setState({ records: { ...state.records, [key]: next } });
  }

  function persist(): Promise<unknown> {
    const ownedScope = scope!;
    const repository = createDesktopClientStorageRuntime({
      ptid: ownedScope.actorId, stationPeerId: ownedScope.stationPeerId,
    }).repositories.agentComposerDrafts;
    const snapshot = Object.entries(commands).slice(-MAX_RECORDS).map(([key, request]) => ({
      request: toJson(SubmitTurnDirectionRequestSchema, request), confirmed: confirmedKeys.has(key),
    }));
    persistenceChain = persistenceChain.catch(() => {}).then(() => repository.write(STORAGE_KEY, snapshot));
    return persistenceChain;
  }

  async function hydrate() {
    if (!current() || useChatTurnDirectionsStore.getState().hydrated) return;
    if (hydration) return hydration;
    const requestGeneration = generation;
    const ownedScope = scope!;
    const work = (async () => {
      try {
        await persistenceChain.catch(() => {});
        const saved = await createDesktopClientStorageRuntime({
          ptid: ownedScope.actorId, stationPeerId: ownedScope.stationPeerId,
        }).repositories.agentComposerDrafts.readValue(STORAGE_KEY);
        if (!current(requestGeneration)) return;
        if (Array.isArray(saved)) {
          for (const value of saved.slice(-MAX_RECORDS)) {
            try {
              const wrapped = value && typeof value === 'object' && 'request' in value;
              const request = fromJson(SubmitTurnDirectionRequestSchema, wrapped ? value.request : value);
              if (!request.conversationId || !request.turnId || !request.attemptId
                || !request.toolBatchId || !request.boundaryIteration || !request.clientIdempotencyKey
                || !request.text.trim() || new TextEncoder().encode(request.text).length > MAX_TEXT_BYTES) continue;
              const key = turnDirectionKey(request.conversationId, request.turnId);
              commands[key] = request;
              if (wrapped && value.confirmed === true) confirmedKeys.add(key);
              else update(key, { retryText: request.text });
            } catch { /* Keep malformed stored input out of execution. */ }
          }
        }
        useChatTurnDirectionsStore.setState({ hydrated: true });
        selectTarget();
      } catch {
        // Preserve the unread document; submission remains blocked until a
        // later reconciliation can restore its original idempotency identity.
      }
    })();
    hydration = work;
    await work;
    if (hydration === work) hydration = null;
  }

  function selectTarget() {
    if (!current()) return;
    const chat = useChatStore.getState();
    const conversationId = chat.currentSessionKey;
    const queued = new Set(chat.turnQueues[conversationId]?.entries.map((entry) => entry.admitted_turn_id) ?? []);
    const active = [...new Set(Object.values(chat.operations)
      .filter((op) => op.sessionKey === conversationId && op.turnId
        && !op.awaitingAdmission && !queued.has(op.turnId) && isActiveOperation(op))
      .map((op) => op.turnId!))];
    // Parallel active operations are ambiguous; the composer cannot invent
    // which task to adjust. A terminal last Turn remains readable.
    const turnId = active.length === 1 ? active[0] : active.length === 0
      ? [...chat.messages].reverse().find((message) => message.turnId)?.turnId : undefined;
    const key = conversationId && turnId ? turnDirectionKey(conversationId, turnId) : null;
    const state = useChatTurnDirectionsStore.getState();
    const records = { ...state.records };
    const addedKeys: string[] = [];
    const locators = Object.entries(commands)
      .filter(([, request]) => request.conversationId === conversationId)
      .map(([commandKey, request]) => ({ key: commandKey, turnId: request.turnId }));
    if (key) locators.push({ key, turnId: turnId! });
    for (const locator of locators) {
      if (!records[locator.key]) {
        records[locator.key] = {
          conversationId, turnId: locator.turnId, phase: 'loading', submitting: false, active: false,
        };
        addedKeys.push(locator.key);
      }
      const command = commands[locator.key];
      records[locator.key] = replaceEqualDeep(records[locator.key], {
        ...records[locator.key], active: locator.key === key && active.length === 1,
        retryText: command && !confirmedKeys.has(locator.key) ? command.text : undefined,
      });
    }
    for (const recordKey of Object.keys(records)) {
      if (recordKey !== key && records[recordKey].active) {
        records[recordKey] = { ...records[recordKey], active: false };
      }
    }
    for (const oldest of Object.keys(records)) {
      if (Object.keys(records).length <= MAX_RECORDS) break;
      if (oldest !== key && !records[oldest].submitting && !reads.has(oldest)) delete records[oldest];
    }
    const nextRecords = replaceEqualDeep(state.records, records);
    if (state.targetKey !== key || nextRecords !== state.records) {
      useChatTurnDirectionsStore.setState({ targetKey: key, records: nextRecords });
    }
    if (key && state.targetKey !== key && !addedKeys.includes(key)) addedKeys.push(key);
    for (const addedKey of addedKeys) void refresh(addedKey);
  }

  function pumpReads() {
    while (runningReads < 2 && readQueue.length) readQueue.shift()!();
  }

  function refresh(key: string, invalidate = false): Promise<void> {
    if (!current()) return Promise.resolve();
    if (invalidate) {
      revisions.set(key, (revisions.get(key) ?? 0) + 1);
      if (reads.has(key)) invalidatedReads.add(key);
    }
    if (reads.has(key)) return reads.get(key)!;
    const record = useChatTurnDirectionsStore.getState().records[key];
    if (!record) return Promise.resolve();
    const requestGeneration = generation;
    let resolve!: () => void;
    const work = new Promise<void>((done) => { resolve = done; });
    reads.set(key, work);
    readQueue.push(() => {
      if (!current(requestGeneration)) { resolve(); return; }
      runningReads += 1;
      invalidatedReads.delete(key);
      const revision = revisions.get(key) ?? 0;
      void turnDirectionApi.list(record.conversationId, record.turnId)
        .then((response) => {
          if (!current(requestGeneration) || (revisions.get(key) ?? 0) !== revision) return;
          update(key, { response, phase: 'ready' });
        })
        .catch(() => {
          if (current(requestGeneration) && (revisions.get(key) ?? 0) === revision) {
            update(key, { phase: 'unavailable' });
          }
        })
        .finally(() => {
          resolve();
          if (!current(requestGeneration)) return;
          runningReads -= 1;
          if (reads.get(key) === work) reads.delete(key);
          if (invalidatedReads.delete(key)) void refresh(key);
          pumpReads();
        });
    });
    pumpReads();
    return work;
  }

  async function submit(originalKey?: string): Promise<boolean> {
    const state = useChatTurnDirectionsStore.getState();
    const key = originalKey ?? state.targetKey;
    const record = key ? state.records[key] : undefined;
    if (!current() || !key || !record || record.submitting) return false;
    const requestGeneration = generation;
    const chat = useChatStore.getState();
    const submittedProjectionEpoch = getChatProjectionEpoch();
    const submittedDraftRevision = chat.composerDraftRevisions[record.conversationId] ?? 0;
    const original = commands[key];
    if (chat.currentSessionKey !== record.conversationId
      || (originalKey && (!original || confirmedKeys.has(key)))) return false;
    const text = originalKey ? original.text : chat.composerDrafts[record.conversationId] ?? '';
    const boundary = record.response;
    const checkingOriginal = !!original && !confirmedKeys.has(key) && original.text === text;
    const errorKey = !state.hydrated ? 'chat.direction.restoring'
      : (chat.composerAttachments[record.conversationId]?.length ?? 0) > 0 ? 'chat.direction.textOnly'
      : !text.trim() ? 'chat.direction.inputRequired'
      : new TextEncoder().encode(text).length > MAX_TEXT_BYTES ? 'chat.direction.tooLong'
      : !checkingOriginal && (record.phase !== 'ready' || !boundary || !['running_tool', 'settled'].includes(boundary.boundaryState))
        ? 'chat.direction.boundaryClosed' : undefined;
    if (errorKey) { update(key, { errorKey }); return false; }
    let request = commands[key];
    if (!checkingOriginal && (!request || request.text !== text || request.attemptId !== boundary!.attemptId
      || request.toolBatchId !== boundary!.toolBatchId || request.boundaryIteration !== boundary!.boundaryIteration)) {
      request = create(SubmitTurnDirectionRequestSchema, {
        conversationId: record.conversationId, turnId: record.turnId, text,
        attemptId: boundary!.attemptId, toolBatchId: boundary!.toolBatchId,
        boundaryIteration: boundary!.boundaryIteration, clientIdempotencyKey: crypto.randomUUID(),
      });
      commands[key] = request;
      confirmedKeys.delete(key);
    }
    revisions.set(key, (revisions.get(key) ?? 0) + 1);
    update(key, { submitting: true, errorKey: undefined });
    try {
      await persist();
      if (!current(requestGeneration)) return false;
      const response = await turnDirectionApi.submit(request);
      if (!current(requestGeneration)) return false;
      const direction = response.direction;
      if (!direction || direction.conversationId !== record.conversationId
        || direction.turnId !== record.turnId || direction.text !== text
        || direction.toolBatchId !== request.toolBatchId || direction.attemptId !== request.attemptId) {
        throw new Error('invalid direction receipt');
      }
      const previous = useChatTurnDirectionsStore.getState().records[key].response
        ?? create(ListTurnDirectionsResponseSchema);
      const directions = [...previous.directions.filter((item) => item.directionId !== direction.directionId), direction]
        .sort((a, b) => a.seq - b.seq);
      confirmedKeys.add(key);
      update(key, { response: { ...previous, directions }, retryText: undefined });
      void persist().catch(() => {});
      const latest = useChatStore.getState();
      if (!originalKey && submittedProjectionEpoch === getChatProjectionEpoch()
        && useChatTurnDirectionsStore.getState().targetKey === key
        && latest.currentSessionKey === record.conversationId
        && (latest.composerDraftRevisions[record.conversationId] ?? 0) === submittedDraftRevision
        && latest.composerDrafts[record.conversationId] === text
        && !(latest.composerAttachments[record.conversationId]?.length)) {
        latest.setComposerDraft(record.conversationId, '');
      }
      return true;
    } catch {
      if (current(requestGeneration)) update(key, { errorKey: 'chat.direction.submitFailed', retryText: request.text });
      return false;
    } finally {
      if (current(requestGeneration)) {
        update(key, { submitting: false });
        await reads.get(key);
        if (current(requestGeneration)) await refresh(key);
      }
    }
  }

  async function withdraw(directionId: string, recordKey?: string): Promise<void> {
    const state = useChatTurnDirectionsStore.getState();
    const key = recordKey ?? state.targetKey;
    const record = key ? state.records[key] : undefined;
    if (!current() || !key || !record || record.withdrawingId
      || record.conversationId !== useChatStore.getState().currentSessionKey
      || !record.response?.directions.some((item) => item.directionId === directionId && item.status === 'pending')) return;
    const requestGeneration = generation;
    revisions.set(key, (revisions.get(key) ?? 0) + 1);
    update(key, { withdrawingId: directionId, errorKey: undefined });
    try {
      const response = await turnDirectionApi.cancel(record.conversationId, record.turnId, directionId);
      if (!current(requestGeneration)) return;
      const direction = response.direction;
      if (!direction || direction.directionId !== directionId || direction.turnId !== record.turnId
        || direction.conversationId !== record.conversationId || direction.status !== 'cancelled') throw new Error('invalid withdrawal');
      const previous = useChatTurnDirectionsStore.getState().records[key].response!;
      update(key, { response: { ...previous,
        directions: previous.directions.map((item) => item.directionId === directionId ? direction : item) } });
    } catch {
      if (current(requestGeneration)) update(key, { errorKey: 'chat.direction.withdrawFailed' });
    } finally {
      if (current(requestGeneration)) {
        update(key, { withdrawingId: undefined });
        await reads.get(key);
        if (current(requestGeneration)) await refresh(key);
      }
    }
  }

  function teardown() {
    generation += 1;
    unsubscribe?.();
    unsubscribe = null;
    scope = null;
    hydration = null;
    commands = {};
    confirmedKeys.clear();
    reads.clear();
    revisions.clear();
    invalidatedReads.clear();
    // Resolve queued callers as retired without dispatching their reads.
    for (const queued of readQueue.splice(0)) queued();
    runningReads = 0;
    useChatTurnDirectionsStore.setState({ scope: null, targetKey: null, hydrated: false, records: {} });
  }

  return {
    bootstrap() {
      const next = currentScope();
      if (!next || sameScope(scope, next)) return;
      teardown();
      scope = next;
      useChatTurnDirectionsStore.setState({ scope });
      unsubscribe = useChatStore.subscribe(selectTarget);
      selectTarget();
      void hydrate();
    },
    teardown,
    submit,
    withdraw,
    reconcile() {
      selectTarget();
      void hydrate();
      const state = useChatTurnDirectionsStore.getState();
      const conversationId = useChatStore.getState().currentSessionKey;
      for (const [key, record] of Object.entries(state.records)) {
        if (record.conversationId === conversationId && (key === state.targetKey || record.retryText
          || record.response?.directions.some((item) => item.status === 'pending'))) void refresh(key);
      }
    },
    consume(payload: AgentTurnStreamEventPayload) {
      if (!current() || !scope || payload.ptid !== scope.actorId) return;
      const source = (payload as { sourceDelivery?: { stationPeerId: string; sessionEpoch: number } }).sourceDelivery;
      if (!source || source.stationPeerId !== scope.stationPeerId || source.sessionEpoch !== scope.epoch) return;
      const key = turnDirectionKey(payload.conversationId, String(payload.data.turnId || payload.data.turn_id || ''));
      if (['tool_call', 'tool_result', 'snapshot', 'done', 'error', 'cancelled',
        'turn_direction_accepted', 'turn_direction_applied', 'turn_direction_cancelled'].includes(payload.event)) {
        if (useChatTurnDirectionsStore.getState().records[key]) void refresh(key, true);
      }
    },
  };
}
