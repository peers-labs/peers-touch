import { create } from '@bufbuild/protobuf';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { mergeAgentMessages, type CachedAgentMessage } from '@peers-touch/client-chat-core';
import { GetTurnAttributionsResponseSchema, RetryTurnResponseSchema } from '../gen/proto/domain/agent/agent_pb';
import { api, type AgentConversation, type Session } from '../services/desktop_api';
import { EVENT, eventBus } from '../kernel/events';
import { useSessionStore } from './session';
import * as agentCapabilityRuntime from '../runtimes/agentCapabilityRuntime';

const agentChatCache = vi.hoisted(() => ({
  clearConversation: vi.fn(),
  getMessages: vi.fn(),
  getTurnEvents: vi.fn(),
  listConversations: vi.fn(),
  refreshConversation: vi.fn(),
  syncConversation: vi.fn(),
  upsertMessage: vi.fn(),
}));

vi.mock('../storage/desktopAgentChatCache', () => ({
  getDesktopAgentChatCache: () => agentChatCache,
}));

import { useChatStore } from './chat';
import { createOperation, failOperation } from './streaming';

const conversationId = 'conversation-1';
const projectedSession: Session = {
  id: conversationId,
  key: conversationId,
  agent_name: 'agent-1',
  title: 'Projected title',
  message_count: 2,
  version: 4,
  created_at: '2026-09-16T00:00:00Z',
  updated_at: '2026-09-16T00:00:00Z',
};

function staleVersionError() {
  return Object.assign(new Error('Agent revision command rejected'), {
    details: {
      error_code: 'LIFECYCLE_STALE_VERSION',
      locale_key: 'agent.errors.lifecycleStaleVersion',
      retryable: 'true',
      terminal: 'true',
      resource_id: conversationId,
      expected_revision: '4',
      actual_revision: '5',
    },
  });
}

function installProjectedConversation(): void {
  useChatStore.getState().reset();
  useChatStore.setState({
    currentSessionKey: conversationId,
    sessions: [projectedSession],
    messages: [{
      id: 'assistant-1',
      role: 'assistant',
      content: 'projected answer',
      loading: false,
      timestamp: 1,
      turnId: 'turn-1',
      terminalStatus: 'completed',
    }],
  });
}

function expectCapturedStaleFailure(): void {
  expect(useChatStore.getState().revisionCommandFailure).toMatchObject({
    conversationId,
    resourceId: conversationId,
    expectedRevision: 4,
    actualRevision: 5,
    typedError: {
      error_type: 'LIFECYCLE_STALE_VERSION',
      locale_key: 'agent.errors.lifecycleStaleVersion',
    },
    resolution: {
      type: 'reloadLatest',
      label: 'agent.recovery.reloadLatest',
    },
  });
}

describe('chat lifecycle stale-version recovery', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    installProjectedConversation();
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
    useChatStore.getState().reset();
  });

  it('uses the viewed revision and captures stale failures for all revision commands', async () => {
    const getConversation = vi.spyOn(api, 'getAgentConversation')
      .mockRejectedValue(new Error('unexpected latest-version prefetch'));

    const regenerate = vi.spyOn(api, 'regenerateAgentTurn')
      .mockRejectedValueOnce(staleVersionError());
    await expect(
      useChatStore.getState().regenerateMessage('assistant-1'),
    ).resolves.toBeUndefined();
    expect(regenerate).toHaveBeenCalledWith(expect.objectContaining({
      expected_conversation_version: 4,
    }));
    expectCapturedStaleFailure();

    installProjectedConversation();
    const retry = vi.spyOn(api, 'retryAgentTurn')
      .mockRejectedValueOnce(staleVersionError());
    await expect(
      useChatStore.getState().retryMessage('assistant-1'),
    ).resolves.toBeUndefined();
    expect(retry).toHaveBeenCalledWith(expect.objectContaining({
      expected_conversation_version: 4,
      source_turn_id: 'turn-1',
    }));
    expectCapturedStaleFailure();

    installProjectedConversation();
    const branch = vi.spyOn(api, 'selectAgentActiveBranch')
      .mockRejectedValueOnce(staleVersionError());
    await expect(
      useChatStore.getState().branchFromMessage('assistant-1'),
    ).resolves.toBeUndefined();
    expect(branch).toHaveBeenCalledWith(expect.objectContaining({
      expected_conversation_version: 4,
    }));
    expectCapturedStaleFailure();

    installProjectedConversation();
    const tombstone = vi.spyOn(api, 'tombstoneAgentMessage')
      .mockRejectedValueOnce(staleVersionError());
    await expect(
      useChatStore.getState().deleteMessage('assistant-1'),
    ).resolves.toBeUndefined();
    expect(tombstone).toHaveBeenCalledWith(expect.objectContaining({
      expected_conversation_version: 4,
      destructive_confirmed: true,
    }));
    expectCapturedStaleFailure();

    installProjectedConversation();
    const edit = vi.spyOn(api, 'editAndResendAgentMessage')
      .mockRejectedValueOnce(staleVersionError());
    await expect(
      useChatStore.getState().editMessage('user-1', 'stale edit'),
    ).resolves.toBeUndefined();
    expect(edit).toHaveBeenCalledWith(expect.objectContaining({
      expected_conversation_version: 4,
      revised_content: 'stale edit',
    }));
    expectCapturedStaleFailure();

    expect(getConversation).not.toHaveBeenCalled();
  });

  it('pins the current owned Desktop capability session on original Turn retry', async () => {
    const resolveSession = vi.spyOn(agentCapabilityRuntime, 'resolvePinnedClientCapabilitySessionId')
      .mockReturnValue('current-owned-desktop-session');
    const retry = vi.spyOn(api, 'retryAgentTurn').mockRejectedValueOnce(staleVersionError());
    await useChatStore.getState().retryMessage('assistant-1');
    expect(resolveSession).toHaveBeenCalledOnce();
    expect(retry).toHaveBeenCalledWith(expect.objectContaining({
      conversation_id: conversationId,
      source_turn_id: 'turn-1',
      client_capability_session_id: 'current-owned-desktop-session',
    }));
  });

  it('reloads authoritative messages and revision without replaying the failed command', async () => {
    const edit = vi.spyOn(api, 'editAndResendAgentMessage')
      .mockRejectedValueOnce(staleVersionError());
    await useChatStore.getState().editMessage('user-1', 'stale edit');
    expectCapturedStaleFailure();

    const authoritativeConversation: AgentConversation = {
      conversation_id: conversationId,
      agent_id: 'agent-1',
      ptid: 'ptid:person:owner',
      title: 'Winner title',
      status: 'active',
      active_branch_message_id: 'assistant-winner',
      queued_turn_count: 0,
      version: 5,
      created_at: '2026-09-16T00:00:00Z',
      updated_at: '2026-09-16T00:01:00Z',
    };
    const authoritativeMessages: CachedAgentMessage[] = [{
      messageId: 'assistant-winner',
      conversationId,
      turnId: 'turn-winner',
      role: 'assistant',
      status: 'completed',
      content: 'winner answer',
      seq: 3,
      createdAt: '2026-09-16T00:01:00Z',
      updatedAt: '2026-09-16T00:01:00Z',
    }];
    vi.spyOn(api, 'getAgentConversation')
      .mockResolvedValue(authoritativeConversation);
    agentChatCache.refreshConversation.mockResolvedValue(authoritativeMessages);

    await expect(
      useChatStore.getState().reloadLatestRevision(conversationId),
    ).resolves.toBeUndefined();

    expect(edit).toHaveBeenCalledTimes(1);
    expect(agentChatCache.refreshConversation).toHaveBeenCalledWith(conversationId);
    expect(useChatStore.getState()).toMatchObject({
      revisionCommandFailure: null,
      revisionReloadingConversationId: null,
      messages: [expect.objectContaining({
        id: 'assistant-winner',
        content: 'winner answer',
        terminalStatus: 'completed',
      })],
    });
    expect(useChatStore.getState().sessions[0]).toMatchObject({
      key: conversationId,
      title: 'Winner title',
      version: 5,
    });
  });

  it('keeps the recovery notice when authoritative reload fails', async () => {
    vi.spyOn(api, 'editAndResendAgentMessage')
      .mockRejectedValueOnce(staleVersionError());
    await useChatStore.getState().editMessage('user-1', 'stale edit');

    vi.spyOn(api, 'getAgentConversation')
      .mockRejectedValueOnce(new Error('reload failed'));
    agentChatCache.refreshConversation.mockResolvedValue([]);

    await expect(
      useChatStore.getState().reloadLatestRevision(conversationId),
    ).rejects.toThrow('reload failed');

    expectCapturedStaleFailure();
    expect(useChatStore.getState().revisionReloadingConversationId).toBeNull();
  });

  it('replaces the prior failed snapshot when retry completes the original Turn', async () => {
    vi.useFakeTimers();
    const turnId = 'turn-1';
    const prompt = 'Continue the original topic';
    const user: CachedAgentMessage = {
      messageId: 'user-1',
      conversationId,
      turnId,
      role: 'user',
      status: 'completed',
      content: prompt,
      seq: 1,
      createdAt: projectedSession.created_at,
      updatedAt: projectedSession.updated_at,
    };
    const failed: CachedAgentMessage = {
      ...user,
      messageId: 'assistant-1',
      role: 'assistant',
      status: 'failed',
      content: '',
      seq: 2,
      reconciliationSource: 'station-snapshot',
      errorJson: JSON.stringify({
        error_type: 'RUNTIME_BINDING_STALE',
        locale_key: 'agent.errors.runtimeBindingStale',
        retryable: true,
        terminal: true,
        details: {},
      }),
    };
    const completed: CachedAgentMessage = {
      ...failed,
      status: 'completed',
      content: 'Recovered answer',
      reconciliationSource: undefined,
      errorJson: undefined,
      updatedAt: '2026-09-16T00:01:00Z',
    };
    let cached = [user, failed];
    agentChatCache.clearConversation.mockImplementation(async () => {
      cached = [];
    });
    agentChatCache.refreshConversation.mockImplementation(async () => {
      cached = mergeAgentMessages([user, completed], cached);
      return cached;
    });
    agentChatCache.syncConversation.mockImplementation(async () => cached);
    agentChatCache.getMessages.mockImplementation(async () => cached);
    agentChatCache.upsertMessage.mockImplementation(async (message: CachedAgentMessage) => {
      cached = mergeAgentMessages([message], cached);
    });
    vi.spyOn(api, 'getAgentTurnAttributions').mockResolvedValue({
      ...create(GetTurnAttributionsResponseSchema),
      attributions: [],
    });
    vi.spyOn(useChatStore.getState(), 'loadSessions').mockResolvedValue(undefined);
    const retry = vi.spyOn(api, 'retryAgentTurn').mockResolvedValue(create(RetryTurnResponseSchema, {
      turn: { turnId, status: 11 },
      attempt: { attemptId: 'retry-attempt' },
    }));
    const admission = vi.spyOn(eventBus, 'publish').mockImplementation(() => {});
    const operation = {
      ...failOperation(createOperation({
        sessionKey: conversationId,
        type: 'sendMessage',
        assistantMessageId: failed.messageId,
        abortController: new AbortController(),
      }), { message: 'agent.errors.runtimeBindingStale' }),
      turnId,
      conversationId,
    };
    useChatStore.setState({
      operations: { [conversationId]: operation },
      messages: [
        { id: user.messageId, role: 'user', content: prompt, turnId, timestamp: 1 },
        {
          id: failed.messageId,
          role: 'assistant',
          content: '',
          turnId,
          timestamp: 2,
          terminalStatus: 'failed',
          error: 'agent.errors.runtimeBindingStale',
        },
      ],
    });

    await useChatStore.getState().retryMessage(failed.messageId);

    expect(retry).toHaveBeenCalledTimes(1);
    expect(admission).toHaveBeenCalledWith(EVENT.AGENT_TURN_ADMITTED, {
      conversationId, agentId: 'agent-1', turnId, attemptId: 'retry-attempt',
    });
    expect(retry).toHaveBeenCalledWith(expect.objectContaining({
      conversation_id: conversationId,
      source_turn_id: turnId,
      expected_conversation_version: 4,
    }));
    expect(useChatStore.getState().messages).toEqual([
      expect.objectContaining({ id: user.messageId, turnId, content: prompt }),
      expect.objectContaining({
        id: failed.messageId,
        turnId,
        content: completed.content,
        terminalStatus: 'completed',
        loading: false,
        error: undefined,
        typedError: undefined,
      }),
    ]);
    expect(useChatStore.getState().operations[conversationId]).toMatchObject({
      id: operation.id,
      turnId,
      status: 'completed',
      runState: 'completed',
      error: undefined,
    });
    expect(cached.find((message) => message.messageId === failed.messageId)?.errorJson)
      .toBe('');
  });

  it('does not start a retry replay in a Session that replaced the command scope', async () => {
    const formerSession = useSessionStore.getState();
    const admission = vi.spyOn(eventBus, 'publish').mockImplementation(() => {});
    vi.spyOn(api, 'retryAgentTurn').mockImplementation(async () => {
      useSessionStore.setState({ sessionEpoch: formerSession.sessionEpoch + 1 });
      return create(RetryTurnResponseSchema, {
        turn: { turnId: 'turn-1' }, attempt: { attemptId: 'attempt-2' },
      });
    });
    try {
      await useChatStore.getState().retryMessage('assistant-1');
      expect(admission).not.toHaveBeenCalled();
      expect(agentChatCache.clearConversation).not.toHaveBeenCalled();
    } finally {
      useSessionStore.setState({ sessionEpoch: formerSession.sessionEpoch });
    }
  });
});
