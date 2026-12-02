import { describe, expect, it } from 'vitest';
import {
  agentTurnStreamErrorFromData,
  projectAgentTypedErrorPayload,
  resolveAgentTypedErrorAction,
} from './desktop_api';
import { reduceStreamEvent } from '../store/streaming/handler';
import type { ChatMessage } from '../store/chat';

const payload = {
  error: 'agent.errors.providerFailed',
  error_type: 'AGENT_5001',
  locale_key: 'agent.errors.providerFailed',
  terminal: true,
  retryable: true,
  details: { provider_id: 'original-provider', model_id: 'original-model', reason_code: 'server_error' },
};

describe('Provider recovery after automatic retries end', () => {
  it.each(['flat', 'outcome'])('retains the server retry decision in %s events', (shape) => {
    const data = shape === 'flat' ? payload : { outcome_error: payload };
    const error = agentTurnStreamErrorFromData(data);
    expect(error.typedError).toEqual(payload);
    expect(error.resolution).toEqual({
      type: 'retry', providerId: 'original-provider', modelId: 'original-model',
      label: 'agent.recovery.retry',
    });
    const original: ChatMessage = {
      id: 'original-message', turnId: 'original-turn', role: 'assistant',
      content: 'retained output', timestamp: 1, loading: true,
    };
    const projected = reduceStreamEvent(original, { event: 'error', data });
    expect(projected.id).toBe(original.id);
    expect(projected.turnId).toBe(original.turnId);
    expect(projected.content).toBe(original.content);
    expect(projected.terminalStatus).toBe('failed');
    expect(projected.resolution?.type).toBe('retry');
    expect(resolveAgentTypedErrorAction(projectAgentTypedErrorPayload(payload))?.type).toBe('retry');
  });

  it.each([
    { ...payload, retryable: false },
    { ...payload, terminal: false },
    { ...payload, locale_key: 'agent.errors.providerTimeout' },
    { ...payload, details: { ...payload.details, provider_id: '' } },
    { ...payload, details: { ...payload.details, model_id: '' } },
    { ...payload, details: { ...payload.details, reason_code: '' } },
    { ...payload, details: { ...payload.details, deadline: 'invented' } },
  ])('grants no retry for an unqualified payload', (data) => {
    expect(resolveAgentTypedErrorAction(projectAgentTypedErrorPayload(data))).toBeUndefined();
  });
});
