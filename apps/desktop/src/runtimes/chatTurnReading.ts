import { replaceEqualDeep } from '@tanstack/query-core';
import {
  streamAgentTurnReplay, type AgentTurnSourceDelivery, type StreamEvent,
} from '../services/desktop_api';
import { useSessionStore } from '../store/session';
import { useChatStore } from '../store/chat';
import {
  useChatTurnReadingStore, turnReadingKey, type TurnReadingScope,
} from '../store/chatTurnReading';
import {
  consumeTurnReading, emptyTurnReading, reconcileTurnReading, type TurnReadingRecord,
} from '../store/streaming/orderedTurnReading';
import type { AgentTurnStreamEventPayload } from '../kernel/events/types';

const MAX_HISTORY_REPLAYS = 2;
const MAX_RECORDS = 80;
const LIVE_TEXT_PUBLICATION_INTERVAL_MS = 16;

/** Headless part of chatRuntime. No component owns a replay connection. */
export function createChatTurnReadingOwner() {
  let scope: TurnReadingScope | null = null;
  let generation = 0;
  let unsubscribe: (() => void) | null = null;
  const pending = new Map<string, { conversationId: string; turnId: string }>();
  const inflight = new Map<string, AbortController>();
  const failures = new Set<string>();
  const buffered = new Map<string, TurnReadingRecord>();
  let publicationTimer: ReturnType<typeof setTimeout> | null = null;

  function currentScope(): TurnReadingScope | null {
    const session = useSessionStore.getState();
    const actorId = session.currentUser?.actorPtid;
    return actorId && session.stationPeerId
      ? { actorId, stationPeerId: session.stationPeerId, epoch: session.sessionEpoch }
      : null;
  }

  function sameScope(left: TurnReadingScope | null, right: TurnReadingScope | null): boolean {
    return !!left && !!right && left.actorId === right.actorId
      && left.stationPeerId === right.stationPeerId && left.epoch === right.epoch;
  }

  function currentRecord(key: string): TurnReadingRecord {
    return buffered.get(key) ?? useChatTurnReadingStore.getState().records[key] ?? emptyTurnReading();
  }

  function publish() {
    if (publicationTimer !== null) clearTimeout(publicationTimer);
    publicationTimer = null;
    if (!sameScope(scope, currentScope())) {
      buffered.clear();
      return;
    }
    if (!buffered.size) return;
    const records = { ...useChatTurnReadingStore.getState().records, ...Object.fromEntries(buffered) };
    const newest = [...buffered.keys()];
    buffered.clear();
    // Completed history is expendable; active records and in-flight work survive.
    for (const oldest of Object.keys(records)) {
      if (Object.keys(records).length <= MAX_RECORDS) break;
      if (!newest.includes(oldest) && records[oldest].terminal && !inflight.has(oldest)) delete records[oldest];
    }
    useChatTurnReadingStore.setState({ records });
  }

  function update(key: string, record: TurnReadingRecord, deferPublication = false) {
    if (!sameScope(scope, currentScope())) return;
    if (currentRecord(key) === record) {
      if (!deferPublication) publish();
      return;
    }
    buffered.set(key, record);
    // Retain every original event. Text and events that leave reading rows and
    // lifecycle unchanged share one publication per paint budget.
    if (!deferPublication) {
      publish();
    } else if (publicationTimer === null) {
      publicationTimer = setTimeout(publish, LIVE_TEXT_PUBLICATION_INTERVAL_MS);
    }
  }

  function pump() {
    if (!scope) return;
    while (pending.size && inflight.size < MAX_HISTORY_REPLAYS) {
      const [key, locator] = pending.entries().next().value!;
      pending.delete(key);
      const requestGeneration = generation;
      const requestScope = scope;
      const deliveries: AgentTurnSourceDelivery[] = [];
      let controller: AbortController | null = null;
      let settled = false;
      let snapshotFailed: boolean | null = null;
      const timer = setTimeout(() => finish(true), 30_000);
      function finish(failed: boolean) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        controller?.abort();
        inflight.delete(key);
        if (failed && requestGeneration === generation) {
          failures.add(key);
          const record = currentRecord(key);
          update(key, { ...record, phase: 'unavailable' });
        }
        pump();
      }
      const onEvent = (event: StreamEvent) => {
        if (settled || requestGeneration !== generation || !sameScope(requestScope, currentScope())) return;
        if (event.event === 'catchup_done') {
          finish(snapshotFailed ?? true);
          return;
        }
        const delivery = event.sourceDelivery;
        if (
          !delivery || delivery.ptid !== requestScope.actorId
          || delivery.conversationId !== locator.conversationId || delivery.turnId !== locator.turnId
        ) return;
        if (event.event === 'snapshot') {
          const current = currentRecord(key);
          const record = reconcileTurnReading(current, deliveries, delivery);
          update(key, replaceEqualDeep(current, record));
          snapshotFailed = record.phase === 'unavailable';
        } else if (event.event === 'error' && !delivery.sequence) {
          finish(true);
        } else if (delivery.sequence > 0 && event.event !== 'catchup_done') {
          deliveries.push(delivery);
        }
      };
      controller = streamAgentTurnReplay(
        { conversation_id: locator.conversationId, turn_id: locator.turnId, after_seq: 0, replay_only: true },
        onEvent, () => finish(true), requestScope.actorId,
      );
      if (settled) controller.abort();
      else {
        inflight.set(key, controller);
        controller.signal.addEventListener('abort', () => finish(false), { once: true });
      }
    }
  }

  function request(conversationId: string, turnId: string, retry = false) {
    const key = turnReadingKey(conversationId, turnId);
    if (inflight.has(key) || pending.has(key) || (!retry && failures.has(key))) return;
    if (retry) failures.delete(key);
    if (!buffered.has(key) && !useChatTurnReadingStore.getState().records[key]) update(key, emptyTurnReading());
    pending.set(key, { conversationId, turnId });
    pump();
  }

  function visibleHistory(retry = false) {
    if (!sameScope(scope, currentScope())) return;
    const state = useChatStore.getState();
    if (!state.currentSessionKey || !Array.isArray(state.messages)) return;
    for (const message of state.messages) {
      if (message.role !== 'assistant' || !message.turnId || message.queued) continue;
      const record = useChatTurnReadingStore.getState().records[
        turnReadingKey(state.currentSessionKey, message.turnId)
      ];
      // A ready fence proves the events observed then, not that a running Turn
      // has ended. FIFO promotion can move the Topic's live stream to another
      // Turn, so visible settlement and runtime reconciliation must recheck it.
      if (!record || record.phase === 'loading'
        || (message.loading === false && !record.terminal)
        || (retry && (record.phase === 'unavailable' || !record.terminal))) {
        request(state.currentSessionKey, message.turnId, retry);
      }
    }
  }

  return {
    bootstrap() {
      const next = currentScope();
      if (sameScope(scope, next)) return;
      this.teardown();
      scope = next;
      useChatTurnReadingStore.setState({ scope, records: {} });
      if (!scope) return;
      unsubscribe = useChatStore.subscribe((state, before) => {
        if (state.messages !== before.messages || state.currentSessionKey !== before.currentSessionKey) {
          visibleHistory();
        }
      });
      visibleHistory();
    },
    consume(payload: AgentTurnStreamEventPayload & { sourceDelivery?: AgentTurnSourceDelivery }) {
      if (!sameScope(scope, currentScope()) || !scope) return;
      const delivery = payload.sourceDelivery;
      if (!delivery || delivery.ptid !== scope.actorId || payload.ptid !== scope.actorId) return;
      if (!delivery.conversationId || !delivery.turnId) return;
      if (delivery.sessionEpoch !== scope.epoch || delivery.stationPeerId !== scope.stationPeerId) return;
      const key = turnReadingKey(delivery.conversationId, delivery.turnId);
      const current = currentRecord(key);
      if (payload.event === 'snapshot') {
        request(delivery.conversationId, delivery.turnId);
        return;
      }
      const record = consumeTurnReading(current, delivery);
      const deferPublication = !record.terminal && (
        delivery.rawPayload.eventType === 'text'
        || (record.rows === current.rows && record.phase === current.phase
          && record.attemptId === current.attemptId)
      );
      update(key, record, deferPublication);
      if (record !== current && (record.phase !== 'ready' || record.terminal)) {
        request(delivery.conversationId, delivery.turnId, true);
      }
    },
    refreshTurn(conversationId: string, turnId: string) {
      if (!sameScope(scope, currentScope())) return;
      const key = turnReadingKey(conversationId, turnId);
      pending.delete(key);
      inflight.get(key)?.abort();
      // Keep verified rows until the Station replay proves the new attempt.
      // Superseded callbacks are settled before opening the replacement read.
      request(conversationId, turnId, true);
    },
    reconcile() { visibleHistory(true); },
    teardown() {
      generation += 1;
      scope = null;
      if (publicationTimer !== null) clearTimeout(publicationTimer);
      publicationTimer = null;
      buffered.clear();
      pending.clear();
      unsubscribe?.();
      unsubscribe = null;
      for (const controller of inflight.values()) controller.abort();
      inflight.clear();
      failures.clear();
      useChatTurnReadingStore.setState({ scope: null, records: {} });
    },
  };
}
