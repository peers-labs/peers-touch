import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { agentService } from '../services/agent-service';
import type { AgentTurnStreamError } from '../services/desktop_api';
import { useAgentStore } from './agent';
import { useChatStore } from './chat';

const conversationId = 'conversation-send-dedupe';

function mockStreamTransport() {
  return vi.spyOn(agentService, 'streamTurn').mockImplementation(() =>
    Object.assign(new AbortController(), {
      streamId: 'stream-1',
      streamGeneration: 1,
      disconnectTransport: async () => undefined,
    }) as never,
  );
}

describe('sendMessage in-flight submission dedupe (D1)', () => {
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
  });

  afterEach(() => {
    vi.restoreAllMocks();
    useChatStore.getState().reset();
  });

  it('suppresses a duplicate double-submit gesture before Station admission so only one Turn is created', () => {
    const stream = mockStreamTransport();

    const first = useChatStore.getState().sendMessage('write the report');
    // Second Enter/click lands before any Station event arrives (pre-admission
    // window): same draft content on the same conversation.
    const second = useChatStore.getState().sendMessage('write the report');

    expect(first).toBe(true);
    expect(second).toBe(false);
    expect(stream).toHaveBeenCalledTimes(1);

    const messages = useChatStore.getState().messages;
    expect(messages).toHaveLength(2);
    expect(messages.filter((message) => message.role === 'user')).toHaveLength(1);
    expect(messages.filter((message) => message.role === 'assistant')).toHaveLength(1);
    expect(messages[0].clientIdempotencyKey).toBeDefined();
    expect(messages[0].clientIdempotencyKey).toBe(messages[1].clientIdempotencyKey);
  });

  it('allows an intentional identical resend as a new Turn after Station admits the first', () => {
    const stream = mockStreamTransport();

    expect(useChatStore.getState().sendMessage('again')).toBe(true);
    // A non-error event means STARTED/QUEUED admission: the gesture is now
    // owned by Station and the local guard releases.
    stream.mock.calls[0][1]({ event: 'turn_identity', data: { turnId: 'turn-1', conversationId } });

    expect(useChatStore.getState().sendMessage('again')).toBe(true);
    expect(stream).toHaveBeenCalledTimes(2);
    // Each admitted gesture owns a distinct idempotency key.
    expect(stream.mock.calls[0][0].client_idempotency_key)
      .not.toBe(stream.mock.calls[1][0].client_idempotency_key);
  });

  it('releases the guard on a pre-admission error so retry can send again', () => {
    const stream = mockStreamTransport();

    expect(useChatStore.getState().sendMessage('retry me')).toBe(true);
    const error = new Error('agent.errors.providerRateLimit') as AgentTurnStreamError;
    error.typedError = {
      error: 'agent.errors.providerRateLimit',
      error_type: 'PROVIDER_RATE_LIMIT',
      locale_key: 'agent.errors.providerRateLimit',
      retryable: true,
      terminal: false,
      details: {},
    };
    stream.mock.calls[0][3](error);

    expect(useChatStore.getState().sendMessage('retry me')).toBe(true);
    expect(stream).toHaveBeenCalledTimes(2);
  });

  it('settles the persisted assistant row when its admitted stream completes', () => {
    const stream = mockStreamTransport();
    vi.spyOn(useChatStore.getState(), 'syncMessages').mockResolvedValue(undefined);
    vi.spyOn(useChatStore.getState(), 'loadSessions').mockResolvedValue(undefined);
    expect(useChatStore.getState().sendMessage('complete the answer')).toBe(true);
    stream.mock.calls[0][1]({
      event: 'turn_identity', data: { turnId: 'settled-turn', conversationId },
    });
    useChatStore.setState((state) => ({
      messages: state.messages.map(message => message.role === 'assistant'
        ? { ...message, id: 'persisted-assistant', turnId: 'settled-turn', loading: true }
        : message),
    }));
    stream.mock.calls[0][2]();
    expect(useChatStore.getState().messages.find(message => message.id === 'persisted-assistant'))
      .toMatchObject({ loading: false });
  });

  it('keeps a queued assistant waiting when only its admission transport closes', () => {
    const stream = mockStreamTransport();
    vi.spyOn(useChatStore.getState(), 'syncMessages').mockResolvedValue(undefined);
    vi.spyOn(useChatStore.getState(), 'loadSessions').mockResolvedValue(undefined);
    expect(useChatStore.getState().sendMessage('wait for admission')).toBe(true);
    stream.mock.calls[0][1]({
      event: 'queued', data: { conversationId, queueEntryId: 'waiting-queue' },
    });
    const waiting = useChatStore.getState().messages.find(message => message.role === 'assistant');
    expect(waiting?.queued).toBe(true);
    stream.mock.calls[0][2]();
    expect(useChatStore.getState().operations[conversationId].awaitingAdmission).toBe(true);
    expect(useChatStore.getState().messages.find(message => message.role === 'assistant'))
      .toEqual(waiting);
  });

  it('distinguishes explicit queue admission from an ordinary send of identical text', () => {
    const stream = mockStreamTransport();
    expect(useChatStore.getState().sendMessage('same text')).toBe(true);
    expect(useChatStore.getState().sendMessage('same text', [], {
      admissionIntent: 'TURN_ADMISSION_INTENT_QUEUE_ONLY',
    })).toBe(true);
    expect(useChatStore.getState().sendMessage('same text', [], {
      admissionIntent: 'TURN_ADMISSION_INTENT_QUEUE_ONLY',
    })).toBe(false);
    expect(stream).toHaveBeenCalledTimes(2);
    expect(stream.mock.calls[0][0].admission_intent).toBeUndefined();
    expect(stream.mock.calls[1][0].admission_intent).toBe('TURN_ADMISSION_INTENT_QUEUE_ONLY');
    expect(stream.mock.calls[1][0].client_idempotency_key)
      .not.toBe(stream.mock.calls[0][0].client_idempotency_key);
  });
});
