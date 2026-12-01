import { prototypeId } from './identity';
import type { Task } from './state';

export type QuestionField = {
  key: string; title: string; description?: string; type: 'text' | 'number' | 'single' | 'multi';
  options?: { value: string; label: string }[]; required?: boolean; minimum?: number; maximum?: number;
  custom?: boolean;
};
export type QuestionRequest = {
  id: string; title: string; purpose: 'brief' | 'code' | 'custom'; fields: QuestionField[];
  values: Record<string, string | string[]>; errors: Record<string, string>; status: 'pending' | 'answered' | 'cancelled';
  turnId?: string; resumePhase: Task['phase']; cancelMessage?: string;
};
export function questionsFor(t: Task): QuestionRequest {
  return { id: prototypeId(), title: t.kind === 'writing' ? '这次读书会，按什么安排？' : '补充复现与回归要求',
    purpose: t.kind === 'writing' ? 'brief' : 'code', status: 'pending', turnId: t.currentTurnId, errors: {}, resumePhase: 'running',
    fields: t.kind === 'writing' ? [
      { key: 'people', title: '参与人数', type: 'number', required: true, minimum: 2, maximum: 100 },
      { key: 'budget', title: '预算上限', type: 'number', required: true, minimum: 0, maximum: 100000 },
      { key: 'minutes', title: '总时长', type: 'number', required: true, minimum: 30, maximum: 480 },
      { key: 'style', title: '交流方式', type: 'single', required: true, options: [{ value: 'discussion', label: '深入讨论' }, { value: 'relaxed', label: '轻松交流' }] },
    ] : [
      { key: 'platform', title: '复现位置', type: 'single', required: true, custom: true,
        options: [{ value: 'desktop', label: '桌面客户端' }, { value: 'web', label: '网页端' }] },
      { key: 'scope', title: '回归检查项目', type: 'multi', required: true, custom: true,
        options: [{ value: 'return', label: '登录返回' }, { value: 'refresh', label: '刷新恢复' }] },
      { key: 'details', title: '回答补充', type: 'text' },
    ], values: t.kind === 'writing' ? { ...t.brief } : { platform: t.answer, scope: t.codeScope === 'return-refresh' ? ['return', 'refresh'] : ['return'], details: t.supplement } };
}
export function questionErrors(q: QuestionRequest): Record<string, string> {
  return Object.fromEntries(q.fields.flatMap(f => {
    const value = q.values[f.key], items = Array.isArray(value) ? value : [value ?? ''];
    const empty = !items.some(x => x.trim());
    const error = f.required && empty ? '请回答这一项，或取消提问并保留答案。'
      : !empty && f.type === 'number' && (Array.isArray(value) || !/^\d+$/.test(String(value)) || +value! < (f.minimum ?? 0) || +value! > (f.maximum ?? Infinity))
        ? `请填写 ${f.minimum ?? 0}–${f.maximum ?? '不限'} 范围内的整数。`
        : !empty && !f.custom && f.options && items.some(v => !f.options?.some(o => o.value === v)) ? '请选择已有选项。' : undefined;
    return error ? [[f.key, error]] : [];
  }));
}
export function questionSummary(q: QuestionRequest): string {
  return q.fields.map(f => {
    const value = q.values[f.key], values = Array.isArray(value) ? value : [value ?? ''];
    return `${f.title}：${values.map(v => f.options?.find(o => o.value === v)?.label ?? v).join('、') || '未回答'}`;
  }).join('\n');
}
