import { AgentTurnStatus } from '../../gen/proto/domain/agent/agent_pb';
import { api } from '../../services/desktop_api';

export interface AcceptanceCleanupStep {
  name: string;
  run: () => Promise<void>;
}

export interface AcceptanceCleanupFailure {
  name: string;
  error: unknown;
}

export async function runAcceptanceCleanupSteps(
  steps: readonly AcceptanceCleanupStep[],
): Promise<AcceptanceCleanupFailure[]> {
  const failures: AcceptanceCleanupFailure[] = [];
  for (const step of steps) {
    try {
      await step.run();
    } catch (error) {
      failures.push({ name: step.name, error });
    }
  }
  return failures;
}

/** Drain every original fixture Conversation, including delegated children. */
export async function cancelWorkspaceReadFixtureTurns(
  agentId: string,
  cancelQueuedTurns: (conversationId: string) => Promise<unknown>,
): Promise<{ cancelled: boolean; turnIds: string[] }> {
  const turnIds = new Set<string>();
  const terminal = new Set<AgentTurnStatus>([
    AgentTurnStatus.COMPLETED, AgentTurnStatus.FAILED, AgentTurnStatus.CANCELLED,
    AgentTurnStatus.INTERRUPTED, AgentTurnStatus.REJECTED,
  ]);
  let cancelled = false;
  for (let page = 1; ; page += 1) {
    const conversations = await api.listAgentConversations(agentId, { page, pageSize: 100 });
    for (const conversation of conversations) {
      if (conversation.agent_id !== agentId) {
        throw new Error('agent.acceptance.workspaceReadCleanupConversationMismatch');
      }
      if (conversation.status === 'deleted') continue;
      cancelled = Boolean(await cancelQueuedTurns(conversation.conversation_id)) || cancelled;
      let cursor = 0;
      for (;;) {
        const messages = await api.listAgentConversationMessages({
          conversation_id: conversation.conversation_id, after_seq: cursor, limit: 200,
        });
        for (const message of messages.messages) {
          if (!message.turn_id || turnIds.has(message.turn_id)) continue;
          const { replay } = await api.exportAgentTurnDiagnostics(message.turn_id);
          if (replay?.agentId !== agentId || replay.turnId !== message.turn_id
              || replay.conversationId !== conversation.conversation_id) {
            throw new Error('agent.acceptance.workspaceReadCleanupTurnMismatch');
          }
          turnIds.add(message.turn_id);
          if (!terminal.has(replay.status)) {
            await api.cancelAgentTurn(message.turn_id);
            cancelled = true;
          }
        }
        if (!messages.has_more) break;
        if (messages.next_cursor <= cursor) {
          throw new Error('agent.acceptance.workspaceReadCleanupCursorDidNotAdvance');
        }
        cursor = messages.next_cursor;
      }
    }
    if (conversations.length < 100) break;
  }
  return { cancelled, turnIds: [...turnIds] };
}
