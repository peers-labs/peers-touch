import { describe, expect, it } from 'vitest';
import { create } from '@bufbuild/protobuf';
import { decodeAgentTurnFrame } from '../../services/gateways/agentRealtime';
import { projectAgentTurns } from './agentProjection';
import { ToolCallStatus, TurnDiagnosticReplaySchema } from '../../gen/proto/domain/agent/agent_pb';

const message = { messageId: 'user', conversationId: 'conversation', turnId: 'turn', role: 'user' as const,
  content: '请求', seq: 1, createdAt: '', updatedAt: '' };
const scope = { ptid: 'actor' };
const frame = (name: string, seq: number, body = {}, attemptId = 'attempt') =>
  decodeAgentTurnFrame(name, { conversationId: 'conversation', turnId: 'turn', attemptId, seq, ...body })!;
function view(toolName: string, args: unknown, output: unknown, qualified = true) {
  const result = qualified ? { toolName, callId: 'call', ok: true, output } : output;
  const events = [frame('tool_call', 1, { toolName, toolCallId: 'call', arguments: JSON.stringify(args) }),
    frame('tool_result', 2, { toolName, toolCallId: 'call', result: JSON.stringify(result) }),
    frame('snapshot', 2, { firstSequence: 1, eventCount: 2, status: 'completed' })];
  return projectAgentTurns([message], { turn: events }, scope)[0];
}
describe('Original bounded Mobile tool records', () => {
  it('joins a call with its exact original result once, retaining source IDs and complete raw events', () => {
    const turn = view('local_file_read', { path: 'a.md' }, { path: '/workspace/a.md', content: '原文', truncated: true });
    expect(turn.process).toHaveLength(1);
    expect(turn.process[0]).toMatchObject({ id: 'call', kind: 'file-read', path: '/workspace/a.md', content: '原文',
      source: { conversationId: 'conversation', turnId: 'turn', attemptId: 'attempt', toolCallId: 'call',
        sequence: '1', resultSequence: '2' } });
    expect(turn.process[0].truncation).toContain('有界片段');
  });
  it('uses original bounded diff and full counts without inventing whole-file before/after or parsing model prose', () => {
    const turn = view('local_file_edit', { path: 'a.md', old_string: 'old', new_string: 'new' },
      { path: '/workspace/a.md', unified_diff: '--- a\n+++ b\n@@ -1 +1 @@\n-old\n+new',
        diff_truncated: true, diff_stats: { added: 1500, deleted: 1400 } });
    expect(turn.process[0]).toMatchObject({ kind: 'file-write', diffStats: { added: 1500, deleted: 1400 } });
    expect(turn.process[0]).not.toHaveProperty('before');
    expect(turn.process[0]).not.toHaveProperty('after');
    expect(view('untrusted_tool', {}, { path: '/etc/a', content: 'not a file receipt' }).process[0].kind).toBe('tool');
  });
  it('preserves qualified command failure and stderr, refusing a foreign receipt identity', () => {
    const toolName = 'local_shell_exec';
    const result = { toolName, callId: 'call', ok: false,
      failure: { code: 'CLIENT_CAPABILITY_EXECUTION_FAILED', message: 'non-zero exit code' },
      output: { command: 'test', args: ['run'], cwd: '/workspace', exit_code: 7, stdout: 'partial', stderr: 'failure' } };
    const turn = view(toolName, { command: 'test', args: ['run'] }, result, false);
    expect(turn.process[0]).toMatchObject({ kind: 'shell', status: 'failed', exitCode: 7, reason: 'non-zero exit code',
      lines: [{ stream: 'stdout', text: 'partial' }, { stream: 'stderr', text: 'failure' }] });
    const foreign = view(toolName, { command: 'test' }, { ...result, callId: 'another' }, false);
    expect(foreign.process[0]).toMatchObject({ status: 'waiting', lines: [], reason: '原结果的调用身份不一致，请重新读取执行记录。' });
    expect(foreign.process[0]).not.toHaveProperty('exitCode', 7);
  });
  it('shows original browser observation and bounded terminal chunk without a screenshot URL or process completion claim', () => {
    const browser = view('browser_snapshot', { session_id: 'browser' },
      { session_id: 'browser', tab_id: 'tab', generation: 7, snapshot_ref: 'g7', url: 'https://example.org',
        text: '<script>model prose remains text</script>' }, false).process[0];
    expect(browser).toMatchObject({ kind: 'browser', sessionId: 'browser', tabId: 'tab', generation: '7', snapshotRef: 'g7' });
    expect(browser).not.toHaveProperty('href');
    const terminal = view('local_process_read', { session_id: 'terminal' }, {
      process_identity: { session_id: 'terminal' }, status: 'running',
      chunk_b64: btoa('partial output'), next_cursor: 14, exit_code: null, truncated: true,
    }).process[0];
    expect(terminal).toMatchObject({ kind: 'terminal', text: 'partial output', nextCursor: '14' });
    expect(terminal).not.toHaveProperty('exitCode', 0);
  });
  it('caps UTF-16 safely while leaving the accepted raw JSON envelope untouched', () => {
    const raw = 'a'.repeat(32_767) + '😀' + 'z'.repeat(1000);
    const events = [frame('tool_call', 1, { toolName: 'local_file_read', toolCallId: 'call', arguments: '{"path":"a"}' }),
      frame('tool_result', 2, { toolName: 'local_file_read', toolCallId: 'call',
        result: JSON.stringify({ toolName: 'local_file_read', callId: 'call', ok: true, output: { content: raw } }) }),
      frame('snapshot', 2, { firstSequence: 1, eventCount: 2, status: 'completed' })];
    const original = events[1].payload;
    const record = projectAgentTurns([message], { turn: events }, scope)[0].process[0];
    expect(record.kind === 'file-read' && record.content).toBe('a'.repeat(32_767));
    expect(record.truncation).toContain('有界片段');
    expect(events[1].payload).toBe(original);
    expect(events[1].payload.case === 'toolResult' && JSON.parse(events[1].payload.value.result).output.content).toBe(raw);
  });
  it('does not settle an unresolved call from the completed assistant or another attempt receipt', () => {
    const call = frame('tool_call', 1, { toolName: 'local_file_read', toolCallId: 'call', arguments: '{"path":"a"}' });
    const fence = frame('snapshot', 1, { firstSequence: 1, eventCount: 1, status: 'completed' });
    const foreign = frame('tool_result', 2, { toolName: 'local_file_read', toolCallId: 'call', result: 'foreign' }, 'other');
    const replay = create(TurnDiagnosticReplaySchema, { toolCalls: [{
      toolCallId: 'call', attemptId: 'other', status: ToolCallStatus.SUCCEEDED,
    }] });
    const record = projectAgentTurns([message], { turn: [call, fence, foreign] }, scope,
      undefined, { turn: { replay, sequence: 1n } })[0].process[0];
    expect(record).toMatchObject({ status: 'waiting', reason: '未取得这次调用的原执行结果。' });
    expect(record.source?.resultSequence).toBeUndefined();
  });
  it('retains an original browser refusal as a failed operation rather than a successful page action', () => {
    const record = view('browser_click', { session_id: 'browser', element_ref: 'g7-1' },
      { is_error: true, error_code: 'BROWSER_HUMAN_CONTROL_HELD', error: '原电脑用户持有控制权。' }, false).process[0];
    expect(record).toMatchObject({ kind: 'browser', status: 'failed', reason: '原电脑用户持有控制权。' });
    expect(record).not.toHaveProperty('text', 'a successful page');
  });
  it('keeps partial patch application on each original file rather than calling the whole batch successful', () => {
    const record = view('local_file_patch', {}, { ok: false, files: [
      { path: 'applied.md', status: 'applied', unified_diff: 'real applied diff', diff_stats: { added: 2, deleted: 1 } },
      { path: 'failed.md', status: 'failed', error: 'write failed', unified_diff: 'proposed diff' },
      { path: 'untouched.md', status: 'not_applied', unified_diff: 'not applied diff' },
    ] }).process[0];
    expect(record.kind === 'tool' && record.children).toMatchObject([
      { kind: 'file-write', path: 'applied.md', status: 'complete', diffStats: { added: 2, deleted: 1 } },
      { kind: 'file-write', path: 'failed.md', status: 'failed', reason: 'write failed' },
      { kind: 'file-write', path: 'untouched.md', status: 'stopped', reason: '原回执标记此文件未应用；这里的差异不是已生效内容。' },
    ]);
  });
});
