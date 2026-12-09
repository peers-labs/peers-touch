import type { TurnReadingRecord } from '@peers-touch/client-chat-core';
import type { MobileAgentProcessRecord } from '@peers-touch/ui-composite';
import { ToolCallStatus } from '../../gen/proto/domain/agent/agent_pb';
import type { TurnStreamEvent } from '../../gen/proto/domain/agent/turn_stream_pb';
import type { AgentToolReadback } from '../../runtimes/agentDecisions';

type ObjectValue = Record<string, unknown>;
type ToolRow = TurnReadingRecord['rows'][number] & { kind: 'tool_call' | 'tool_result' };
const object = (value: unknown): ObjectValue | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as ObjectValue : undefined;
const string = (value: unknown) => typeof value === 'string' ? value : undefined;
const integer = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) ? value : undefined;
const counter = (value: unknown) => typeof value === 'string' && /^\d{1,20}$/.test(value) ? value
  : integer(value) !== undefined && (value as number) >= 0 ? String(value) : undefined;
const parse = (value: string | undefined): ObjectValue | undefined => {
  if (!value || value.length > 1024 * 1024) return undefined;
  try { return object(JSON.parse(value)); } catch { return undefined; }
};
const bounded = (value: string, limit = 32_768): string => {
  const end = value.charCodeAt(limit - 1);
  return value.length <= limit ? value : value.slice(0, end >= 0xd800 && end <= 0xdbff ? limit - 1 : limit);
};
const labels: Record<string, string> = {
  local_file_read: '读取文件', local_file_write: '写入文件', local_file_edit: '修改文件', local_file_patch: '应用文件差异',
  local_shell_exec: '执行命令', local_shell_safe: '执行命令',
  browser_navigate: '打开网页', browser_snapshot: '读取网页快照', browser_screenshot: '截取网页',
  browser_click: '点击网页元素', browser_fill: '填写网页', browser_submit: '提交网页表单',
  local_process_start: '启动终端进程', local_process_read: '读取终端输出',
  local_process_wait: '等候终端进程', local_process_stop: '停止终端进程',
};

/** Reads only rows admitted by the shared ordered reader. Raw envelopes remain
 * untouched in the original cache; this module cannot invoke a tool or infer a
 * resource from model prose. A call and its receipt share one original row. */
export function projectAgentProcess(
  row: ToolRow, reading: TurnReadingRecord, events: readonly TurnStreamEvent[],
  readback?: AgentToolReadback,
): MobileAgentProcessRecord | undefined {
  const event = events.find(item => item.sequence === BigInt(row.sequence)
    && item.sourceEventType === row.kind && item.sourcePayload?.toolCallId === row.callId
    && item.sourcePayload?.toolName === row.toolName);
  if (!event) return undefined;
  const sameCall = (item: TurnStreamEvent) => item.conversationId === event.conversationId
    && item.turnId === event.turnId && item.attemptId === event.attemptId
    && item.sourcePayload?.toolCallId === row.callId && item.sourcePayload?.toolName === row.toolName;
  const call = reading.rows.find(item => item.kind === 'tool_call' && item.callId === row.callId
    && item.toolName === row.toolName && events.some(source => source.sequence === BigInt(item.sequence) && sameCall(source)));
  if (row.kind === 'tool_result' && call && call.sequence < row.sequence) return undefined;
  const receiptRow = reading.rows.find(item => item.kind === 'tool_result' && item.callId === row.callId
    && item.toolName === row.toolName && item.sequence > row.sequence
    && events.some(source => source.sequence === BigInt(item.sequence) && sameCall(source)));
  const receipt = row.kind === 'tool_result' ? event
    : receiptRow ? events.find(item => item.sequence === BigInt(receiptRow.sequence) && sameCall(item)) : undefined;
  const argumentsText = event.payload.case === 'toolCall' ? event.payload.value.arguments : undefined;
  const resultText = receipt?.payload.case === 'toolResult' ? receipt.payload.value.result : undefined;
  const args = parse(argumentsText);
  const envelope = parse(resultText);
  // Only a qualified builtin envelope supplies execution facts.
  const qualified = !!envelope && envelope.toolName === row.toolName && envelope.callId === row.callId;
  const identityMismatch = !!envelope && ('toolName' in envelope || 'callId' in envelope) && !qualified;
  const browserFailure = row.toolName.startsWith('browser_') && !!labels[row.toolName]
    && envelope?.is_error === true && typeof envelope.error_code === 'string' && envelope.error_code.startsWith('BROWSER_');
  const output = qualified ? object(envelope.output) : undefined;
  const diagnostic = readback?.replay.toolCalls.find(item => item.toolCallId === row.callId && item.attemptId === event.attemptId);
  const status: MobileAgentProcessRecord['status'] = diagnostic?.status === ToolCallStatus.FAILED ? 'failed'
    : diagnostic?.status === ToolCallStatus.DENIED ? 'stopped'
      : qualified && (envelope.ok === false || output?.ok === false) ? 'failed'
        : browserFailure ? 'failed'
          : identityMismatch ? 'waiting'
          : receipt ? 'complete'
          : diagnostic?.status === ToolCallStatus.RUNNING ? 'running'
            : diagnostic?.status === ToolCallStatus.SUCCEEDED ? 'complete'
              : diagnostic?.status === ToolCallStatus.WAITING_APPROVAL ? 'waiting'
                : 'waiting';
  let clipped = false;
  const text = (value: unknown) => {
    const raw = string(value);
    if (raw === undefined) return undefined;
    clipped ||= raw.length > 32_768;
    return bounded(raw);
  };
  const failure = qualified && envelope.ok === false ? object(envelope.failure) : undefined;
  const base = {
    id: row.kind === 'tool_call' ? row.callId : `${row.callId}:result:${row.sequence}`,
    title: labels[row.toolName] ?? row.toolName, status,
    source: { conversationId: event.conversationId, turnId: event.turnId, attemptId: event.attemptId,
      toolCallId: row.callId, sequence: event.sequence.toString(), resultSequence: receipt?.sequence.toString() },
    durationMs: qualified && integer(envelope.durationMs) !== undefined && (envelope.durationMs as number) >= 0
      ? integer(envelope.durationMs) : undefined,
    reason: identityMismatch ? '原结果的调用身份不一致，请重新读取执行记录。'
      : text(failure?.message) || (browserFailure ? text(envelope?.error) : undefined)
        || (!receipt && reading.terminal ? '未取得这次调用的原执行结果。' : undefined),
  };
  const finish = (record: MobileAgentProcessRecord, ownerTruncated = false) => ({
    ...record, truncation: clipped || ownerTruncated ? '这里只显示已记录的有界片段，完整内容请查看本轮成果。' : undefined,
  });
  if (row.kind === 'tool_call' && row.toolName === 'local_file_read' && string(args?.path)) {
    return finish({ ...base, kind: 'file-read', path: text(output?.path) ?? text(args?.path)!,
      content: text(output?.content), reason: base.reason || (output?.exists === false ? '原文件不存在。' : undefined) },
    output?.truncated === true);
  }
  if (row.kind === 'tool_call' && ['local_file_write', 'local_file_edit'].includes(row.toolName) && string(args?.path)) {
    const stats = object(output?.diff_stats), added = integer(stats?.added), deleted = integer(stats?.deleted);
    return finish({ ...base, kind: 'file-write', path: text(output?.path) ?? text(args?.path)!,
      unifiedDiff: text(output?.unified_diff),
      diffStats: added !== undefined && deleted !== undefined && added >= 0 && deleted >= 0 ? { added, deleted } : undefined },
    output?.diff_truncated === true);
  }
  if (row.kind === 'tool_call' && row.toolName === 'local_file_patch' && Array.isArray(output?.files)
    && output.files.length <= 20) {
    const files = output.files.map(object);
    if (files.every(file => file && typeof file.path === 'string'
      && ['applied', 'failed', 'not_applied'].includes(String(file.status)))) {
      const children: MobileAgentProcessRecord[] = files.map((file, index) => {
        const stats = object(file!.diff_stats), added = integer(stats?.added), deleted = integer(stats?.deleted);
        return finish({ ...base, id: `${row.callId}:file:${index}`, kind: 'file-write', path: text(file!.path)!,
          title: text(file!.path)!, status: file!.status === 'applied' ? 'complete' : file!.status === 'failed' ? 'failed' : 'stopped',
          unifiedDiff: text(file!.unified_diff),
          diffStats: added !== undefined && deleted !== undefined && added >= 0 && deleted >= 0 ? { added, deleted } : undefined,
          reason: file!.status === 'applied' ? undefined : file!.status === 'not_applied'
            ? '原回执标记此文件未应用；这里的差异不是已生效内容。' : text(file!.error) || base.reason,
        }, file!.diff_truncated === true);
      });
      return finish({ ...base, kind: 'tool', name: row.toolName, arguments: text(argumentsText), children,
        result: `原回执包含 ${children.length} 个文件，${children.filter(file => file.status === 'complete').length} 个已应用。逐项查看原差异与状态。` });
    }
  }
  if (row.kind === 'tool_call' && row.toolName === 'local_shell_exec' && string(args?.command)) {
    const rawArgs = Array.isArray(args?.args) && args.args.every(item => typeof item === 'string') ? args.args : [];
    const command = text(output?.command) ?? text(args?.command)!;
    const lines: Extract<MobileAgentProcessRecord, { kind: 'shell' }>['lines'] = [];
    for (const stream of ['stdout', 'stderr'] as const) {
      const content = text(output?.[stream]);
      if (content !== undefined) lines.push({ id: `${row.callId}:${stream}`, stream, text: content });
    }
    return finish({ ...base, kind: 'shell', command: bounded([command, ...rawArgs.map(item => JSON.stringify(item))].join(' ')),
      cwd: text(output?.cwd) ?? text(args?.cwd), lines, exitCode: integer(output?.exit_code) },
    output?.stdout_truncated === true || output?.stderr_truncated === true);
  }
  if (row.kind === 'tool_call' && row.toolName.startsWith('browser_') && labels[row.toolName]) {
    // Browser observations are already scoped by the original signed dispatch.
    const sessionId = string(envelope?.session_id) ?? string(args?.session_id);
    if (sessionId) return finish({ ...base, kind: 'browser', sessionId: text(sessionId)!,
      tabId: text(envelope?.tab_id) ?? text(args?.tab_id), url: text(envelope?.url) ?? text(args?.url),
      pageTitle: text(envelope?.title), generation: counter(envelope?.generation),
      snapshotRef: text(envelope?.snapshot_ref), text: text(envelope?.text), lease: text(envelope?.lease),
      reason: base.reason || text(envelope?.message) || '页面快照来自原执行记录。接管浏览器需回到原电脑。' },
    envelope?.truncated === true);
  }
  if (row.kind === 'tool_call' && row.toolName.startsWith('local_process_') && labels[row.toolName]) {
    const identity = object(output?.process_identity);
    const sessionId = string(identity?.session_id) ?? string(args?.session_id);
    if (sessionId) {
      let content: string | undefined;
      const chunk = string(output?.chunk_b64);
      if (chunk && chunk.length <= 90_000 && /^[A-Za-z0-9+/]*={0,2}$/.test(chunk)) {
        try { content = new TextDecoder().decode(Uint8Array.from(atob(chunk), char => char.charCodeAt(0))); } catch { /* no fabricated output */ }
      }
      return finish({ ...base, kind: 'terminal', sessionId: text(sessionId)!,
        text: text(content), nextCursor: counter(output?.next_cursor), exitCode: integer(output?.exit_code),
        reason: base.reason || '这是原终端调用的输出快照。实时输出保留在原执行端，手机不执行通用 shell。' },
      output?.truncated === true);
    }
  }
  return finish({ ...base, kind: 'tool', name: row.toolName, arguments: text(argumentsText), result: text(resultText) });
}
