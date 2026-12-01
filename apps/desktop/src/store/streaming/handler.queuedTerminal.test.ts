import { describe, expect, it } from 'vitest';

import type { ChatMessage } from '../chat';
import { reduceStreamEvent } from './handler';

const queued: ChatMessage = {
  id: 'assistant-1',
  role: 'assistant',
  content: '',
  timestamp: 1,
  turnId: 'turn-1',
  queued: true,
  queueEntryId: 'queue-1',
  loading: false,
};

describe('queued Turn terminal projection', () => {
  it.each(['done', 'snapshot'] as const)('clears the prior failed attempt on successful %s settlement', (event) => {
    const previous: ChatMessage = {
      ...queued,
      content: 'original code',
      error: 'agent.errors.runtimeBindingStale',
      typedError: {
        error: 'former attempt',
        error_type: 'RUNTIME_BINDING_STALE',
        locale_key: 'agent.errors.runtimeBindingStale',
        retryable: true, terminal: true, details: {},
      },
      errorDetail: 'former attempt',
      resolution: { type: 'recover', label: 'Retry' },
      budgetNotice: { kind: 'tool_calls', turnId: 'turn-1', limit: 1, localeKey: 'old' } as never,
      terminalStatus: 'failed',
      cancelled: true,
    };
    const settled = reduceStreamEvent(previous, {
      event, data: { turnId: 'turn-1', status: 'completed' },
    });
    expect(settled).toMatchObject({
      id: previous.id, turnId: previous.turnId, content: previous.content,
      terminalStatus: 'completed', loading: false, queued: false, cancelled: false,
      error: undefined, typedError: undefined, errorDetail: undefined,
      resolution: null, budgetNotice: undefined,
    });
  });

  it('settles an eventless cancellation snapshot without retaining waiting UI', () => {
    const message = reduceStreamEvent(queued, {
      event: 'snapshot',
      data: {
        turnId: 'turn-1',
        status: 'cancelled',
        seq: 0,
        eventCount: 0,
        terminal_reason: 'queued workspace authority was revoked',
      },
    });
    expect(message).toMatchObject({
      turnId: 'turn-1',
      queued: false,
      loading: false,
      cancelled: true,
      terminalStatus: 'cancelled',
      errorDetail: 'queued workspace authority was revoked',
    });
    expect(message.queueEntryId).toBeUndefined();
    expect(message.toolCalls).toBeUndefined();
  });

  it('clears waiting when a queued Turn begins execution', () => {
    const message = reduceStreamEvent(queued, {
      event: 'snapshot',
      data: { status: 'running', attemptId: 'attempt-1' },
    });
    expect(message.queued).toBe(false);
    expect(message.queueEntryId).toBeUndefined();
    expect(message.loading).toBe(true);
  });

  it('preserves waiting while the authoritative snapshot is still queued', () => {
    const message = reduceStreamEvent(queued, {
      event: 'snapshot',
      data: { status: 'queued', eventCount: 0 },
    });
    expect(message.queued).toBe(true);
    expect(message.queueEntryId).toBe('queue-1');
    expect(message.terminalStatus).toBeUndefined();
  });
});
