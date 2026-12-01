import { beforeEach, describe, expect, it } from 'vitest';
import {
  reduceAgentTurnRecovery,
  type ActiveAgentTurnRecovery,
  useAgentTurnRecoveryStore,
} from './agentTurnRecovery';
import { parsePersistedAgentTurnRecoveries } from '../runtimes/chatRuntime';

function activeTurn(overrides: Partial<ActiveAgentTurnRecovery> = {}): ActiveAgentTurnRecovery {
  return {
    actorId: 'ptid:person:alice',
    conversationId: 'conversation-1',
    agentId: 'agent-1',
    turnId: 'turn-1',
    streamId: 'stream-1',
    streamGeneration: 10,
    cursor: 4,
    phase: 'CONNECTED',
    startedAt: 100,
    updatedAt: 200,
    recoveryEpoch: 0,
    ...overrides,
  };
}

function queuedCancellationSnapshot(
  current: ActiveAgentTurnRecovery,
  data: Record<string, unknown> = {},
) {
  return {
    streamId: current.streamId,
    ptid: current.actorId,
    streamGeneration: current.streamGeneration,
    conversationId: current.conversationId,
    agentId: current.agentId,
    event: 'snapshot',
    data: {
      turnId: current.turnId,
      conversationId: current.conversationId,
      status: 'cancelled',
      seq: 0,
      firstSequence: 0,
      eventCount: 0,
      attemptId: '',
      ...data,
    },
    timestampMs: 300,
  };
}

describe('Agent turn recovery projection', () => {
  beforeEach(() => {
    useAgentTurnRecoveryStore.getState().reset();
  });

  it('settles an authoritative eventless queued cancellation and fences delayed hydration', () => {
    const current = activeTurn({ cursor: 0 });
    const store = useAgentTurnRecoveryStore.getState();
    store.beginActor(current.actorId);
    store.mergePersisted(current.actorId, { [current.conversationId]: current });
    const result = store.consume(current.actorId, queuedCancellationSnapshot(current));

    expect(result).toEqual({ accepted: true, terminal: true });
    expect(useAgentTurnRecoveryStore.getState().active[current.conversationId]).toBeUndefined();
    expect(useAgentTurnRecoveryStore.getState().watermarks[current.conversationId]).toMatchObject({
      turnId: current.turnId,
      cursor: 0,
      terminal: true,
    });
    store.mergePersisted(current.actorId, {
      [current.conversationId]: { ...current, updatedAt: 400 },
    });
    expect(useAgentTurnRecoveryStore.getState().active[current.conversationId]).toBeUndefined();
  });

  it.each([
    { name: 'completed', data: { status: 'completed' } },
    { name: 'failed', data: { status: 'failed' } },
    { name: 'missing event count', data: { eventCount: undefined } },
    { name: 'missing first sequence', data: { firstSequence: undefined } },
    { name: 'missing attempt identity', data: { attemptId: undefined } },
    { name: 'execution events', data: { eventCount: 1 } },
    { name: 'execution cursor', data: { firstSequence: 1 } },
    { name: 'bound attempt', data: { attemptId: 'attempt-1' } },
    { name: 'null sequence', data: { seq: null } },
    { name: 'negative sequence', data: { seq: -1 } },
    { name: 'different turn', data: { turnId: 'other-turn' } },
    { name: 'different conversation', data: { conversationId: 'other-conversation' } },
  ])('rejects an invalid eventless terminal snapshot: $name', ({ data }) => {
    const current = activeTurn({ cursor: 0 });
    expect(reduceAgentTurnRecovery(
      current.actorId,
      current,
      queuedCancellationSnapshot(current, data),
    )).toMatchObject({ accepted: false, terminal: false });
  });

  it('rejects eventless cancellation after execution even from a newer stream', () => {
    const current = activeTurn({ cursor: 4 });
    const event = queuedCancellationSnapshot(current);
    event.streamGeneration++;
    expect(reduceAgentTurnRecovery(current.actorId, current, event).accepted).toBe(false);
  });

  it('deduplicates replay by turn_id and sequence', () => {
    const current = activeTurn();
    const reduction = reduceAgentTurnRecovery(
      current.actorId,
      current,
      {
        streamId: current.streamId,
        ptid: current.actorId,
        streamGeneration: current.streamGeneration,
        conversationId: current.conversationId,
        agentId: current.agentId,
        event: 'text',
        data: { turnId: current.turnId, seq: 4, content: 'duplicate' },
        timestampMs: 300,
      },
    );

    expect(reduction).toEqual({
      accepted: false,
      terminal: false,
      record: current,
    });

    const cancelledQueuedTurn = reduceAgentTurnRecovery(
      current.actorId,
      current,
      {
        streamId: 'stream-queued',
        ptid: current.actorId,
        streamGeneration: current.streamGeneration + 1,
        conversationId: current.conversationId,
        agentId: current.agentId,
        event: 'cancelled',
        data: { turnId: 'turn-queued', seq: 60 },
        timestampMs: 601,
      },
    );
    expect(cancelledQueuedTurn).toEqual({
      accepted: false,
      terminal: false,
      record: current,
    });
  });

  it('keeps transport loss non-terminal and advances the explicit recovery FSM', () => {
    const current = activeTurn();
    const lost = reduceAgentTurnRecovery(
      current.actorId,
      current,
      {
        streamId: current.streamId,
        ptid: current.actorId,
        streamGeneration: current.streamGeneration,
        conversationId: current.conversationId,
        agentId: current.agentId,
        event: 'connection_lost',
        data: { turnId: current.turnId, seq: 4 },
        timestampMs: 300,
      },
    );
    const reconnecting = reduceAgentTurnRecovery(
      current.actorId,
      lost.record,
      {
        streamId: current.streamId,
        ptid: current.actorId,
        streamGeneration: current.streamGeneration,
        conversationId: current.conversationId,
        agentId: current.agentId,
        event: 'reconnecting',
        data: { turnId: current.turnId, seq: 4 },
        timestampMs: 301,
      },
    );

    expect(lost.terminal).toBe(false);
    expect(lost.record?.phase).toBe('CONNECTION_LOST');
    expect(reconnecting.record?.phase).toBe('RECONNECTING');
  });

  it('rejects a stale same-cursor recovery control without regressing the phase', () => {
    const current = activeTurn({
      cursor: 31,
      phase: 'RECONNECTING',
    });
    const reduction = reduceAgentTurnRecovery(
      current.actorId,
      current,
      {
        streamId: current.streamId,
        ptid: current.actorId,
        streamGeneration: current.streamGeneration,
        conversationId: current.conversationId,
        agentId: current.agentId,
        event: 'connection_lost',
        data: { turnId: current.turnId, seq: 31 },
        timestampMs: 301,
      },
    );

    expect(reduction).toEqual({
      accepted: false,
      terminal: false,
      record: current,
    });
  });

  it('rejects an older recovery result for a newer active turn', () => {
    const current = activeTurn({
      turnId: 'turn-new',
      streamId: 'stream-new',
      streamGeneration: 11,
      updatedAt: 500,
    });
    const reduction = reduceAgentTurnRecovery(
      current.actorId,
      current,
      {
        streamId: 'stream-old',
        ptid: current.actorId,
        streamGeneration: 10,
        conversationId: current.conversationId,
        agentId: current.agentId,
        event: 'snapshot',
        data: {
          turnId: 'turn-old',
          seq: 9,
          status: 'completed',
          text: 'stale',
        },
        timestampMs: 600,
      },
    );

    expect(reduction.accepted).toBe(false);
    expect(reduction.record).toBe(current);
  });

  it('does not let another queued turn clear the active turn recovery', () => {
    const current = activeTurn();
    const reduction = reduceAgentTurnRecovery(
      current.actorId,
      current,
      {
        streamId: 'stream-queued',
        ptid: current.actorId,
        streamGeneration: current.streamGeneration + 1,
        conversationId: current.conversationId,
        agentId: current.agentId,
        event: 'queued',
        data: { turnId: 'turn-queued', seq: 59 },
        timestampMs: 600,
      },
    );

    expect(reduction).toEqual({
      accepted: false,
      terminal: false,
      record: current,
    });
  });

  it('removes a turn only when Station reports a terminal fact', () => {
    const current = activeTurn();
    const running = reduceAgentTurnRecovery(
      current.actorId,
      current,
      {
        streamId: current.streamId,
        ptid: current.actorId,
        streamGeneration: current.streamGeneration,
        conversationId: current.conversationId,
        agentId: current.agentId,
        event: 'snapshot',
        data: { turnId: current.turnId, seq: 5, status: 'running' },
        timestampMs: 300,
      },
    );
    const completed = reduceAgentTurnRecovery(
      current.actorId,
      running.record,
      {
        streamId: current.streamId,
        ptid: current.actorId,
        streamGeneration: current.streamGeneration,
        conversationId: current.conversationId,
        agentId: current.agentId,
        event: 'snapshot',
        data: { turnId: current.turnId, seq: 6, status: 'completed' },
        timestampMs: 301,
      },
    );

    expect(running.terminal).toBe(false);
    expect(running.record?.cursor).toBe(5);
    expect(completed).toEqual({ accepted: true, terminal: true });
  });

  it('accepts an authoritative terminal snapshot at the persisted cursor', () => {
    const current = activeTurn({ cursor: 7 });
    const reduction = reduceAgentTurnRecovery(
      current.actorId,
      current,
      {
        streamId: current.streamId,
        ptid: current.actorId,
        streamGeneration: current.streamGeneration,
        conversationId: current.conversationId,
        agentId: current.agentId,
        event: 'snapshot',
        data: { turnId: current.turnId, seq: 7, status: 'cancelled' },
        timestampMs: 300,
      },
    );

    expect(reduction).toEqual({ accepted: true, terminal: true });
  });

  it('advances a catch-up terminal cursor without closing the recovery record', () => {
    const current = activeTurn({ cursor: 4 });
    const reduction = reduceAgentTurnRecovery(
      current.actorId,
      current,
      {
        streamId: current.streamId,
        ptid: current.actorId,
        streamGeneration: current.streamGeneration,
        conversationId: current.conversationId,
        agentId: current.agentId,
        event: 'error',
        data: {
          turnId: current.turnId,
          seq: 5,
          error: 'station_restart_interrupted',
        },
        timestampMs: 300,
      },
      { deferTerminalClosure: true },
    );

    expect(reduction).toMatchObject({
      accepted: true,
      terminal: false,
      record: {
        turnId: current.turnId,
        cursor: 5,
        phase: current.phase,
      },
    });
  });

  it.each([
    ['snapshot', { status: 'completed' }],
    ['done', {}],
    ['error', { error: 'provider_failed' }],
    ['cancelled', {}],
    ['done', { seq: 0 }],
  ])('rejects stale terminal event %s below the persisted cursor', (event, data) => {
    const current = activeTurn({ cursor: 7 });
    const reduction = reduceAgentTurnRecovery(
      current.actorId,
      current,
      {
        streamId: current.streamId,
        ptid: current.actorId,
        streamGeneration: current.streamGeneration,
        conversationId: current.conversationId,
        agentId: current.agentId,
        event,
        data: { turnId: current.turnId, seq: 6, ...data },
        timestampMs: 300,
      },
    );

    expect(reduction).toEqual({
      accepted: false,
      terminal: false,
      record: current,
    });
  });

  it('rejects a non-snapshot terminal event at the persisted cursor', () => {
    const current = activeTurn({ cursor: 7 });
    const reduction = reduceAgentTurnRecovery(
      current.actorId,
      current,
      {
        streamId: current.streamId,
        ptid: current.actorId,
        streamGeneration: current.streamGeneration,
        conversationId: current.conversationId,
        agentId: current.agentId,
        event: 'done',
        data: { turnId: current.turnId, seq: 7 },
        timestampMs: 300,
      },
    );

    expect(reduction).toEqual({
      accepted: false,
      terminal: false,
      record: current,
    });
  });

  it('rejects a terminal event without a durable sequence', () => {
    const reduction = reduceAgentTurnRecovery(
      'ptid:person:alice',
      undefined,
      {
        streamId: 'stream-1',
        ptid: 'ptid:person:alice',
        streamGeneration: 1,
        conversationId: 'conversation-1',
        agentId: 'agent-1',
        event: 'done',
        data: { turnId: 'turn-1' },
        timestampMs: 300,
      },
    );

    expect(reduction).toEqual({
      accepted: false,
      terminal: false,
      record: undefined,
    });
  });

  it('rejects an event carrying another actor context', () => {
    const current = activeTurn();
    const reduction = reduceAgentTurnRecovery(
      'ptid:person:bob',
      current,
      {
        streamId: current.streamId,
        ptid: current.actorId,
        streamGeneration: current.streamGeneration,
        conversationId: current.conversationId,
        agentId: current.agentId,
        event: 'text',
        data: { turnId: current.turnId, seq: 5 },
        timestampMs: 300,
      },
    );

    expect(reduction.accepted).toBe(false);
    expect(reduction.record).toBe(current);
  });

  it('loads only actor-matched records whose map key is the conversation id', () => {
    const valid = activeTurn();
    const records = parsePersistedAgentTurnRecoveries(valid.actorId, {
      [valid.conversationId]: valid,
      'wrong-map-key': { ...valid, conversationId: 'conversation-2' },
      'conversation-3': {
        ...valid,
        actorId: 'ptid:person:bob',
        conversationId: 'conversation-3',
      },
    });

    expect(records).toEqual({ [valid.conversationId]: valid });
  });

  it('merges a delayed persisted read without replacing a newer live record', () => {
    const persisted = activeTurn({ cursor: 4, updatedAt: 200 });
    const store = useAgentTurnRecoveryStore.getState();
    store.beginActor(persisted.actorId);
    store.consume(persisted.actorId, {
      streamId: 'stream-live',
      ptid: persisted.actorId,
      streamGeneration: 11,
      conversationId: persisted.conversationId,
      agentId: persisted.agentId,
      event: 'text',
      data: { turnId: 'turn-live', seq: 8, content: 'newer live event' },
      timestampMs: 500,
    });

    useAgentTurnRecoveryStore.getState().mergePersisted(
      persisted.actorId,
      { [persisted.conversationId]: persisted },
    );

    expect(useAgentTurnRecoveryStore.getState().active[persisted.conversationId]).toMatchObject({
      turnId: 'turn-live',
      streamId: 'stream-live',
      streamGeneration: 11,
      cursor: 8,
    });
  });

  it('does not resurrect a persisted turn terminated while bootstrap read was pending', () => {
    const persisted = activeTurn();
    const store = useAgentTurnRecoveryStore.getState();
    store.beginActor(persisted.actorId);
    store.consume(persisted.actorId, {
      streamId: persisted.streamId,
      ptid: persisted.actorId,
      streamGeneration: persisted.streamGeneration,
      conversationId: persisted.conversationId,
      agentId: persisted.agentId,
      event: 'done',
      data: { turnId: persisted.turnId, seq: 5 },
      timestampMs: 500,
    });

    useAgentTurnRecoveryStore.getState().mergePersisted(
      persisted.actorId,
      { [persisted.conversationId]: persisted },
    );

    expect(useAgentTurnRecoveryStore.getState().active).toEqual({});
  });

  it('rejects live records from an actor other than the active bootstrap actor', () => {
    const store = useAgentTurnRecoveryStore.getState();
    store.beginActor('ptid:person:alice');

    const reduction = store.consume('ptid:person:bob', {
      streamId: 'stream-bob',
      ptid: 'ptid:person:bob',
      streamGeneration: 12,
      conversationId: 'conversation-bob',
      agentId: 'agent-1',
      event: 'text',
      data: { turnId: 'turn-bob', seq: 1 },
      timestampMs: 500,
    });

    expect(reduction.accepted).toBe(false);
    expect(useAgentTurnRecoveryStore.getState().active).toEqual({});
  });

  describe('admit', () => {
    it('seeds a CONNECTED recovery record for an admitted queued turn', () => {
      useAgentTurnRecoveryStore.getState().beginActor('ptid:person:alice');

      const record = useAgentTurnRecoveryStore.getState().admit({
        actorId: 'ptid:person:alice',
        conversationId: 'conversation-queued',
        agentId: 'agent-1',
        turnId: 'turn-admitted',
        streamGeneration: 1,
      });

      expect(record).toMatchObject({
        conversationId: 'conversation-queued',
        turnId: 'turn-admitted',
        phase: 'CONNECTED',
        cursor: 0,
      });
    });

    it('is idempotent for the same admitted turn', () => {
      useAgentTurnRecoveryStore.getState().beginActor('ptid:person:alice');
      const store = useAgentTurnRecoveryStore.getState();

      const first = store.admit({
        actorId: 'ptid:person:alice',
        conversationId: 'conversation-queued',
        agentId: 'agent-1',
        turnId: 'turn-admitted',
        streamGeneration: 1,
      });
      const second = store.admit({
        actorId: 'ptid:person:alice',
        conversationId: 'conversation-queued',
        agentId: 'agent-1',
        turnId: 'turn-admitted',
        streamGeneration: 1,
      });

      expect(second).toBe(first);
    });
  });
});
