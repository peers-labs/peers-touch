import type { Extension, HookConfig, HookEvent } from './capabilities';
import { prototypeId } from './identity';

export type HookReceipt = {
  id: string; hookId: string; name: string; revision: number; event: HookEvent; target: string; order: number;
  action: HookConfig['action']; status: 'applied' | 'failed' | 'blocked' | 'skipped'; detail: string; time: string; turnId?: string;
};
export const hookEvents: { value: HookEvent; label: string }[] = [
  { value: 'input.before', label: '接收输入前' }, { value: 'tool.before', label: '工具执行前' },
  { value: 'tool.after', label: '工具成功后' }, { value: 'tool.error', label: '工具失败后' },
  { value: 'result.before', label: '形成成果前' }, { value: 'run.stop', label: '任务停止后' }, { value: 'run.error', label: '任务失败后' },
];
export function hookConfig(e: Extension): HookConfig {
  return e.hook ?? { event: e.event === 'input.before' ? 'input.before' : 'result.before', matcher: '*', order: 10,
    action: 'remind', text: e.config, timeoutMs: 5000, failure: 'continue', commandGranted: false, fixture: 'ready' };
}
export function hookProblem(c: HookConfig): string | undefined {
  if (!c.text.trim()) return '填写提醒、规则或命令引用。';
  if (!c.matcher.trim()) return 'matcher 填写 * 匹配全部，或目标名称中的文字。';
  if (!Number.isInteger(c.order) || c.order < 0 || c.order > 1000) return '顺序需为 0–1000 的整数，同序按名称排列。';
  if (!Number.isInteger(c.timeoutMs) || c.timeoutMs < 100 || c.timeoutMs > 600000) return '超时需为 100–600000 毫秒整数。';
  if (c.action === 'command' && !/^command:[a-zA-Z0-9_.-]+$/.test(c.text)) return '命令使用 command:名称 引用，不在此输入 shell 脚本。';
  return undefined;
}
export function runHooks(extensions: Extension[], event: HookEvent, target: string, options: {
  turnId?: string; denied?: boolean; plan?: boolean; bypassIds?: string[];
} = {}) {
  const receipts: HookReceipt[] = [], rules: string[] = [], reminders: string[] = [];
  let blocked = false;
  const sorted = extensions.filter(e => e.kind === 'Hooks' && e.enabled && hookConfig(e).event === event)
    .sort((a, b) => hookConfig(a).order - hookConfig(b).order || a.name.localeCompare(b.name));
  for (const e of sorted) {
    const c = hookConfig(e);
    const receipt: HookReceipt = { id: prototypeId(), hookId: e.id, name: e.name, revision: e.revision ?? 1, event,
      target, order: c.order, action: c.action, status: 'applied', detail: '', time: new Date().toISOString(), turnId: options.turnId };
    if (options.denied) { receipt.status = 'blocked'; receipt.detail = '操作被权限拒绝，Hook 不执行也不能提升权限。'; }
    else if (blocked || (c.matcher !== '*' && !target.includes(c.matcher))) { receipt.status = 'skipped'; receipt.detail = blocked ? '前序规则阻止本次动作，尚未执行。' : '目标未匹配。'; }
    else if (options.bypassIds?.includes(e.id)) { receipt.status = 'skipped'; receipt.detail = '用户本轮明确跳过失败规则，原配置与失败数据保留。'; }
    else if (options.plan && c.action === 'command') { receipt.status = 'skipped'; receipt.detail = '本轮只计划，未运行命令引用。'; }
    else {
      const problem = hookProblem(c) ?? (c.fixture === 'timeout' ? `超过 ${c.timeoutMs} ms（模拟）`
        : c.fixture === 'error' ? 'Hook 返回错误（模拟）' : c.action === 'command' && !c.commandGranted ? '命令引用未获得执行授权' : undefined);
      if (problem) {
        receipt.status = 'failed'; receipt.detail = `${problem}；失败策略 ${c.failure}。`;
        if (['input.before', 'tool.before', 'result.before'].includes(event) && c.failure !== 'continue') blocked = true;
        else if (c.failure !== 'continue') receipt.detail += '事件已发生，记录错误并提醒，不能撤销已执行结果。';
      } else {
        receipt.detail = c.action === 'command' ? `${c.text} 已返回 exit 0（模拟），没有运行真实命令。`
          : `${c.action === 'rule' ? '规则已加入' : '提醒'}：${c.text}（模拟）`;
        if (c.action === 'rule') rules.push(c.text); else if (c.action === 'remind') reminders.push(c.text);
      }
    }
    receipts.push(receipt);
  }
  return { receipts, rules, reminders, blocked };
}
