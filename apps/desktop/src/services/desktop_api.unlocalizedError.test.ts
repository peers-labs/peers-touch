import { describe, expect, it } from 'vitest';

import {
  agentTurnStreamErrorFromData,
  projectAgentTypedErrorPayload,
  resolveAgentTypedErrorAction,
} from './desktop_api';
import { reduceStreamEvent } from '../store/streaming/handler';
import type { ChatMessage } from '../store/chat';

const reason = 'READY capability binding is stale or unavailable';
const terminalPayload = {
  error: reason,
  error_type: 'INVALID_SOURCE_STATE',
  locale_key: '',
  terminal: true,
  retryable: false,
  details: {},
};

describe('Station terminal errors with an original plain-text reason', () => {
  it('retains denied Provider access through history hydration without granting Retry', async () => {
    const { cachedMessageToChatMessage } = await import('../store/chat');
    const payload = {
      ...terminalPayload,
      error: 'provider is not authorized for this actor',
      error_type: 'AGENT_5005',
    };
    const message = cachedMessageToChatMessage({
      messageId: 'original-assistant', conversationId: 'original-topic',
      turnId: 'original-turn', role: 'assistant', status: 'failed',
      content: '', seq: 2, createdAt: new Date(0).toISOString(),
      updatedAt: new Date(0).toISOString(), errorJson: JSON.stringify(payload),
    });
    expect(message.error).toBe(payload.error);
    expect(message.typedError).toEqual(payload);
    expect(message.resolution).toBeUndefined();
    expect(message.id).toBe('original-assistant');
    expect(message.turnId).toBe('original-turn');
  });
  it.each([
    'non-retryable provider error: unknown',
    'provider call exhausted 3 retries',
  ])('retains the original Provider failure without granting recovery: %s', (providerReason) => {
    const providerPayload = {
      ...terminalPayload,
      error: providerReason,
      error_type: 'AGENT_5001',
    };
    const typed = projectAgentTypedErrorPayload(providerPayload);
    expect(typed).toEqual(providerPayload);
    expect(resolveAgentTypedErrorAction(typed)).toBeUndefined();
    for (const data of [providerPayload, { outcome_error: providerPayload }]) {
      const error = agentTurnStreamErrorFromData(data);
      expect(error.message).toBe(providerReason);
      expect(error.typedError).toEqual(providerPayload);
      expect(error.resolution).toBeUndefined();
      const original: ChatMessage = {
        id: 'original-provider-message', role: 'assistant', turnId: 'original-provider-turn',
        content: 'retained output', timestamp: 1, loading: true,
      };
      const projected = reduceStreamEvent(original, { event: 'error', data });
      expect(projected.typedError).toEqual(providerPayload);
      expect(projected.error).toBe(providerReason);
      expect(projected.terminalStatus).toBe('failed');
      expect(projected.id).toBe(original.id);
      expect(projected.turnId).toBe(original.turnId);
      expect(projected.content).toBe(original.content);
      expect(projected.resolution).toBeNull();
    }
  });

  it('retains the typed reason without inventing localization or a recovery action', () => {
    const typed = projectAgentTypedErrorPayload(terminalPayload);
    expect(typed).toEqual(terminalPayload);
    expect(resolveAgentTypedErrorAction(typed)).toBeUndefined();
    const error = agentTurnStreamErrorFromData(terminalPayload);
    expect(error.message).toBe(reason);
    expect(error.typedError).toEqual(terminalPayload);
    expect(error.resolution).toBeUndefined();
  });

  it.each(['flat', 'outcome'] as const)('preserves original task and receipt for the %s stream envelope', (shape) => {
    const original: ChatMessage = {
      id: 'original-message', role: 'assistant', turnId: 'original-turn',
      content: 'retained output', timestamp: 1, loading: true,
      toolCalls: [{ id: 'original-A', name: 'local_file_write', status: 'success', pending: false }],
    };
    const data = shape === 'flat'
      ? terminalPayload
      : { error: 'provider continuation failed', outcome_error: terminalPayload };
    const projected = reduceStreamEvent(original, { event: 'error', data });
    expect(projected.error).toBe(reason);
    expect(projected.typedError).toEqual(terminalPayload);
    expect(projected.terminalStatus).toBe('failed');
    expect(projected.id).toBe(original.id);
    expect(projected.turnId).toBe(original.turnId);
    expect(projected.content).toBe(original.content);
    expect(projected.toolCalls).toEqual(original.toolCalls);
    expect(projected.resolution).toBeNull();
    expect(agentTurnStreamErrorFromData(data).message).toBe(reason);
  });

  it.each([
    { ...terminalPayload, terminal: undefined },
    { ...terminalPayload, terminal: false },
    { ...terminalPayload, retryable: true },
    { ...terminalPayload, retryable: undefined },
    { ...terminalPayload, error: '' },
    { ...terminalPayload, error_type: 'AGENT_9999' },
    { ...terminalPayload, error_type: 'PROVIDER_RATE_LIMIT' },
    { ...terminalPayload, details: { provider_id: 'not-a-retry-grant' } },
  ])('rejects an incomplete or actionable payload without its canonical locale', (data) => {
    expect(projectAgentTypedErrorPayload(data)).toBeUndefined();
  });
});
