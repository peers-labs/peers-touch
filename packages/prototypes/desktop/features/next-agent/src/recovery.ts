import type { Phase, Task } from './state';

export type RunFailure = {
  kind: 'rate-limit' | 'network' | 'authentication' | 'context' | 'tool' | 'check';
  title: string; detail: string; delivery: 'not-executed' | 'executed' | 'unknown';
  resumePhase: Phase; attempt: number; maxAttempts: number; notBefore?: number; turnId?: string; compactionId?: string; toolCallId?: string;
};
export function simulatedFailure(t: Task, kind: RunFailure['kind']): RunFailure {
  const details = {
    'rate-limit': ['模型请求被限流', 'Provider 返回 429；两秒后可按原模型重试。已完成工具不会重放。'],
    network: ['模型连接中断', '响应流断开，先核对上次结果。无法确认执行结果时继续保持暂停。'],
    authentication: ['模型授权已失效', '请由 Dashboard 管理者恢复授权，或在本任务选择另一个已授权模型。'],
    context: ['上下文超过模型容量', '可压缩会话后重试，或选择更大上下文模型；原消息与资料保留。'],
    tool: ['工具执行失败', '请打开工具回执，修复连接或参数。当前轮已完成的操作和原输入保留。'],
    check: ['这版结果还需要修改', '规则检查未通过；已有成果和原条件保留。'],
  };
  return { kind, title: details[kind][0], detail: details[kind][1], delivery: kind === 'network' ? 'unknown' : kind === 'check' ? 'executed' : 'not-executed',
    resumePhase: t.phase === 'question' || t.phase === 'approval' ? t.phase : 'running', attempt: t.failure?.attempt ?? 0,
    maxAttempts: 10, notBefore: kind === 'rate-limit' ? Date.now() + 2000 : undefined, turnId: t.currentTurnId,
    compactionId: [...t.compactions].reverse().find(c => c.active)?.id, toolCallId: t.toolCalls[t.toolCalls.length - 1]?.id };
}
export function recoveryPrerequisite(t: Task): string | undefined {
  const f = t.failure;
  if (f?.kind === 'context' && !t.compactions.some(c => c.active && c.id !== f.compactionId)) return '先在会话管理压缩上下文，或换更大模型。';
  const last = t.toolCalls[t.toolCalls.length - 1];
  if (f?.kind === 'tool' && (!last || last.id === f.toolCallId || last.status !== 'success')) return '先打开工具，修复参数或连接并取得成功回执；原参数保留。';
  return undefined;
}
