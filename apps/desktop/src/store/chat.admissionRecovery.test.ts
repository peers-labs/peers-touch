import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { create } from '@bufbuild/protobuf';
import { CapabilityReadinessSnapshotSchema } from '../gen/proto/domain/agent/capability_pb';
import { agentService } from '../services/agent-service';
import { api } from '../services/desktop_api';
import { useAgentStore } from './agent';
import { useAgentCapabilityStore } from './agentCapabilities';
import { foldToolMessages, liveTurnCorrelation, mergeServerMessages, useChatStore } from './chat';
import { createOperation } from './streaming/operations';
import { createAgentDraftKey } from './agentDraft';
import { useSessionStore } from './session';

const conversationId = 'recovery-conversation';
const turnId = 'recovery-turn';

beforeEach(() => {
  useChatStore.getState().reset();
  useChatStore.setState({ currentSessionKey: conversationId });
  useAgentStore.setState({
    selectedAgent: 'assistant',
    defaultProviderId: 'provider-1',
    defaultModel: 'model-1',
    availableModels: [{ id: 'model-1', provider_id: 'provider-1', enabled: true } as never],
    agents: [{ id: 'agent-1', name: 'assistant', provider: 'provider-1', model: 'model-1' } as never],
  });
  useAgentCapabilityStore.setState({
    readinessByAgentId: {
      'agent-1': create(CapabilityReadinessSnapshotSchema, {
        snapshotId: 'snapshot-1',
        agentId: 'agent-1',
        selectedClientSessionId: 'session-desktop',
      }),
    },
    capabilitySessions: [{
      session_id: 'session-desktop',
      ptid: 'ptid:recovery-actor',
      device_id: 'device-1',
      platform: 'CLIENT_PLATFORM_DESKTOP',
      typed_capabilities: [],
      expires_at: { seconds: Math.floor(Date.now() / 1000) + 3600, nanos: 0 },
      connection_id: 'connection-1',
      lease_id: 'lease-1',
      lease_revision: 1,
    }],
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  useChatStore.getState().reset();
  useAgentCapabilityStore.getState().reset();
  vi.useRealTimers();
});

it('preserves local draft projections when history bootstrap is requested', async () => {
  const messages = [
    { id: 'draft-local', role: 'user' as const, content: 'local state', timestamp: 1 },
  ];
  useChatStore.setState({ currentSessionKey: createAgentDraftKey('agent-1', 'test'), messages });
  await useChatStore.getState().bootstrapSession();
  expect(useChatStore.getState().messages).toBe(messages);
});

it('absorbs the optimistic projection when a folded snapshot precedes admission identity', () => {
  const stream = vi.spyOn(agentService, 'streamTurn').mockImplementation(() => {
    return Object.assign(new AbortController(), {
      streamId: 'stream-1',
      streamGeneration: 1,
      disconnectTransport: async () => undefined,
    });
  });
  expect(useChatStore.getState().sendMessage('hello')).toBe(true);
  const onEvent = stream.mock.calls[0][1];
  const optimistic = useChatStore.getState().messages;
  const snapshot = foldToolMessages([
    {
      id: 'server-user', role: 'user', content: 'hello',
      timestamp: optimistic[0].timestamp, turnId,
    },
    {
      id: 'server-assistant', role: 'assistant', content: '',
      timestamp: optimistic[0].timestamp, turnId, loading: true,
    },
  ]);
  const state = useChatStore.getState();
  const merged = mergeServerMessages(
    state.messages, snapshot, liveTurnCorrelation(state.operations, conversationId),
  );
  useChatStore.setState({ messages: merged, sessionBuffers: { [conversationId]: merged } });
  onEvent({ event: 'turn_identity', data: { turnId, conversationId, streamGeneration: 1 } });
  const bound = useChatStore.getState();
  expect(bound.messages.map((message) => message.id)).toEqual(['server-user', 'server-assistant']);
  expect(bound.sessionBuffers[conversationId]).toEqual(bound.messages);

  const failedSnapshot = snapshot.map((message) => message.role === 'assistant'
    ? { ...message, terminalStatus: 'failed' as const, loading: false }
    : message);
  const afterFailure = mergeServerMessages(
    bound.messages, failedSnapshot, liveTurnCorrelation(bound.operations, conversationId),
  );
  expect(afterFailure.filter((message) => message.role === 'assistant')).toEqual([
    expect.objectContaining({ id: 'server-assistant', terminalStatus: 'failed', loading: false }),
  ]);
});

it('keeps parallel native send callbacks on their original operation after recovery advances a generation', () => {
  const stream = vi.spyOn(agentService, 'streamTurn').mockImplementation(() => {
    const generation = stream.mock.calls.length;
    return Object.assign(new AbortController(), {
      streamId: `stream-${generation}`, streamGeneration: generation,
      disconnectTransport: async () => undefined,
    });
  });
  expect(useChatStore.getState().sendMessage('active')).toBe(true);
  stream.mock.calls[0][1]({
    event: 'turn_identity',
    data: { turnId, conversationId, streamGeneration: 1, seq: 1 },
  });
  expect(useChatStore.getState().sendMessage('queued', [], {
    admissionIntent: 'TURN_ADMISSION_INTENT_QUEUE_ONLY',
  })).toBe(true);
  // A recovery stream can advance the original operation to the same
  // generation as the later native send. The native callback still owns its
  // idempotency key, not the first operation matching that generation.
  useChatStore.setState((state) => ({
    operations: {
      ...state.operations,
      [conversationId]: { ...state.operations[conversationId], streamGeneration: 2 },
    },
  }));
  stream.mock.calls[1][1]({
    event: 'queued',
    data: { turnId: '', conversationId, streamGeneration: 2, queueEntryId: 'queue-1' },
  });
  const state = useChatStore.getState();
  expect(state.operations[conversationId]).toMatchObject({
    turnId, awaitingAdmission: false, runState: 'streaming',
  });
  expect(Object.values(state.operations).find((operation) => operation.id !== state.operations[conversationId].id))
    .toMatchObject({ awaitingAdmission: true, runState: 'reconciling' });
  stream.mock.calls[0][1]({
    event: 'connection_lost',
    data: { turnId: '', conversationId, streamGeneration: 2, seq: 1 },
  });
  expect(useChatStore.getState().operations[conversationId].turnId).toBe(turnId);
});

it('absorbs correlation even when the server row already has an exact ID match', () => {
  const rows = [
    { id: 'server-assistant', role: 'assistant' as const, content: '', timestamp: 1, turnId, loading: true },
    {
      id: 'temp-assistant', role: 'assistant' as const, content: '', timestamp: 2,
      clientIdempotencyKey: 'send-key', loading: true, thinking: 'working',
    },
  ];
  const merged = mergeServerMessages(rows, [rows[0]], {
    idempotencyByTurnId: new Map([[turnId, 'send-key']]),
  });
  expect(merged).toEqual([expect.objectContaining({
    id: 'server-assistant', turnId, thinking: 'working',
  })]);
});

it('projects a live-tail recovery failure at its cursor without rewriting the original operation', () => {
  const operation = {
    ...createOperation({
      sessionKey: conversationId, type: 'sendMessage',
      assistantMessageId: 'assistant-1', abortController: new AbortController(),
    }),
    conversationId, turnId, streamGeneration: 10, lastEventSeq: 7,
    runState: 'streaming' as const,
  };
  const message = {
    id: 'assistant-1', role: 'assistant' as const, content: 'already received',
    timestamp: 1, turnId, loading: true,
  };
  useChatStore.setState({ operations: { [conversationId]: operation }, messages: [message] });
  const failure = (seq: number, streamGeneration = 10) => ({
    event: 'recovery_failed',
    data: { turnId, conversationId, seq, streamGeneration, error: 'transport unavailable' },
  });
  const chat = useChatStore.getState();
  chat.applyRecoveredTurnEvent(conversationId, 'agent-1', turnId, failure(6));
  expect(useChatStore.getState().operations[conversationId]).toBe(operation);

  chat.applyRecoveredTurnEvent(conversationId, 'agent-1', turnId, failure(7));
  expect(useChatStore.getState().operations[conversationId]).toMatchObject({
    id: operation.id, assistantMessageId: message.id, runState: 'recovery_failed',
    turnId, streamGeneration: 10, lastEventSeq: 7,
  });
  expect(useChatStore.getState().messages[0].content).toBe(message.content);

  chat.applyRecoveredTurnEvent(conversationId, 'agent-1', turnId, {
    event: 'reconnecting',
    data: { turnId, conversationId, seq: 7, streamGeneration: 11 },
  });
  const renewed = useChatStore.getState().operations[conversationId];
  chat.applyRecoveredTurnEvent(conversationId, 'agent-1', turnId, failure(8));
  expect(useChatStore.getState().operations[conversationId]).toBe(renewed);
  expect(Object.values(useChatStore.getState().operations)).toHaveLength(1);
});

it('stops a recovered turn behind a completed primary operation', () => {
  const primary = {
    ...createOperation({
      sessionKey: conversationId, type: 'sendMessage',
      assistantMessageId: 'older-assistant', abortController: new AbortController(),
    }),
    turnId: 'older-turn',
    status: 'completed' as const,
    runState: 'completed' as const,
  };
  useChatStore.setState({ operations: { [conversationId]: primary }, messages: [] });
  useChatStore.getState().applyRecoveredTurnEvent(conversationId, 'agent-1', turnId, {
    event: 'reconnecting', data: { turnId, conversationId, streamGeneration: 2 },
  });
  const cancel = vi.spyOn(api, 'cancelAgentTurn').mockResolvedValue({ turn_id: turnId, status: 'cancelled' });
  const recovered = Object.values(useChatStore.getState().operations).find((op) => op.turnId === turnId)!;
  useChatStore.getState().stopStreaming();
  expect(cancel).toHaveBeenCalledWith(turnId);
  expect(recovered.abortController.signal.aborted).toBe(true);
  expect(useChatStore.getState().isStreaming).toBe(false);
  expect(useChatStore.getState().operations[conversationId]).toBe(primary);
});

it('preserves sibling operations, loading rows and buffers when one operation stops', () => {
  const controller = new AbortController();
  const siblingController = new AbortController();
  const active = {
    ...createOperation({
      sessionKey: conversationId, type: 'sendMessage',
      assistantMessageId: 'assistant-1', abortController: controller,
    }),
    turnId,
  };
  const sibling = createOperation({
    sessionKey: conversationId, type: 'sendMessage',
    assistantMessageId: 'assistant-2', abortController: siblingController,
    awaitingAdmission: true,
  });
  const messages = [
    { id: 'assistant-1', role: 'assistant' as const, content: '', timestamp: 1, turnId, loading: true },
    { id: 'assistant-2', role: 'assistant' as const, content: '', timestamp: 2, loading: true },
  ];
  useChatStore.setState({
    operations: { [conversationId]: active, [`${conversationId}::parallel::${sibling.id}`]: sibling },
    messages, sessionBuffers: { [conversationId]: messages }, isStreaming: true,
  });
  vi.spyOn(api, 'cancelAgentTurn').mockResolvedValue({ turn_id: turnId, status: 'cancelled' });
  useChatStore.getState().stopStreaming();
  expect(controller.signal.aborted).toBe(true);
  expect(siblingController.signal.aborted).toBe(false);
  expect(useChatStore.getState().messages.map((message) => message.loading)).toEqual([false, true]);
  expect(useChatStore.getState().sessionBuffers[conversationId]).toEqual(useChatStore.getState().messages);
  expect(useChatStore.getState().isStreaming).toBe(true);
});

function startBufferedSend() {
  const stream = vi.spyOn(agentService, 'streamTurn').mockImplementation(() =>
    Object.assign(new AbortController(), {
      streamId: 'stream-buffered', streamGeneration: 1,
      disconnectTransport: async () => undefined,
    }));
  expect(useChatStore.getState().sendMessage('buffered')).toBe(true);
  const onEvent = stream.mock.calls[0][1];
  onEvent({
    event: 'turn_identity',
    data: { turnId, conversationId, streamGeneration: 1, seq: 1 },
  });
  return {
    onEvent,
    text: (content: string, seq: number) => onEvent({
      event: 'text',
      data: { turnId, conversationId, streamGeneration: 1, seq, content },
    }),
  };
}

it('publishes a text burst once while reducing every character and original sequence', () => {
  vi.useFakeTimers();
  const send = startBufferedSend();
  const published = vi.fn();
  const unsubscribe = useChatStore.subscribe(published);
  try {
    const expected = '长文本'.repeat(100);
    [...expected].forEach((character, index) => send.text(character, index + 2));
    expect(published).not.toHaveBeenCalled();
    vi.advanceTimersByTime(15);
    expect(useChatStore.getState().messages[1].content).toBe('');
    vi.advanceTimersByTime(1);
    expect(published).toHaveBeenCalledOnce();
    expect(useChatStore.getState().messages[1].content).toBe(expected);
    expect(useChatStore.getState().operations[conversationId]).toMatchObject({
      turnId, lastEventSeq: expected.length + 1, streamGeneration: 1,
    });
    expect(useChatStore.getState().sessionBuffers[conversationId])
      .toEqual(useChatStore.getState().messages);
  } finally {
    unsubscribe();
  }
});

it('flushes text before a tool boundary and rejects duplicate sequences within the burst', () => {
  vi.useFakeTimers();
  const send = startBufferedSend();
  send.text('before tool', 2);
  send.text('duplicate', 2);
  send.onEvent({
    event: 'tool_call',
    data: { turnId, conversationId, streamGeneration: 1, seq: 3, id: 'read', name: 'read_file' },
  });
  expect(useChatStore.getState().messages[1].content).toBe('before tool');
  expect(useChatStore.getState().operations[conversationId].lastEventSeq).toBe(3);
  send.text(' after tool', 4);
  send.onEvent({
    event: 'done', data: { turnId, conversationId, streamGeneration: 1, seq: 5 },
  });
  expect(useChatStore.getState().messages[1]).toMatchObject({
    content: 'before tool after tool', loading: false,
  });
  expect(vi.getTimerCount()).toBe(0);
});

it('flushes into reconciled message IDs and the original Topic after a switch', () => {
  vi.useFakeTimers();
  const send = startBufferedSend();
  const original = useChatStore.getState().messages;
  send.text('delivered', 2);
  const authoritative = original.map((message, index) => ({
    ...message, id: index === 0 ? 'server-user' : 'server-assistant',
  }));
  const other = [{ id: 'other', role: 'user' as const, content: 'other topic', timestamp: 1 }];
  useChatStore.setState({
    currentSessionKey: 'other-topic', messages: other,
    sessionBuffers: { [conversationId]: authoritative },
  });
  vi.advanceTimersByTime(16);
  expect(useChatStore.getState().messages).toBe(other);
  expect(useChatStore.getState().sessionBuffers[conversationId][1]).toMatchObject({
    id: 'server-assistant', turnId, content: 'delivered',
  });
  expect(useChatStore.getState().operations[conversationId].lastEventSeq).toBe(2);
});

it('preserves buffered text and cursor on Stop and rejects later transport callbacks', () => {
  vi.useFakeTimers();
  const send = startBufferedSend();
  vi.spyOn(api, 'cancelAgentTurn').mockResolvedValue({ turn_id: turnId, status: 'cancelled' });
  send.text('received before stop', 2);
  useChatStore.getState().stopStreaming();
  expect(useChatStore.getState().messages[1]).toMatchObject({
    content: 'received before stop', loading: false,
  });
  expect(useChatStore.getState().operations[conversationId]).toMatchObject({
    runState: 'cancelled', lastEventSeq: 2,
  });
  send.text('late event', 3);
  vi.advanceTimersByTime(100);
  expect(useChatStore.getState().messages[1].content).toBe('received before stop');
  expect(vi.getTimerCount()).toBe(0);
});

it('drops buffered text when reset retires the submission', () => {
  vi.useFakeTimers();
  const send = startBufferedSend();
  send.text('former projection', 2);
  useChatStore.getState().reset();
  const replacement = [{ id: 'new', role: 'user' as const, content: 'new', timestamp: 1 }];
  useChatStore.setState({ currentSessionKey: conversationId, messages: replacement });
  send.text('late former projection', 3);
  vi.advanceTimersByTime(100);
  expect(useChatStore.getState().messages).toBe(replacement);
  expect(useChatStore.getState().operations).toEqual({});
  expect(vi.getTimerCount()).toBe(0);
});

it('drops buffered text from a retired account epoch', () => {
  vi.useFakeTimers();
  const epoch = useSessionStore.getState().sessionEpoch;
  const send = startBufferedSend();
  send.text('former account', 2);
  useSessionStore.setState({ sessionEpoch: epoch + 1 });
  try {
    vi.advanceTimersByTime(16);
    expect(useChatStore.getState().messages[1].content).toBe('');
    expect(useChatStore.getState().operations[conversationId].lastEventSeq).toBe(1);
  } finally {
    useSessionStore.setState({ sessionEpoch: epoch });
  }
});
