import { timestampMs } from '@bufbuild/protobuf/wkt';

import { AgentTurnStatus, ToolCallStatus, type TurnDiagnosticReplay } from '../gen/proto/domain/agent/agent_pb';
import type { SubmitToolApprovalDecisionRequest } from '../gen/proto/domain/agent/agent_config_pb';
import type { TurnStreamEvent } from '../gen/proto/domain/agent/turn_stream_pb';

/** Read-only projection of original ToolCall facts and newer stream events. */
export interface AgentDecisionProjection {
  turnId: string;
  toolCallId: string;
  approvalId: string;
  revision: bigint;
  decisionId: string;
  toolName: string;
  arguments: string;
  status: 'waiting' | 'handled' | 'expired';
  expiresAt?: number;
  executionOwner?: string;
}

export interface AgentToolReadback {
  replay: TurnDiagnosticReplay;
  sequence: bigint;
}

export function readAgentDecisions(
  turnId: string, attemptId: string, events: readonly TurnStreamEvent[],
  readback?: AgentToolReadback,
): AgentDecisionProjection[] {
  if (readback && [AgentTurnStatus.COMPLETED, AgentTurnStatus.FAILED, AgentTurnStatus.CANCELLED,
    AgentTurnStatus.INTERRUPTED, AgentTurnStatus.REJECTED].includes(readback.replay.status)) return [];
  const calls = new Map<string, AgentDecisionProjection>();
  for (const fact of readback?.replay.toolCalls ?? []) {
    if (fact.attemptId !== attemptId || !fact.approvalId) continue;
    calls.set(fact.toolCallId, {
      turnId, toolCallId: fact.toolCallId, approvalId: fact.approvalId,
      revision: fact.decisionRevision, decisionId: fact.decisionId,
      toolName: fact.toolName, arguments: fact.redactedArguments,
      status: fact.status === ToolCallStatus.WAITING_APPROVAL ? 'waiting'
        : fact.status === ToolCallStatus.EXPIRED ? 'expired' : 'handled',
      executionOwner: fact.targetDeviceId || undefined,
    });
  }
  for (const event of events) {
    if (event.attemptId !== attemptId) continue;
    const payload = event.payload;
    if (payload.case === 'toolApprovalRequired') {
      const proposal = payload.value;
      const existing = calls.get(proposal.toolCallId);
      if (existing && (existing.status !== 'waiting' || existing.revision > proposal.decisionRevision)) continue;
      if (existing && readback && event.sequence <= readback.sequence) {
        // Preserve the diagnostic state, but recover metadata from its exact event.
        if (proposal.approvalId === existing.approvalId && proposal.decisionRevision === existing.revision) {
          existing.arguments ||= proposal.arguments;
          existing.expiresAt = proposal.expiresAt ? timestampMs(proposal.expiresAt) : undefined;
        }
        continue;
      }
      calls.set(proposal.toolCallId, {
        turnId, toolCallId: proposal.toolCallId, approvalId: proposal.approvalId,
        revision: proposal.decisionRevision, decisionId: proposal.decisionId,
        toolName: proposal.toolName, arguments: proposal.arguments, status: 'waiting',
        expiresAt: proposal.expiresAt ? timestampMs(proposal.expiresAt) : undefined,
      });
    } else if (payload.case === 'toolApprovalDecision') {
      const decision = payload.value;
      const existing = calls.get(decision.toolCallId);
      if (existing?.approvalId === decision.approvalId && decision.decisionRevision >= existing.revision) {
        existing.status = 'handled'; existing.revision = decision.decisionRevision;
        existing.decisionId = decision.decisionId;
      }
    } else if (payload.case === 'toolResult') {
      const existing = calls.get(payload.value.toolCallId);
      if (existing) existing.status = 'handled';
    }
  }
  return [...calls.values()];
}

/** The original ask_user contract; malformed or browser questions cannot be answered as text. */
export function readAgentQuestion(argumentsJson: string): { prompt: string; choices: string[]; browser: boolean } | undefined {
  try {
    const value: unknown = JSON.parse(argumentsJson);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return;
    const question = value as Record<string, unknown>;
    if (typeof question.prompt !== 'string' || !question.prompt.trim()) return;
    if (question.choices !== undefined && (!Array.isArray(question.choices) || question.choices.length > 12
      || question.choices.some(choice => typeof choice !== 'string'))) return;
    return { prompt: question.prompt, choices: (question.choices ?? []) as string[],
      browser: question.browser !== undefined && question.browser !== null };
  } catch { return; }
}

export async function agentDecisionHash(request: SubmitToolApprovalDecisionRequest): Promise<string> {
  const fields = [request.approvalId, request.toolCallId, request.decisionId, request.expectedRevision.toString(),
    String(request.approved)];
  if (request.answer) fields.push(request.answer);
  if (request.recovery) fields.push('recovery', request.recovery.conversationId, request.recovery.turnId,
    request.recovery.sourceAttemptId, request.recovery.expectedConversationVersion.toString());
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(fields.join('\0')));
  return [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}
