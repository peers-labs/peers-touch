import { create, toBinary } from '@bufbuild/protobuf';
import { invoke } from '@tauri-apps/api/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RetryTurnResponseSchema } from '../gen/proto/domain/agent/agent_pb';
import { api } from './desktop_api';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

describe('Desktop original Turn retry response', () => {
  beforeEach(() => vi.mocked(invoke).mockReset());

  it('decodes Station proto-name JSON into the attempt consumed by the runtime', async () => {
    vi.mocked(invoke).mockResolvedValueOnce({
      ok: true,
      data: { status: JSON.stringify({
        turn: { turn_id: 'turn-1', conversation_id: 'topic-1', agent_id: 'agent-1' },
        attempt: { attempt_id: 'attempt-2', turn_id: 'turn-1', index: 2 },
      }) },
    });
    const response = await api.retryAgentTurn({
      conversation_id: 'topic-1', source_turn_id: 'turn-1',
      client_idempotency_key: 'retry-1', expected_conversation_version: 4,
      client_capability_session_id: 'current-owned-desktop-session',
    });
    expect(response.attempt?.attemptId).toBe('attempt-2');
    expect(response.turn?.turnId).toBe('turn-1');
    expect(invoke).toHaveBeenCalledWith('agent_retry_turn', {
      input: {
        conversation_id: 'topic-1', source_turn_id: 'turn-1',
        client_idempotency_key: 'retry-1', expected_conversation_version: 4,
        client_capability_session_id: 'current-owned-desktop-session',
      },
    });
  });

  it('uses the same generated contract for a protobuf retry response', async () => {
    const response = create(RetryTurnResponseSchema, {
      turn: { turnId: 'turn-1' }, attempt: { attemptId: 'attempt-2', turnId: 'turn-1' },
    });
    vi.mocked(invoke).mockResolvedValueOnce({
      ok: true, data: Array.from(toBinary(RetryTurnResponseSchema, response)),
    });
    expect((await api.retryAgentTurn({
      conversation_id: 'topic-1', source_turn_id: 'turn-1',
      client_idempotency_key: 'retry-1', expected_conversation_version: 4,
    })).attempt?.attemptId).toBe('attempt-2');
  });
});
