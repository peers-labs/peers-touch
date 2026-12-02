import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StreamEvent } from '../services/desktop_api';
import type { AgentTurnStreamEventPayload } from '../kernel/events/types';
import { turnReadingKey, useChatTurnReadingStore } from '../store/chatTurnReading';
import { createChatTurnReadingOwner } from './chatTurnReading';

const mocks = vi.hoisted(() => ({
  session: { currentUser: { actorPtid: 'actor' }, stationPeerId: 'station', sessionEpoch: 1 },
  chat: { currentSessionKey: 'topic', messages: [] as Array<{ role: string; turnId: string; loading?: boolean }> },
  listeners: new Set<(state: unknown, before: unknown) => void>(),
  requests: [] as Array<{
    input: { conversation_id: string; turn_id: string; after_seq: number; replay_only: boolean };
    onEvent: (event: StreamEvent) => void;
    onError: () => void;
    controller: AbortController;
  }>,
}));

vi.mock('../store/session', () => ({ useSessionStore: { getState: () => mocks.session } }));
vi.mock('../store/chat', () => ({
  useChatStore: {
    getState: () => mocks.chat,
    subscribe: (listener: (state: unknown, before: unknown) => void) => {
      mocks.listeners.add(listener);
      return () => mocks.listeners.delete(listener);
    },
  },
}));
vi.mock('../services/desktop_api', () => ({
  streamAgentTurnReplay: (input: typeof mocks.requests[number]['input'], onEvent: typeof mocks.requests[number]['onEvent'], onError: () => void) => {
    const controller = new AbortController();
    mocks.requests.push({ input, onEvent, onError, controller });
    return controller;
  },
}));

function delivery(sequence: number, event = 'text', turnId = 'turn', data: Record<string, unknown> = {}) {
  return {
    transport: 'station-sse' as const, ptid: 'actor', stationPeerId: 'station', sessionEpoch: 1,
    conversationId: 'topic', turnId, sequence,
    rawPayload: { eventType: event, data: { attemptId: 'a1', text: 'visible', ...data } },
  };
}

function live(sequence: number, event = 'text', data: Record<string, unknown> = {}): AgentTurnStreamEventPayload & { sourceDelivery: ReturnType<typeof delivery> } {
  const sourceDelivery = delivery(sequence, event, 'turn', data);
  return {
    streamId: 'stream', streamGeneration: 1, ptid: 'actor',
    conversationId: 'topic', agentId: 'agent', event, data: sourceDelivery.rawPayload.data,
    timestampMs: 0, sourceDelivery,
  };
}

function replay(request: typeof mocks.requests[number], first = 5, text = 'visible', attemptId = 'a1') {
  const sourceDelivery = delivery(first, 'text', request.input.turn_id, { text, attemptId });
  request.onEvent({ event: 'text', data: sourceDelivery.rawPayload.data, ptid: 'actor', sourceDelivery });
  const snapshot = delivery(first, 'snapshot', request.input.turn_id, {
    firstSequence: first, eventCount: 1, text: 'wrong flattened text', status: 'completed', attemptId,
  });
  request.onEvent({ event: 'snapshot', data: snapshot.rawPayload.data, ptid: 'actor', sourceDelivery: snapshot });
  request.onEvent({ event: 'catchup_done', data: { seq: first } });
}

describe('chatRuntime reading owner', () => {
  let owner: ReturnType<typeof createChatTurnReadingOwner>;
  beforeEach(() => {
    vi.useFakeTimers();
    mocks.requests.length = 0;
    mocks.listeners.clear();
    mocks.session = { currentUser: { actorPtid: 'actor' }, stationPeerId: 'station', sessionEpoch: 1 };
    mocks.chat = { currentSessionKey: 'topic', messages: [] };
    owner = createChatTurnReadingOwner();
  });
  afterEach(() => { owner.teardown(); vi.useRealTimers(); });

  it('coalesces visible history, bounds concurrency and never reads snapshot body', () => {
    mocks.chat.messages = ['one', 'two', 'three'].map((turnId) => ({ role: 'assistant', turnId }));
    owner.bootstrap();
    owner.reconcile();
    expect(mocks.requests).toHaveLength(2);
    expect(mocks.requests.every((request) => request.input.after_seq === 0)).toBe(true);
    expect(mocks.requests.every((request) => request.input.replay_only)).toBe(true);
    replay(mocks.requests[0]);
    expect(mocks.requests[0].controller.signal.aborted).toBe(true);
    expect(mocks.requests).toHaveLength(3);
    replay(mocks.requests[1]);
    replay(mocks.requests[2]);
    owner.reconcile();
    expect(mocks.requests).toHaveLength(3);
    const record = useChatTurnReadingStore.getState().records[turnReadingKey('topic', 'one')];
    expect(record.rows[0]).toMatchObject({ kind: 'text', text: 'visible' });
    expect(record.phase).toBe('ready');
  });

  it('accepts live source facts and preserves object identity on repeated delivery', () => {
    owner.bootstrap();
    const payload = live(5, 'progress', { stage: 'turn_started' });
    owner.consume(payload);
    const record = useChatTurnReadingStore.getState().records[turnReadingKey('topic', 'turn')];
    owner.consume(payload);
    expect(useChatTurnReadingStore.getState().records[turnReadingKey('topic', 'turn')]).toBe(record);
    expect(mocks.requests).toHaveLength(1);
  });

  function readyRunningTurn() {
    owner.bootstrap();
    owner.consume(live(5, 'progress', { stage: 'turn_started' }));
    const request = mocks.requests[0];
    const first = delivery(5, 'progress', 'turn', { stage: 'turn_started' });
    request.onEvent({ event: 'progress', data: first.rawPayload.data, sourceDelivery: first });
    const fence = delivery(5, 'snapshot', 'turn', {
      firstSequence: 5, eventCount: 1, status: 'running',
    });
    request.onEvent({ event: 'snapshot', data: fence.rawPayload.data, sourceDelivery: fence });
    request.onEvent({ event: 'catchup_done', data: { seq: 5 } });
  }

  it('publishes a burst once while retaining every original character and sequence', () => {
    readyRunningTurn();
    const changed = vi.fn();
    const unsubscribe = useChatTurnReadingStore.subscribe(changed);
    const key = turnReadingKey('topic', 'turn');
    const text = '原件字符顺序'.repeat(100);
    for (let index = 0; index < text.length; index += 1) {
      owner.consume(live(index + 6, 'text', { text: text[index] }));
    }
    owner.consume(live(text.length + 5, 'text', { text: text[text.length - 1] }));
    expect(changed).not.toHaveBeenCalled();
    vi.advanceTimersByTime(16);
    expect(changed).toHaveBeenCalledTimes(1);
    const record = useChatTurnReadingStore.getState().records[key];
    expect(record.rows).toEqual([{ kind: 'text', text, sequence: 6, lastSequence: text.length + 5 }]);
    expect(record.events.size).toBe(text.length + 1);
    expect(record.phase).toBe('ready');
    vi.advanceTimersByTime(16);
    expect(changed).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it('flushes buffered text at the original tool boundary and terminal fence', () => {
    readyRunningTurn();
    owner.consume(live(6, 'text', { text: 'before' }));
    owner.consume(live(7, 'tool_call', { toolCallId: 'call', toolName: 'read' }));
    const key = turnReadingKey('topic', 'turn');
    expect(useChatTurnReadingStore.getState().records[key].rows).toMatchObject([
      { kind: 'text', text: 'before' }, { kind: 'tool_call', callId: 'call' },
    ]);
    owner.consume(live(8, 'text', { text: 'after' }));
    owner.consume(live(9, 'done'));
    expect(useChatTurnReadingStore.getState().records[key]).toMatchObject({
      terminal: true, latestSequence: 9,
      rows: [{ kind: 'text', text: 'before' }, { kind: 'tool_call', callId: 'call' }, { kind: 'text', text: 'after' }],
    });
    expect(vi.getTimerCount()).toBe(1); // Original bounded terminal replay only.
  });

  it('coalesces a replayed reasoning burst while retaining every original event', () => {
    readyRunningTurn();
    const changed = vi.fn();
    const unsubscribe = useChatTurnReadingStore.subscribe(changed);
    const key = turnReadingKey('topic', 'turn');
    for (let index = 0; index < 80; index += 1) {
      owner.consume(live(index + 6, 'thinking', { text: `reasoning ${index}` }));
    }
    expect(changed).not.toHaveBeenCalled();
    vi.advanceTimersByTime(16);
    expect(changed).toHaveBeenCalledTimes(1);
    expect(useChatTurnReadingStore.getState().records[key]).toMatchObject({
      latestSequence: 85, phase: 'ready', terminal: false, rows: [],
    });
    expect(useChatTurnReadingStore.getState().records[key].events.size).toBe(81);
    owner.consume(live(86, 'text', { text: '可以继续原话题' }));
    owner.consume(live(87, 'done'));
    expect(useChatTurnReadingStore.getState().records[key]).toMatchObject({
      terminal: true, latestSequence: 87,
      rows: [{ kind: 'text', text: '可以继续原话题', sequence: 86, lastSequence: 86 }],
    });
    unsubscribe();
  });

  it('discards queued publication when the account epoch changes', () => {
    readyRunningTurn();
    owner.consume(live(6, 'text', { text: 'former account' }));
    mocks.session.sessionEpoch = 2;
    owner.bootstrap();
    vi.advanceTimersByTime(16);
    expect(useChatTurnReadingStore.getState().records).toEqual({});
    expect(vi.getTimerCount()).toBe(0);
  });

  it('retains the first buffered event when its replay is requested before publication', () => {
    owner.bootstrap();
    owner.consume(live(5, 'text', { text: 'first original bytes' }));
    expect(mocks.requests).toHaveLength(1);
    vi.advanceTimersByTime(16);
    expect(useChatTurnReadingStore.getState().records[turnReadingKey('topic', 'turn')].rows)
      .toMatchObject([{ kind: 'text', text: 'first original bytes' }]);
  });

  it('flushes an unchanged replay fence without losing buffered events beyond it', () => {
    readyRunningTurn();
    owner.consume(live(6, 'text', { text: 'after the fence' }));
    owner.refreshTurn('topic', 'turn');
    const request = mocks.requests[1];
    const first = delivery(5, 'progress', 'turn', { stage: 'turn_started' });
    request.onEvent({ event: 'progress', data: first.rawPayload.data, sourceDelivery: first });
    const fence = delivery(5, 'snapshot', 'turn', {
      firstSequence: 5, eventCount: 1, status: 'running',
    });
    request.onEvent({ event: 'snapshot', data: fence.rawPayload.data, sourceDelivery: fence });
    expect(useChatTurnReadingStore.getState().records[turnReadingKey('topic', 'turn')])
      .toMatchObject({ latestSequence: 6, rows: [{ kind: 'text', text: 'after the fence' }] });
  });

  it('drops a former Session epoch and aborts old requests before actor rebootstrap', () => {
    mocks.chat.messages = [{ role: 'assistant', turnId: 'turn' }];
    owner.bootstrap();
    const former = mocks.requests[0];
    mocks.session.sessionEpoch = 2;
    replay(former, 5, 'old account text');
    owner.bootstrap();
    owner.consume(live(7));
    const record = useChatTurnReadingStore.getState().records[turnReadingKey('topic', 'turn')];
    expect(former.controller.signal.aborted).toBe(true);
    expect(record.rows).toEqual([]);
    expect(useChatTurnReadingStore.getState().scope?.epoch).toBe(2);
    owner.teardown();
    expect(vi.getTimerCount()).toBe(0);
    expect(mocks.listeners.size).toBe(0);
    expect(useChatTurnReadingStore.getState().records).toEqual({});
  });

  it('retries an incomplete record through runtime reconciliation', () => {
    mocks.chat.messages = [{ role: 'assistant', turnId: 'turn' }];
    owner.bootstrap();
    mocks.requests[0].onError();
    expect(useChatTurnReadingStore.getState().records[turnReadingKey('topic', 'turn')].phase).toBe('unavailable');
    owner.reconcile();
    expect(mocks.requests).toHaveLength(2);
    replay(mocks.requests[1]);
    expect(useChatTurnReadingStore.getState().records[turnReadingKey('topic', 'turn')].phase).toBe('ready');
  });

  it('rechecks a nonterminal fence after a sibling takes the live stream, retaining A before B', () => {
    mocks.chat.messages = [{ role: 'assistant', turnId: 'root' }];
    owner.bootstrap();
    const a = delivery(5, 'tool_call', 'root', { toolCallId: 'A', toolName: 'write' });
    const initial = mocks.requests[0];
    initial.onEvent({ event: 'tool_call', data: a.rawPayload.data, sourceDelivery: a });
    const waiting = delivery(5, 'snapshot', 'root', {
      firstSequence: 5, eventCount: 1, status: 'waiting_local_tool',
    });
    initial.onEvent({ event: 'snapshot', data: waiting.rawPayload.data, sourceDelivery: waiting });
    expect(initial.controller.signal.aborted).toBe(false);
    initial.onEvent({ event: 'catchup_done', data: { seq: 5 } });
    const key = turnReadingKey('topic', 'root');
    expect(useChatTurnReadingStore.getState().records[key]).toMatchObject({
      phase: 'ready', terminal: false, verifiedThrough: 5,
    });

    mocks.chat.messages = [...mocks.chat.messages, { role: 'assistant', turnId: 'sibling' }];
    owner.reconcile();
    owner.reconcile();
    const followup = mocks.requests.find((request, index) => index > 0 && request.input.turn_id === 'root');
    expect(followup).toBeDefined();
    expect(mocks.requests).toHaveLength(3);
    const events = [
      a,
      delivery(6, 'tool_result', 'root', { toolCallId: 'A', toolName: 'write' }),
      delivery(7, 'tool_call', 'root', { toolCallId: 'B', toolName: 'write' }),
      delivery(8, 'done', 'root'),
    ];
    for (const event of events) {
      followup!.onEvent({ event: event.rawPayload.eventType, data: event.rawPayload.data, sourceDelivery: event });
    }
    const completed = delivery(8, 'snapshot', 'root', {
      firstSequence: 5, eventCount: 4, status: 'completed',
    });
    followup!.onEvent({ event: 'snapshot', data: completed.rawPayload.data, sourceDelivery: completed });
    followup!.onEvent({ event: 'catchup_done', data: { seq: 8 } });
    expect(useChatTurnReadingStore.getState().records[key]).toMatchObject({
      phase: 'ready', terminal: true, verifiedThrough: 8,
      rows: [{ kind: 'tool_call', callId: 'A' }, { kind: 'tool_result', callId: 'A' }, { kind: 'tool_call', callId: 'B' }],
    });
    replay(mocks.requests.find((request) => request.input.turn_id === 'sibling')!);
    owner.reconcile();
    expect(mocks.requests).toHaveLength(3);
  });

  it('reads original events immediately when a folded message settles beyond its fence', () => {
    mocks.chat.messages = [{ role: 'assistant', turnId: 'turn', loading: true }];
    owner.bootstrap();
    const event = delivery(5);
    const request = mocks.requests[0];
    request.onEvent({ event: 'text', data: event.rawPayload.data, sourceDelivery: event });
    const waiting = delivery(5, 'snapshot', 'turn', {
      firstSequence: 5, eventCount: 1, status: 'running',
    });
    request.onEvent({ event: 'snapshot', data: waiting.rawPayload.data, sourceDelivery: waiting });
    request.onEvent({ event: 'catchup_done', data: { seq: 5 } });
    const before = { ...mocks.chat };
    mocks.chat.messages = [{ role: 'assistant', turnId: 'turn', loading: false }];
    for (const listener of mocks.listeners) listener(mocks.chat, before);
    expect(mocks.requests).toHaveLength(2);
    expect(useChatTurnReadingStore.getState().records[turnReadingKey('topic', 'turn')].rows)
      .toEqual([{ kind: 'text', text: 'visible', sequence: 5, lastSequence: 5 }]);
    expect(mocks.requests[1].input).toEqual({ conversation_id: 'topic', turn_id: 'turn', after_seq: 0, replay_only: true });
  });

  it('refreshes a ready terminal attempt after retry and fences superseded in-flight history', () => {
    mocks.chat.messages = [{ role: 'assistant', turnId: 'turn' }];
    owner.bootstrap();
    replay(mocks.requests[0], 5, 'previous attempt');
    owner.reconcile();
    expect(mocks.requests).toHaveLength(1);
    owner.refreshTurn('topic', 'turn');
    const superseded = mocks.requests[1];
    owner.refreshTurn('topic', 'turn');
    expect(superseded.controller.signal.aborted).toBe(true);
    const currentRequest = mocks.requests[2];
    replay(currentRequest, 10, 'repaired answer', 'a2');
    const record = useChatTurnReadingStore.getState().records[turnReadingKey('topic', 'turn')];
    expect(record).toMatchObject({
      attemptId: 'a2', phase: 'ready', terminal: true,
      rows: [{ kind: 'text', text: 'repaired answer', sequence: 10, lastSequence: 10 }],
    });
    replay(superseded, 5, 'late failed attempt');
    expect(useChatTurnReadingStore.getState().records[turnReadingKey('topic', 'turn')]).toBe(record);
    expect(JSON.stringify(record.rows)).not.toContain('wrong flattened text');
  });
});
