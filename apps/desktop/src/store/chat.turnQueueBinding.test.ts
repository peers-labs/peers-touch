import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const agentChatCache = vi.hoisted(() => ({
  getMessages: vi.fn(),
  syncConversation: vi.fn(),
  upsertMessage: vi.fn(),
  refreshConversation: vi.fn(),
}));

const bus = vi.hoisted(() => {
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  return {
    listeners,
    publish: (type: string, payload: unknown) => {
      listeners.get(type)?.forEach((listener) => listener(payload));
    },
    subscribe: (type: string, listener: (payload: unknown) => void) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(listener);
      return () => listeners.get(type)?.delete(listener);
    },
  };
});

vi.mock('../storage/desktopAgentChatCache', () => ({
  getDesktopAgentChatCache: () => agentChatCache,
}));

vi.mock('../kernel/events', () => ({
  EVENT: {
    AGENT_TURN_ADMITTED: 'agent.turn_admitted',
    AGENT_TURN_QUEUE_CANCELLED: 'agent.turn_queue_cancelled',
    AGENT_TURN_RECOVERY_RETRY_REQUESTED: 'agent.turn_recovery_retry_requested',
  },
  eventBus: {
    publish: bus.publish,
    subscribe: bus.subscribe,
  },
}));

import { api } from '../services/desktop_api';
import { useChatStore, type ChatMessage } from './chat';
import { useSessionStore } from './session';
import { createOperation } from './streaming/operations';

const TURN_ADMITTED = 'agent.turn_admitted';
const TURN_QUEUE_CANCELLED = 'agent.turn_queue_cancelled';

const conversationId = 'conversation-1';

function queuedPlaceholder(id: string, queueEntryId: string): ChatMessage {
  return {
    id,
    role: 'assistant',
    content: '',
    timestamp: 1_700_000_000_000,
    queued: true,
    queueEntryId,
    loading: false,
  };
}

function queueEntry(
  queueEntryId: string,
  admittedTurnId: string,
  position: number,
  sequence: number,
) {
  return {
    queue_entry_id: queueEntryId,
    conversation_id: conversationId,
    agent_id: 'agent-1',
    client_idempotency_key: `key-${queueEntryId}`,
    status: 'TURN_QUEUE_STATUS_PENDING',
    queue_sequence: sequence,
    revision: 1,
    queue_position: position,
    admitted_turn_id: admittedTurnId,
    user_input: `input-${queueEntryId}`,
  };
}

describe('syncTurnQueue pre-bound turn identity', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    agentChatCache.getMessages.mockResolvedValue([]);
    agentChatCache.syncConversation.mockResolvedValue([]);
    agentChatCache.refreshConversation.mockResolvedValue([]);
    useChatStore.getState().reset();
    useChatStore.setState({
      currentSessionKey: conversationId,
      messages: [
        queuedPlaceholder('assistant-1', 'queue-1'),
        queuedPlaceholder('assistant-2', 'queue-2'),
      ],
    });
  });

  afterEach(() => {
    useChatStore.getState().reset();
    vi.restoreAllMocks();
  });

  it('tails only the FIFO head and binds every placeholder turn id', async () => {
    vi.spyOn(api, 'listAgentTurnQueue').mockResolvedValue({
      entries: [
        queueEntry('queue-1', 'turn-1', 1, 1),
        queueEntry('queue-2', 'turn-2', 2, 2),
      ],
      conversation_version: 4,
      queue_capacity: 8, paused: false,
    });
    const admitted: Array<{
      conversationId: string;
      agentId: string;
      turnId: string;
    }> = [];
    const unsubscribe = bus.subscribe(TURN_ADMITTED, (payload) => {
      admitted.push(payload as {
        conversationId: string;
        agentId: string;
        turnId: string;
      });
    });

    await useChatStore.getState().syncTurnQueue(conversationId);
    unsubscribe();

    expect(admitted).toEqual([
      {
        conversationId: conversationId,
        agentId: 'agent-1',
        turnId: 'turn-1',
      },
    ]);
    const messages = useChatStore.getState().messages;
    expect(messages.map((message) => message.turnId)).toEqual([
      'turn-1',
      'turn-2',
    ]);
  });

  it('publishes queue cancellation with the pre-bound turn id and settles the placeholder', async () => {
    const listSpy = vi
      .spyOn(api, 'listAgentTurnQueue')
      .mockResolvedValueOnce({
        entries: [queueEntry('queue-1', 'turn-1', 1, 1)],
        conversation_version: 4,
        queue_capacity: 8, paused: false,
      })
      .mockResolvedValueOnce({
        entries: [],
        conversation_version: 5,
        queue_capacity: 8, paused: false,
      });
    const cancelSpy = vi
      .spyOn(api, 'cancelQueuedAgentTurn')
      .mockResolvedValue({ conversation_version: 5 } as never);
    vi.spyOn(useChatStore.getState(), 'loadSessions').mockResolvedValue();

    const cancellations: Array<{ conversationId: string; turnId: string }> = [];
    const unsubscribe = bus.subscribe(TURN_QUEUE_CANCELLED, (payload) => {
      cancellations.push(payload as { conversationId: string; turnId: string });
    });

    await useChatStore.getState().cancelQueuedTurn(conversationId, 'queue-1');
    unsubscribe();

    expect(cancelSpy).toHaveBeenCalledTimes(1);
    expect(cancellations).toEqual([
      { conversationId: conversationId, turnId: 'turn-1' },
    ]);
    expect(listSpy).toHaveBeenCalledTimes(2);
    const settled = useChatStore
      .getState()
      .messages.find((message) => message.queueEntryId === 'queue-1');
    expect(settled?.terminalStatus).toBe('cancelled');
    expect(settled?.cancelled).toBe(true);
  });

  it('reconciles committed edited text on the original user row without changing its Turn', async () => {
    const user: ChatMessage = {
      id: 'original-user', role: 'user', content: 'before edit', timestamp: 1,
      clientIdempotencyKey: 'key-queue-1', turnId: 'turn-1',
    };
    useChatStore.setState({ messages: [user], sessionBuffers: { [conversationId]: [user] } });
    vi.spyOn(api, 'listAgentTurnQueue').mockResolvedValue({
      entries: [{ ...queueEntry('queue-1', 'turn-1', 1, 1), user_input: 'committed edit', revision: 2 }],
      conversation_version: 5, queue_capacity: 8, paused: false,
    });
    await useChatStore.getState().syncTurnQueue(conversationId);
    expect(useChatStore.getState().messages).toEqual([{ ...user, content: 'committed edit' }]);
    expect(useChatStore.getState().sessionBuffers[conversationId]).toEqual([{ ...user, content: 'committed edit' }]);
  });

  it('follows a departed queued Turn until its original terminal snapshot settles the waiting row', async () => {
    const operationKey = `${conversationId}::parallel::withdrawn`;
    useChatStore.setState({
      sessions: [{
        id: conversationId, key: conversationId, agent_name: 'agent-1',
        title: 'Original Topic', message_count: 0, created_at: '', updated_at: '',
      }],
      operations: {
        [operationKey]: {
          ...createOperation({
            sessionKey: conversationId, type: 'sendMessage',
            assistantMessageId: 'assistant-1', abortController: new AbortController(),
            clientIdempotencyKey: 'key-queue-1', awaitingAdmission: true,
            streamGeneration: 100,
          }),
          conversationId, turnId: 'turn-1',
        },
      },
    });
    vi.spyOn(api, 'listAgentTurnQueue').mockResolvedValue({
      entries: [], conversation_version: 7, queue_capacity: 8, paused: false,
    });
    const admitted: unknown[] = [];
    const unsubscribe = bus.subscribe(TURN_ADMITTED, (payload) => admitted.push(payload));
    try {
      await useChatStore.getState().syncTurnQueue(conversationId);
      await useChatStore.getState().syncTurnQueue(conversationId);
      expect(admitted).toEqual(Array(2).fill({
        conversationId, agentId: 'agent-1', turnId: 'turn-1',
      }));
      expect(useChatStore.getState().operations[operationKey]).toMatchObject({
        status: 'running', awaitingAdmission: true, turnId: 'turn-1',
      });
      expect(useChatStore.getState().messages[0]).toMatchObject({
        queued: true, queueEntryId: 'queue-1',
      });
      useChatStore.getState().applyRecoveredTurnEvent(conversationId, 'agent-1', 'turn-1', {
        event: 'snapshot',
        data: {
          turnId: 'turn-1', conversationId, status: 'cancelled', seq: 0,
          streamGeneration: 101, terminal_reason: 'queued workspace authority withdrawn',
        },
      });
      expect(useChatStore.getState().messages[0]).toMatchObject({
        turnId: 'turn-1', queued: false, loading: false, cancelled: true,
        terminalStatus: 'cancelled',
      });
      expect(useChatStore.getState().messages[1]).toMatchObject({
        id: 'assistant-2', queued: true, queueEntryId: 'queue-2',
      });
      expect(useChatStore.getState().operations[operationKey]).toMatchObject({
        status: 'cancelled', awaitingAdmission: false,
      });
      await useChatStore.getState().syncTurnQueue(conversationId);
      expect(admitted).toHaveLength(2);
    } finally {
      unsubscribe();
    }
  });

  it('rejects a queue read that completes after the authenticated session epoch changes', async () => {
    const epoch = useSessionStore.getState().sessionEpoch;
    let resolve!: (value: { entries: ReturnType<typeof queueEntry>[]; conversation_version: number; queue_capacity: number; paused: boolean }) => void;
    vi.spyOn(api, 'listAgentTurnQueue').mockReturnValue(new Promise((done) => { resolve = done; }));
    const reading = useChatStore.getState().syncTurnQueue(conversationId);
    useSessionStore.setState({ sessionEpoch: epoch + 1 });
    resolve({ entries: [queueEntry('queue-1', 'turn-1', 1, 1)], conversation_version: 4, queue_capacity: 8, paused: false });
    await reading;
    expect(useChatStore.getState().turnQueues[conversationId]).toBeUndefined();
    useSessionStore.setState({ sessionEpoch: epoch });
  });

  it('keeps a newer committed queue snapshot when an older list completes later', async () => {
    const newer = { entries: [queueEntry('queue-1', 'turn-1', 1, 1)], conversation_version: 6, queue_capacity: 8, paused: false };
    useChatStore.setState({ turnQueues: { [conversationId]: newer } });
    vi.spyOn(api, 'listAgentTurnQueue').mockResolvedValue({
      entries: [], conversation_version: 5, queue_capacity: 8, paused: false,
    });
    await useChatStore.getState().syncTurnQueue(conversationId);
    expect(useChatStore.getState().turnQueues[conversationId]).toBe(newer);
  });

  it('binds each queued operation before opening its recovery tail', async () => {
    const operations = Object.fromEntries(['queue-1', 'queue-2'].map((id, index) => [
      `${conversationId}::parallel::operation-${index}`,
      {
        ...createOperation({
          sessionKey: conversationId, type: 'sendMessage',
          assistantMessageId: `assistant-${index + 1}`, abortController: new AbortController(),
          clientIdempotencyKey: `key-${id}`, awaitingAdmission: true,
          streamGeneration: 100 + index,
        }),
        conversationId,
      },
    ]));
    useChatStore.setState({ operations });
    vi.spyOn(api, 'listAgentTurnQueue').mockResolvedValue({
      entries: [queueEntry('queue-1', 'turn-1', 1, 1), queueEntry('queue-2', 'turn-2', 2, 2)],
      conversation_version: 6, queue_capacity: 8, paused: false,
    });
    const observed: Array<string | undefined> = [];
    const unsubscribe = bus.subscribe(TURN_ADMITTED, () => {
      observed.push(useChatStore.getState().operations[`${conversationId}::parallel::operation-0`]?.turnId);
    });
    await useChatStore.getState().syncTurnQueue(conversationId);
    unsubscribe();
    expect(observed).toEqual(['turn-1']);
    expect(useChatStore.getState().operations[`${conversationId}::parallel::operation-1`].turnId).toBe('turn-2');
    useChatStore.getState().applyRecoveredTurnEvent(conversationId, 'agent-1', 'turn-1', {
      event: 'snapshot', data: {
        turnId: 'turn-1', conversationId, status: 'cancelled', seq: 0, streamGeneration: 102,
      },
    });
    expect(useChatStore.getState().messages).toEqual([
      expect.objectContaining({ id: 'assistant-1', turnId: 'turn-1', queued: false, cancelled: true }),
      expect.objectContaining({ id: 'assistant-2', turnId: 'turn-2', queued: true }),
    ]);
    expect(Object.keys(useChatStore.getState().operations)).toHaveLength(2);
  });

  it('sends queue control against the observed version with an idempotency key', async () => {
    vi.spyOn(api, 'listAgentTurnQueue').mockResolvedValue({
      entries: [], conversation_version: 9, queue_capacity: 8, paused: false,
    });
    const controlSpy = vi
      .spyOn(api, 'controlAgentTurnQueue')
      .mockResolvedValue({ status: 2, replayed: false } as never);
    const syncSpy = vi
      .spyOn(useChatStore.getState(), 'syncTurnQueue')
      .mockResolvedValue(undefined);

    await useChatStore.getState().controlTurnQueue(conversationId, 'pause');

    expect(controlSpy).toHaveBeenCalledTimes(1);
    const payload = controlSpy.mock.calls[0][0];
    expect(payload).toMatchObject({
      conversation_id: conversationId,
      action: 'pause',
      expected_conversation_version: 9,
    });
    expect(payload.idempotency_key).toEqual(expect.any(String));
    expect(payload.idempotency_key).not.toHaveLength(0);
    expect(syncSpy).toHaveBeenCalledWith(conversationId);
  });

  it('forwards the complete pending order for reorder', async () => {
    vi.spyOn(api, 'listAgentTurnQueue').mockResolvedValue({
      entries: [queueEntry('queue-1', 'turn-1', 1, 1), queueEntry('queue-2', 'turn-2', 2, 2)],
      conversation_version: 3, queue_capacity: 8, paused: false,
    });
    const controlSpy = vi
      .spyOn(api, 'controlAgentTurnQueue')
      .mockResolvedValue({ status: 2, replayed: false } as never);
    vi.spyOn(useChatStore.getState(), 'syncTurnQueue').mockResolvedValue(undefined);

    await useChatStore.getState().controlTurnQueue(conversationId, 'reorder', {
      orderedQueueEntryIds: ['queue-2', 'queue-1'],
    });

    expect(controlSpy.mock.calls[0][0]).toMatchObject({
      action: 'reorder',
      expected_conversation_version: 3,
      ordered_queue_entry_ids: ['queue-2', 'queue-1'],
    });
  });

  it('forwards queue entry id and revision for run_now', async () => {
    vi.spyOn(api, 'listAgentTurnQueue').mockResolvedValue({
      entries: [queueEntry('queue-1', 'turn-1', 1, 1)],
      conversation_version: 5, queue_capacity: 8, paused: false,
    });
    const controlSpy = vi
      .spyOn(api, 'controlAgentTurnQueue')
      .mockResolvedValue({ status: 2, replayed: false } as never);
    vi.spyOn(useChatStore.getState(), 'syncTurnQueue').mockResolvedValue(undefined);

    await useChatStore.getState().controlTurnQueue(conversationId, 'run_now', {
      queueEntryId: 'queue-1',
      expectedEntryRevision: 1,
    });

    expect(controlSpy).toHaveBeenCalledTimes(1);
    expect(controlSpy.mock.calls[0][0]).toMatchObject({
      action: 'run_now',
      expected_conversation_version: 5,
      queue_entry_id: 'queue-1',
      expected_entry_revision: 1,
      current_turn_id: '',
    });
  });

  it('passes an explicit observed current turn for stop_all', async () => {
    vi.spyOn(api, 'listAgentTurnQueue').mockResolvedValue({
      entries: [queueEntry('queue-1', 'turn-1', 1, 1)],
      conversation_version: 4, queue_capacity: 8, paused: false,
    });
    const controlSpy = vi
      .spyOn(api, 'controlAgentTurnQueue')
      .mockResolvedValue({ status: 1, replayed: false } as never);
    vi.spyOn(useChatStore.getState(), 'syncTurnQueue').mockResolvedValue(undefined);

    await useChatStore.getState().controlTurnQueue(conversationId, 'stop_all', {
      currentTurnId: 'turn-active',
    });

    expect(controlSpy.mock.calls[0][0]).toMatchObject({
      action: 'stop_all',
      current_turn_id: 'turn-active',
    });
  });

  it('falls back to pause for stop_all when no active Turn is observable', async () => {
    useChatStore.setState({ operations: {} });
    vi.spyOn(api, 'listAgentTurnQueue').mockResolvedValue({
      entries: [queueEntry('queue-1', 'turn-1', 1, 1)],
      conversation_version: 4, queue_capacity: 8, paused: false,
    });
    const controlSpy = vi
      .spyOn(api, 'controlAgentTurnQueue')
      .mockResolvedValue({ status: 2, replayed: false } as never);
    vi.spyOn(useChatStore.getState(), 'syncTurnQueue').mockResolvedValue(undefined);

    await useChatStore.getState().controlTurnQueue(conversationId, 'stop_all');

    expect(controlSpy).toHaveBeenCalledTimes(1);
    expect(controlSpy.mock.calls[0][0]).toMatchObject({ action: 'pause' });
  });
});
