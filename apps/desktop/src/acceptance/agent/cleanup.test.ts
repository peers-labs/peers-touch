import { beforeEach, describe, expect, it, vi } from 'vitest';

import { api } from '../../services/desktop_api';
import { cancelWorkspaceReadFixtureTurns, runAcceptanceCleanupSteps } from './cleanup';

vi.mock('../../services/desktop_api', () => ({
  api: {
    listAgentConversations: vi.fn(), listAgentConversationMessages: vi.fn(),
    exportAgentTurnDiagnostics: vi.fn(), cancelAgentTurn: vi.fn(),
  },
}));

describe('runAcceptanceCleanupSteps', () => {
  it('runs every cleanup step and preserves failure order', async () => {
    const calls: string[] = [];
    const firstError = new Error('first failed');
    const thirdError = new Error('third failed');

    const failures = await runAcceptanceCleanupSteps([
      {
        name: 'first',
        run: vi.fn(async () => {
          calls.push('first');
          throw firstError;
        }),
      },
      {
        name: 'second',
        run: vi.fn(async () => {
          calls.push('second');
        }),
      },
      {
        name: 'third',
        run: vi.fn(async () => {
          calls.push('third');
          throw thirdError;
        }),
      },
    ]);

    expect(calls).toEqual(['first', 'second', 'third']);
    expect(failures).toEqual([
      { name: 'first', error: firstError },
      { name: 'third', error: thirdError },
    ]);
  });
});

describe('cancelWorkspaceReadFixtureTurns', () => {
  const agentId = 'owned-agent';
  const conversation = (id: string) => ({
    conversation_id: id, agent_id: agentId, status: 'active',
  });
  const cancelQueue = vi.fn();

  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(api.listAgentConversations).mockResolvedValue([
      conversation('parent'), conversation('child'),
    ] as Awaited<ReturnType<typeof api.listAgentConversations>>);
    vi.mocked(api.listAgentConversationMessages).mockImplementation(async (input) => ({
      ok: true, has_more: false, next_cursor: 1,
      messages: [{ turn_id: `${input.conversation_id}-turn` }],
    } as Awaited<ReturnType<typeof api.listAgentConversationMessages>>));
    vi.mocked(api.exportAgentTurnDiagnostics).mockImplementation(async (id) => ({
      replay: {
        agentId, conversationId: id.replace('-turn', ''), turnId: id,
        status: id === 'parent-turn' ? 12 : 7,
      },
    } as Awaited<ReturnType<typeof api.exportAgentTurnDiagnostics>>));
  });

  it('cancels the actual pending child when the selected parent already failed', async () => {
    const result = await cancelWorkspaceReadFixtureTurns(agentId, cancelQueue);
    expect(result).toEqual({ cancelled: true, turnIds: ['parent-turn', 'child-turn'] });
    expect(api.cancelAgentTurn).toHaveBeenCalledExactlyOnceWith('child-turn');
    expect(cancelQueue.mock.calls).toEqual([['parent'], ['child']]);
  });

  it('checks all message pages and never cancels a duplicate or terminal turn', async () => {
    vi.mocked(api.listAgentConversations).mockResolvedValue([
      conversation('child'),
    ] as Awaited<ReturnType<typeof api.listAgentConversations>>);
    vi.mocked(api.listAgentConversationMessages)
      .mockResolvedValueOnce({
        ok: true, has_more: true, next_cursor: 200, messages: [{ turn_id: 'child-turn' }],
      } as Awaited<ReturnType<typeof api.listAgentConversationMessages>>)
      .mockResolvedValueOnce({
        ok: true, has_more: false, next_cursor: 201, messages: [{ turn_id: 'child-turn' }],
      } as Awaited<ReturnType<typeof api.listAgentConversationMessages>>);
    await cancelWorkspaceReadFixtureTurns(agentId, cancelQueue);
    expect(api.listAgentConversationMessages).toHaveBeenLastCalledWith({
      conversation_id: 'child', after_seq: 200, limit: 200,
    });
    expect(api.cancelAgentTurn).toHaveBeenCalledExactlyOnceWith('child-turn');
  });

  it('retains queue cancellation and follows the next Conversation page', async () => {
    const nextPage = [conversation('parent')] as Awaited<ReturnType<typeof api.listAgentConversations>>;
    vi.mocked(api.listAgentConversations)
      .mockResolvedValueOnce(Array.from({ length: 100 }, (_, index) => ({
        ...conversation(`deleted-${index}`), status: 'deleted',
      })) as Awaited<ReturnType<typeof api.listAgentConversations>>)
      .mockResolvedValueOnce(nextPage);
    cancelQueue.mockResolvedValue({ queue_entry_id: 'original-entry' });
    const result = await cancelWorkspaceReadFixtureTurns(agentId, cancelQueue);
    expect(result.cancelled).toBe(true);
    expect(api.listAgentConversations).toHaveBeenLastCalledWith(agentId, { page: 2, pageSize: 100 });
    expect(api.cancelAgentTurn).not.toHaveBeenCalled();
  });

  it('rejects foreign Conversation or Turn ownership before cancellation', async () => {
    vi.mocked(api.listAgentConversations).mockResolvedValue([
      { ...conversation('foreign'), agent_id: 'another-agent' },
    ] as Awaited<ReturnType<typeof api.listAgentConversations>>);
    await expect(cancelWorkspaceReadFixtureTurns(agentId, cancelQueue)).rejects.toThrow('ConversationMismatch');
    expect(cancelQueue).not.toHaveBeenCalled();
    vi.mocked(api.listAgentConversations).mockResolvedValue([
      conversation('child'),
    ] as Awaited<ReturnType<typeof api.listAgentConversations>>);
    vi.mocked(api.exportAgentTurnDiagnostics).mockResolvedValue({
      replay: { agentId: 'another-agent', turnId: 'child-turn', conversationId: 'child', status: 7 },
    } as Awaited<ReturnType<typeof api.exportAgentTurnDiagnostics>>);
    await expect(cancelWorkspaceReadFixtureTurns(agentId, cancelQueue)).rejects.toThrow('TurnMismatch');
    expect(api.cancelAgentTurn).not.toHaveBeenCalled();
  });

  it('preserves cancellation failures and rejects a nonadvancing message cursor', async () => {
    vi.mocked(api.cancelAgentTurn).mockRejectedValue(new Error('original cancellation failed'));
    await expect(cancelWorkspaceReadFixtureTurns(agentId, cancelQueue)).rejects.toThrow('original cancellation failed');
    vi.mocked(api.listAgentConversationMessages).mockResolvedValue({
      ok: true, messages: [], has_more: true, next_cursor: 0,
    });
    await expect(cancelWorkspaceReadFixtureTurns(agentId, cancelQueue)).rejects.toThrow('CursorDidNotAdvance');
  });
});
