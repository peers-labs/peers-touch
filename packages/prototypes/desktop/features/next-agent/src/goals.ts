import type { Task } from './state';
import { prototypeId } from './identity';

export type GoalDraft = { title: string; criteria: string; maxRounds: number; automatic: boolean };
export type Goal = GoalDraft & {
  id: string; status: 'active' | 'paused' | 'waiting' | 'blocked' | 'unknown' | 'complete';
  turnIds: string[]; processed: string[]; stalls: number; fingerprint?: string;
  completedVersion?: number; reason: string;
  history: { time: string; status: Goal['status']; reason: string; turnId?: string; version?: number }[];
};
export const goalLabels: Record<Goal['status'], string> = {
  active: '持续工作中', paused: '已暂停', waiting: '等你确认', blocked: '受阻', unknown: '结果未知', complete: '已达成',
};
export function goalProblem(d: GoalDraft): string | undefined {
  if (!d.title.trim() || !d.criteria.trim()) return '填写目标和可核查的完成条件。';
  if (!Number.isInteger(d.maxRounds) || d.maxRounds < 1 || d.maxRounds > 50) return '总轮数预算填写 1–50 的整数。';
}
export function goalEvent(g: Goal, status: Goal['status'], reason: string, t?: Task): Goal {
  return { ...g, status, reason, history: [...g.history, { time: new Date().toISOString(), status, reason,
    turnId: t?.currentTurnId, version: t?.version }] };
}
export function newGoal(d: GoalDraft): Goal {
  return goalEvent({ ...d, id: prototypeId(), status: 'paused', turnIds: [], processed: [], stalls: 0,
    reason: '', history: [] }, 'paused', '目标已保存，开始后在本任务继续；预算按新轮次计。');
}
export function syncGoal(t: Task): Task {
  const g = t.goal;
  if (!g) return t;
  if (g.status === 'complete') {
    return g.completedVersion === t.version && t.acceptedVersion === t.version && t.acceptance === g.criteria ? t
      : { ...t, goal: goalEvent({ ...g, completedVersion: undefined }, 'waiting', '成果或完成条件已改变，请检查并确认新版本。', t) };
  }
  const blocked = t.outcome === 'unknown' || t.failure?.delivery === 'unknown' ? ['unknown', '上次结果未知，先核对已有操作。']
    : t.archived ? ['paused', '任务已归档，持续工作暂停。']
      : t.phase === 'offline' || t.phase === 'reconcile' ? ['unknown', '连接变化，等待核对结果。']
        : t.phase === 'failed' ? ['blocked', t.failure?.detail ?? '本轮失败，修复后再继续目标。']
          : t.phase === 'paused' || t.phase === 'stopping' ? ['paused', '当前轮已暂停，目标和后续输入保留。'] : undefined;
  if (blocked && g.status === 'active') return { ...t, goal: goalEvent(g, blocked[0] as Goal['status'], blocked[1], t) };
  if (t.phase !== 'review' || !t.currentTurnId || !g.turnIds.includes(t.currentTurnId) || g.processed.includes(t.currentTurnId)) return t;
  const fingerprint = JSON.stringify(t.files?.map(f => [f.path, f.content]) ?? t.resultText ?? t.messages.slice(-1).map(m => m.text));
  const stalls = fingerprint === g.fingerprint ? g.stalls + 1 : 0;
  const next = { ...g, processed: [...g.processed, t.currentTurnId], fingerprint, stalls };
  const status = stalls >= 3 || g.turnIds.length >= g.maxRounds ? 'paused'
    : g.status !== 'active' ? g.status : g.automatic ? 'active' : 'waiting';
  return { ...t, goal: goalEvent(next, status, stalls >= 3 ? '连续 3 轮成果未变化，暂停并等待调整方向。'
    : g.turnIds.length >= g.maxRounds ? '轮数预算已用完。可以追加预算后继续，未自动判定达成。'
      : status === 'active' ? '本轮成果已回读，将在原上下文中继续；完成仍需检查确认。'
        : '本轮已回复，检查成果或继续下一轮。', t) };
}
