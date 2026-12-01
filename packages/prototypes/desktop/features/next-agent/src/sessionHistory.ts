import type { ContextWindow, Task } from './state';

export function contextWindow(t: Task): ContextWindow {
  const summary = [...t.compactions].reverse().find(c => c.active);
  const messages = t.messages.filter(m => !summary?.coveredMessageIds.includes(m.id));
  return { summary: summary?.text, messageIds: messages.map(m => m.id),
    estimatedTokens: Math.ceil((messages.map(m => m.text).join('\n').length + (summary?.text.length ?? 0)) / 2) };
}

// Records stay immutable once a turn ends. Editing role defaults, sources or
// later artifacts must never relabel the configuration used by an old reply.
export function recordTurn(t: Task): Task {
  if (!t.currentTurnId) return t;
  return { ...t, turns: t.turns.map(turn => turn.id !== t.currentTurnId || turn.endedAt ? turn : {
      ...turn, phase: t.phase, activities: [...t.activities], sources: structuredClone(t.runSources),
      result: t.resultText, files: t.progress >= 3 ? structuredClone(t.files) : undefined, version: t.version,
      endedAt: t.phase === 'review' ? new Date().toISOString() : undefined,
    }) };
}

export function summaryDraft(t: Task): string {
  const previous = [...t.compactions].reverse().find(c => c.active);
  const uncovered = t.messages.filter(m => !previous?.coveredMessageIds.includes(m.id));
  return [previous?.text, `任务：${t.title}`, ...uncovered.map(m =>
    `${m.role === 'user' ? '用户' : m.role === 'agent' ? '助手' : '回执'}：${m.text.slice(0, 260)}`),
    t.resultText ? `当前成果：v${t.version}。原文在会话与成果历史中保留。` : '',
    '继续时保留目标、约束、未完成项与来源；摘要需要你核对。'].filter(Boolean).join('\n\n');
}

export function sessionPackage(t: Task): string {
  return JSON.stringify({ format: 'peers-prototype-session', version: 1, simulation: true, task: t }, null, 2);
}
