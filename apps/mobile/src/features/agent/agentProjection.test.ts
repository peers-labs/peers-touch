import { describe, expect, it } from 'vitest';
import { decodeAgentTurnFrame } from '../../services/gateways/agentRealtime';
import { projectAgentTurns } from './agentProjection';
import { create } from '@bufbuild/protobuf';
import { ToolCallStatus, TurnDiagnosticReplaySchema } from '../../gen/proto/domain/agent/agent_pb';
import { AgentDraftPayloadSchema } from '../../gen/proto/domain/mobile/reliability_pb';

const scope = { ptid: 'actor' };
const message = { messageId: 'u1', conversationId: 'c1', turnId: 't1', content: '请求',
  role: 'user' as const, seq: 1, createdAt: '', updatedAt: '' };

describe('Mobile Agent authoritative presentation', () => {
  it('locates each original request, intermediate assistant and final assistant without reusing the first answer ID', () => {
    const intermediate = { ...message, messageId: 'middle', role: 'assistant' as const, seq: 2, content: '过程',
      status: 'completed' };
    const final = { ...intermediate, messageId: 'final', seq: 4, content: '不能用缓存正文替代事件' };
    const events = [
      decodeAgentTurnFrame('text', { turnId: 't1', conversationId: 'c1', attemptId: 'a1', seq: 1,
        messageId: 'middle', text: '原过程' })!,
      decodeAgentTurnFrame('tool_call', { turnId: 't1', conversationId: 'c1', attemptId: 'a1', seq: 2,
        toolName: 'read', toolCallId: 'call' })!,
      decodeAgentTurnFrame('tool_result', { turnId: 't1', conversationId: 'c1', attemptId: 'a1', seq: 3,
        toolName: 'read', toolCallId: 'call', result: '原结果' })!,
      decodeAgentTurnFrame('text', { turnId: 't1', conversationId: 'c1', attemptId: 'a1', seq: 4,
        messageId: 'final', text: '原最终回答' })!,
      decodeAgentTurnFrame('snapshot', { turnId: 't1', conversationId: 'c1', attemptId: 'a1', seq: 4,
        firstSequence: 1, eventCount: 4, status: 'completed' })!,
    ];
    const [turn] = projectAgentTurns([message, intermediate, final], { t1: events }, scope);
    expect(turn).toMatchObject({ id: 't1', requestMessageId: 'u1', answerMessageId: 'final', output: '原最终回答' });
    expect(turn.process[0]).toMatchObject({ kind: 'note', messageId: 'middle', text: '原过程' });
    const [orphan] = projectAgentTurns([final], { t1: events }, scope);
    expect(orphan).toMatchObject({ id: 't1', request: '', requestMessageId: undefined, answerMessageId: 'final' });
    const hidden = projectAgentTurns([message, final], { t1: events }, scope)[0];
    expect(hidden.process[0].messageId).toBeUndefined();
    const unbound = events.map(event => decodeAgentTurnFrame(event.sourceEventType,
      { ...event.sourcePayload, messageId: '' })!);
    expect(projectAgentTurns([message, intermediate, final], { t1: unbound }, scope)[0].answerMessageId).toBeUndefined();
  });

  it('renders original eventless messages without a synthetic Turn or mutation actions', () => {
    const user = { ...message, turnId: '', messageId: 'old-user', seq: 1 };
    const assistant = { ...user, messageId: 'old-assistant', seq: 2, role: 'assistant' as const, content: '旧正文',
      status: 'completed' };
    expect(projectAgentTurns([user, assistant], {}, scope)).toMatchObject([
      { id: 'old-user', messageOnly: true, requestMessageId: 'old-user', request: '请求', output: '' },
      { id: 'old-assistant', messageOnly: true, answerMessageId: 'old-assistant', request: '', output: '旧正文' },
    ]);
  });

  it('keeps late original activity read-only and leaves the final answer intact', () => {
    const identity = { turnId: 't1', conversationId: 'c1', attemptId: 'a1' };
    const activity = { id: 'native-item', kind: 'file_change', title: '原文件操作', detail: '来自原执行端' };
    const events = [
      decodeAgentTurnFrame('external_activity', { ...identity, seq: 1,
        result: JSON.stringify({ ...activity, status: 'running' }) })!,
      decodeAgentTurnFrame('text', { ...identity, seq: 2, messageId: 'a2', text: '原回答' })!,
      decodeAgentTurnFrame('external_activity', { ...identity, seq: 3,
        error: 'native_output_capture_pending',
        result: JSON.stringify({ ...activity, status: 'completed', native_item: { outputs: [{}] } }) })!,
      decodeAgentTurnFrame('snapshot', { ...identity, seq: 3, firstSequence: 1, eventCount: 3, status: 'completed' })!,
    ];
    const answer = { ...message, messageId: 'a2', role: 'assistant' as const, status: 'completed', seq: 2 };
    const [turn] = projectAgentTurns([message, answer], { t1: events }, scope);
    expect(turn).toMatchObject({ output: '原回答', answerMessageId: 'a2', phase: 'complete' });
    expect(turn.process).toEqual([{ id: 'activity:a1:1', kind: 'note', title: '原文件操作',
      text: '原文件操作\n来自原执行端', status: 'complete',
      truncation: '部分文件尚未回收，原回答和执行状态仍然保留。' }]);
  });

  it('shows the original recovered question with only its bound answer draft and removes an externally handled approval', () => {
    const progress = decodeAgentTurnFrame('progress', { conversationId: 'c1', turnId: 't1', attemptId: 'a1', seq: 1, stage: 'started' })!;
    const fence = decodeAgentTurnFrame('snapshot', { conversationId: 'c1', turnId: 't1', attemptId: 'a1', seq: 1,
      firstSequence: 1, eventCount: 1, status: 'waiting_local_tool' })!;
    const replay = create(TurnDiagnosticReplaySchema, { turnId: 't1', conversationId: 'c1', agentId: 'agent-1', toolCalls: [{
      toolCallId: 'call-1', approvalId: 'approval-1', attemptId: 'a1', decisionRevision: 3n,
      toolName: 'ask_user', status: ToolCallStatus.WAITING_APPROVAL, redactedArguments: '{"prompt":"要使用哪份术语表？","choices":["词表 A","词表 B"]}',
    }] });
    const drafts = create(AgentDraftPayloadSchema, { decisionDrafts: [
      { turnId: 't1', toolCallId: 'call-1', approvalId: 'approval-1', decisionRevision: 2n, answer: '旧版本草稿' },
      { turnId: 't1', toolCallId: 'call-1', approvalId: 'approval-1', decisionRevision: 3n, answer: '词表 B' },
    ] });
    expect(projectAgentTurns([message], { t1: [progress, fence] }, scope, undefined, { t1: { replay, sequence: 1n } }, drafts)[0])
      .toMatchObject({ phase: 'clarification', question: { prompt: '要使用哪份术语表？', draft: '词表 B', choices: ['词表 A', '词表 B'] } });
    replay.toolCalls[0].status = ToolCallStatus.DENIED; replay.toolCalls[0].decisionRevision = 4n;
    expect(projectAgentTurns([message], { t1: [progress, fence] }, scope, undefined, { t1: { replay, sequence: 1n } }, drafts)[0])
      .toMatchObject({ phase: 'running', question: undefined });
  });
  it('reads a verified original answer without appending flattened snapshot content', () => {
    const event = decodeAgentTurnFrame('text', {
      turnId: 't1', conversationId: 'c1', attemptId: 'a1', seq: 2, text: '真实回答',
    })!;
    const snapshot = decodeAgentTurnFrame('snapshot', {
      turnId: 't1', conversationId: 'c1', attemptId: 'a1', seq: 2, firstSequence: 2, eventCount: 1,
      status: 'completed', text: '不可替换原文',
    })!;
    expect(projectAgentTurns([message], { t1: [event, snapshot] }, scope)[0])
      .toMatchObject({ id: 't1', output: '真实回答', phase: 'complete' });
  });

  it('does not turn incomplete history into a flattened answer', () => {
    const event = decodeAgentTurnFrame('snapshot', {
      turnId: 't1', conversationId: 'c1', attemptId: 'a1', seq: 3, firstSequence: 1, eventCount: 3,
      text: '未校验内容', status: 'cancelled',
    })!;
    expect(projectAgentTurns([message], { t1: [event] }, scope)[0])
      .toMatchObject({ output: '', unavailableReason: '执行记录不完整，请重新连接以恢复。' });
  });

  it('only permits an explained legacy answer after an eventless unbound fence', () => {
    const event = decodeAgentTurnFrame('snapshot', {
      turnId: 't1', conversationId: 'c1', seq: 0, firstSequence: 0, eventCount: 0, status: 'completed',
    })!;
    const assistant = { ...message, messageId: 'a1', role: 'assistant' as const, content: '旧回答', status: 'completed' as const };
    expect(projectAgentTurns([message, assistant], { t1: [event] }, scope)[0])
      .toMatchObject({ output: '旧回答', unavailableReason: '此旧记录没有执行事件，仅显示已保存的回答。' });
    expect(projectAgentTurns([message, assistant], {}, scope)[0].output).toBe('');
  });

  it('rejects raw events whose sequence already lost precision', () => {
    expect(() => decodeAgentTurnFrame('text', { seq: 9007199254740993 })).toThrow('lossyEventSequence');
  });
});
