import { create } from '@bufbuild/protobuf';
import { describe, expect, it } from 'vitest';

import { ToolCallStatus, TurnDiagnosticReplaySchema } from '../gen/proto/domain/agent/agent_pb';
import { SubmitToolApprovalDecisionRequestSchema } from '../gen/proto/domain/agent/agent_config_pb';
import { decodeAgentTurnFrame } from '../services/gateways/agentRealtime';
import { agentDecisionHash, readAgentDecisions, readAgentQuestion } from './agentDecisions';

const identity = { conversationId: 'c1', turnId: 't1', attemptId: 'attempt-1' };
const required = decodeAgentTurnFrame('tool_approval_required', {
  ...identity, seq: 2, toolCallId: 'call', approvalId: 'approval', toolName: 'ask_user',
  decisionRevision: '3', arguments: '{"prompt":"实际问题","choices":["选项"]}', expiresAt: '2026-12-08T00:00:00Z',
})!;

describe('Original Agent decision projection', () => {
  it('uses diagnostic ToolCall facts after a missed proposal and fences an old waiting event after a decision', () => {
    const replay = create(TurnDiagnosticReplaySchema, { ...identity, agentId: 'a1', toolCalls: [{
      toolCallId: 'call', attemptId: 'attempt-1', approvalId: 'approval', toolName: 'ask_user',
      decisionRevision: 3n, status: ToolCallStatus.WAITING_APPROVAL, redactedArguments: '{"prompt":"恢复的问题"}',
    }] });
    expect(readAgentDecisions('t1', 'attempt-1', [], { replay, sequence: 2n })[0])
      .toMatchObject({ status: 'waiting', revision: 3n, arguments: '{"prompt":"恢复的问题"}' });
    replay.toolCalls[0].status = ToolCallStatus.DENIED;
    replay.toolCalls[0].decisionRevision = 4n;
    expect(readAgentDecisions('t1', 'attempt-1', [required], { replay, sequence: 3n })[0].status).toBe('handled');
  });

  it('decodes a newer original decision and ignores decisions from retired attempts', () => {
    const decision = decodeAgentTurnFrame('tool_approval_decision', {
      ...identity, seq: 3, toolCallId: 'call', approvalId: 'approval', decisionId: 'decision', decisionRevision: 4,
    })!;
    expect(readAgentDecisions('t1', 'attempt-1', [required, decision])[0]).toMatchObject({ status: 'handled', revision: 4n });
    decision.attemptId = 'retired';
    expect(readAgentDecisions('t1', 'attempt-1', [required, decision])[0]).toMatchObject({
      status: 'waiting', expiresAt: Date.parse('2026-12-08T00:00:00Z'),
    });
  });

  it('retains the original question schema and marks browser return separately', () => {
    expect(readAgentQuestion('{"prompt":"实际问题","choices":["选项"]}')).toEqual({ prompt: '实际问题', choices: ['选项'], browser: false });
    expect(readAgentQuestion('{"prompt":"完成验证","browser":{"session_id":"s","tab_id":"t"}}')?.browser).toBe(true);
    expect(readAgentQuestion('{"prompt":"问题","choices":[null]}')).toBeUndefined();
    expect(readAgentQuestion('redacted invalid JSON')).toBeUndefined();
  });

  it('hashes the exact original revision answer and recovery tuple', async () => {
    const input = create(SubmitToolApprovalDecisionRequestSchema, {
      approvalId: 'approval', toolCallId: 'call', decisionId: 'decision', expectedRevision: 3n, approved: true,
      answer: '回答',
    });
    const first = await agentDecisionHash(input);
    // Independently computed from the original Station canonical bytes.
    expect(first).toBe('4a691ae9b2bff8db32e32b6e6a6aa7fa41fee80df9cad3f2fa98ed964388a415');
    input.answer = '另一回答';
    expect(await agentDecisionHash(input)).not.toBe(first);
    input.recovery = { $typeName: 'peers_touch.model.agent.v1.ToolApprovalRecoveryIntent', conversationId: 'c',
      turnId: 't', sourceAttemptId: 'a', expectedConversationVersion: 8n };
    expect(await agentDecisionHash(input)).not.toBe(first);
  });
});
