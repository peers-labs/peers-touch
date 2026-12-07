import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const agentChatCache = vi.hoisted(() => ({
  getMessages: vi.fn(),
  syncConversation: vi.fn(),
  upsertMessage: vi.fn(),
}));

vi.mock('../storage/desktopAgentChatCache', () => ({
  getDesktopAgentChatCache: () => agentChatCache,
}));

import { api } from '../services/desktop_api';
import { toolRuntime } from '../runtimes/toolRuntime';
import { cachedMessageToChatMessage, useChatStore } from './chat';

const conversationId = 'conversation-1';
const turnId = 'turn-1';
const toolCallId = 'tool-call-1';

describe('recovered turn tool projection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    agentChatCache.syncConversation.mockResolvedValue([]);
    agentChatCache.getMessages.mockResolvedValue([]);
    vi.spyOn(api, 'exportAgentTurnDiagnostics').mockResolvedValue({
      replay: { toolCalls: [] },
    } as never);
    useChatStore.getState().reset();
    toolRuntime.reset();
    useChatStore.setState({ currentSessionKey: conversationId });
  });

  afterEach(() => {
    useChatStore.getState().reset();
    toolRuntime.reset();
    vi.restoreAllMocks();
  });

  it('projects an approval card for tool events delivered on the recovery replay stream', () => {
    // Turns admitted from the FIFO queue are driven by the recovery replay
    // stream; their approval requests must reach the tool projection exactly
    // like live stream events, otherwise the decision card never mounts.
    useChatStore.getState().applyRecoveredTurnEvent(
      conversationId,
      'agent-1',
      turnId,
      {
        event: 'tool_approval_required',
        data: {
          toolCallId,
          turnId,
          toolName: 'local_file_edit',
          approvalId: 'approval-1',
          decisionId: 'decision-1',
          decisionRevision: 1,
          approvalContext: 'Original permission context from the recovery stream',
        },
      },
    );

    const projection = toolRuntime.getProjection(toolCallId);
    expect(projection).toMatchObject({
      turnId,
      toolName: 'local_file_edit',
      status: 'approval_required',
      pending: true,
      approvalId: 'approval-1',
      approvalContext: 'Original permission context from the recovery stream',
    });
  });

  it('restores the bound approval explanation from the original chat cache', () => {
    const message = cachedMessageToChatMessage({
      messageId: 'original-assistant', conversationId, turnId, role: 'assistant',
      status: 'completed', content: '', seq: 2,
      createdAt: '2026-12-04T00:00:00Z', updatedAt: '2026-12-04T00:00:00Z',
      toolCallsJson: JSON.stringify([{ id: toolCallId, name: 'original-method',
        status: 'approval_required', approval_id: 'original-approval', decision_revision: '18446744073709551615',
        approval_context: 'Original cached permission explanation' }]),
    });
    expect(message.toolCalls?.[0]).toMatchObject({
      id: toolCallId, approvalId: 'original-approval', approvalContext: 'Original cached permission explanation',
      decisionRevision: '18446744073709551615',
    });
    toolRuntime.reduceToolCalls(message.toolCalls, { event: 'tool_call',
      data: { toolCallId, turnId, toolName: 'original-method' } });
    expect(toolRuntime.getProjection(toolCallId)?.approvalContext).toBe('Original cached permission explanation');
    expect(toolRuntime.getProjection(toolCallId)?.decisionRevision).toBe('18446744073709551615');
  });

  it('retains the original terminal error when another FIFO branch hides its terminal row', async () => {
    const typedError = {
      error: 'READY capability binding is stale or unavailable',
      error_type: 'INVALID_SOURCE_STATE', locale_key: '',
      terminal: true, retryable: false, details: {},
    };
    const leg = {
      messageId: 'original-tool-leg', conversationId, turnId, role: 'assistant',
      status: 'completed', content: '', seq: 2,
      createdAt: '2026-11-25T00:00:00Z', updatedAt: '2026-11-25T00:00:00Z',
      toolCallsJson: JSON.stringify([{ id: toolCallId, name: 'local_file_write' }]),
    };
    const successor = {
      ...leg, messageId: 'successor', turnId: 'successor-turn', seq: 12,
      content: 'Independent FIFO answer', toolCallsJson: undefined,
    };
    agentChatCache.syncConversation.mockResolvedValue([leg, successor]);
    const lastUpsert = () => agentChatCache.upsertMessage.mock.calls[
      agentChatCache.upsertMessage.mock.calls.length - 1
    ]?.[0];
    agentChatCache.getMessages.mockImplementation(async () => [
      lastUpsert() ?? leg, successor,
    ]);
    useChatStore.getState().applyRecoveredTurnEvent(conversationId, 'agent-1', turnId, {
      event: 'error', data: { turnId, conversationId, seq: 11, ...typedError },
    });
    await useChatStore.getState().reconcileRecoveredTurn(conversationId, turnId, {
      status: 'failed', reason: typedError.error, typedError,
    });
    const original = useChatStore.getState().messages.find((message) => message.turnId === turnId);
    expect(original).toMatchObject({
      id: leg.messageId, turnId, typedError, error: typedError.error,
      terminalStatus: 'failed', loading: false,
    });
    expect(original?.toolCalls?.[0].id).toBe(toolCallId);
    expect(JSON.parse(lastUpsert().errorJson)).toEqual(typedError);
    expect(useChatStore.getState().messages.find((message) => message.turnId === successor.turnId))
      .toMatchObject({ content: successor.content, terminalStatus: 'completed', typedError: undefined });
  });

  it('clears cached failure when the new attempt completes before history refresh catches up', async () => {
    const typedError = {
      error_type: 'RUNTIME_BINDING_STALE',
      locale_key: 'agent.errors.runtimeBindingStale',
      terminal: true, retryable: true, details: {},
    };
    const old = {
      messageId: 'original-assistant', conversationId, turnId, role: 'assistant',
      status: 'failed', content: 'new attempt code', seq: 2,
      createdAt: '2026-11-25T00:00:00Z', updatedAt: '2026-11-25T00:00:00Z',
      errorJson: JSON.stringify(typedError),
    };
    agentChatCache.syncConversation.mockResolvedValue([old]);
    agentChatCache.getMessages.mockImplementation(async () => [
      agentChatCache.upsertMessage.mock.lastCall?.[0] ?? old,
    ]);
    useChatStore.getState().applyRecoveredTurnEvent(conversationId, 'agent-1', turnId, {
      event: 'error', data: { turnId, conversationId, seq: 11, ...typedError },
    });
    useChatStore.getState().applyRecoveredTurnEvent(conversationId, 'agent-1', turnId, {
      event: 'done', data: { turnId, conversationId, seq: 17 },
    });
    await useChatStore.getState().reconcileRecoveredTurn(conversationId, turnId, {
      status: 'completed',
    });
    expect(agentChatCache.upsertMessage.mock.lastCall?.[0]).toMatchObject({
      messageId: old.messageId, status: 'completed', errorJson: '',
    });
    expect(useChatStore.getState().messages[0]).toMatchObject({
      id: old.messageId, turnId, content: old.content, terminalStatus: 'completed',
      error: undefined, typedError: undefined, resolution: null,
    });
  });
});
