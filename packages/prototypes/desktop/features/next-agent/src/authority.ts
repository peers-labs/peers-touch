import { prototypeId } from './identity';
import type { Task } from './state';
import type { RuntimeOperation } from './runtimeObjects';

export type PermissionAction = 'read' | 'write' | 'shell' | 'browser';
export type PermissionEffect = 'allow' | 'ask' | 'deny';
export type ExecutionLocation = 'station' | 'device';
export type ExecutionConfig = {
  location: ExecutionLocation; root: string; mode: 'read-only' | 'approval' | 'full-access';
  revision: number; ready: Record<ExecutionLocation, boolean>;
  policies: Record<PermissionAction, PermissionEffect>;
  rules: { action: PermissionAction; resource: string; effect: PermissionEffect }[];
};
export type PermissionRequest = {
  id: string; key: string; turnId?: string; action: PermissionAction; resource: string;
  location: ExecutionLocation; label: string; continuation: 'code' | 'tool' | 'terminal' | 'browser' | 'probe';
  resumePhase: Task['phase']; toolDraft?: Task['toolDraft']; reason?: string;
  runtimeOperation?: RuntimeOperation;
};
export type PermissionGrant = {
  action: PermissionAction; resource: string; location: ExecutionLocation;
  scope: 'once' | 'task'; requestId: string; turnId?: string;
  revision: number;
};
export type PermissionReceipt = PermissionRequest & {
  status: 'executed' | 'blocked' | 'rejected'; detail: string; time: string; authorityRevision: number;
};
export const permissionActions: PermissionAction[] = ['read', 'write', 'shell', 'browser'];
export const actionLabels: Record<PermissionAction, string> = { read: '读取', write: '写入', shell: '命令', browser: '浏览器 / 网络' };
export const locationLabels: Record<ExecutionLocation, string> = { station: 'Station 沙箱', device: '当前设备' };
export function defaultExecution(): ExecutionConfig {
  return { location: 'device', root: '/workspace/peers-demo', mode: 'approval', revision: 1,
    ready: { device: true, station: true }, policies: { read: 'allow', write: 'ask', shell: 'ask', browser: 'ask' }, rules: [] };
}
export function rootProblem(root: string): string | undefined {
  return !root.startsWith('/') || root.split('/').some(p => p === '..' || p === '.') || /[\n\0]/.test(root)
    ? '工作根需为绝对目录，不包含 .、.. 或换行。' : undefined;
}
function cleanRoot(root: string) { return root.replace(/\/+$/, '') || '/'; }
export function insideRoot(resource: string, root: string): boolean {
  const base = cleanRoot(root);
  return resource.startsWith('/') && !rootProblem(resource)
    && (base === '/' || resource === base || resource.startsWith(`${base}/`));
}
function matches(resource: string, pattern: string) {
  return pattern === '*' || (pattern.endsWith('/*')
    ? resource.startsWith(pattern.slice(0, -1)) : pattern === resource);
}
function effect(config: ExecutionConfig, request: PermissionRequest): PermissionEffect {
  const applicable = config.rules.filter(r => r.action === request.action && matches(request.resource, r.resource));
  if (config.policies[request.action] === 'deny' || applicable.some(r => r.effect === 'deny')) return 'deny';
  if (config.mode === 'read-only' && request.action !== 'read') return 'deny';
  if (applicable.length) return applicable[applicable.length - 1].effect;
  return config.policies[request.action];
}
export function permissionDecision(t: Task, request: PermissionRequest): { effect: PermissionEffect; reason: string } {
  const live = t.execution, frozen = request.turnId === t.currentTurnId && t.authority ? t.authority : live;
  if (!live.ready[request.location]) return { effect: 'deny', reason: `${locationLabels[request.location]}离线。恢复连接后核对结果，再重新准备操作。` };
  if (request.resource.startsWith('/') && !insideRoot(request.resource, frozen.root))
    return { effect: 'deny', reason: `资源不在本轮工作根 ${frozen.root} 内。FullAccess 也不扩大工作根；请为新任务选择正确目录。` };
  const before = effect(frozen, request), current = effect(live, request);
  if (before === 'deny' || current === 'deny') return { effect: 'deny', reason: '本轮或当前策略拒绝此操作。已有允许和 Hook 均不能覆盖 deny / 只读。' };
  const allowed = t.permissionGrants.some(g => g.location === request.location && g.action === request.action
    && g.resource === request.resource && (g.scope === 'task' || (g.requestId === request.id && g.turnId === request.turnId)));
  // A policy tightened to ask after this turn started needs a fresh approval.
  const tightened = current === 'ask' && before === 'allow' && live.revision > frozen.revision;
  const fresh = t.permissionGrants.some(g => g.requestId === request.id || (g.scope === 'task' && g.action === request.action
    && g.location === request.location && g.resource === request.resource && g.revision >= live.revision));
  return (before === 'ask' || current === 'ask') && (!allowed || (tightened && !fresh))
    ? { effect: 'ask', reason: `${actionLabels[request.action]}需要你确认这项资源与执行位置。` }
    : { effect: 'allow', reason: allowed ? '已匹配你的资源批准。' : '策略允许这项操作。' };
}
export function permissionRequest(t: Task, input: Omit<PermissionRequest, 'id' | 'turnId' | 'resumePhase'>): PermissionRequest {
  return t.pendingPermission?.key === input.key ? t.pendingPermission : {
    ...input, id: prototypeId(), turnId: t.currentTurnId, resumePhase: t.phase === 'approval' ? 'running' : t.phase };
}
export function receipt(t: Task, request: PermissionRequest, status: PermissionReceipt['status'], detail: string): Task {
  return { ...t, pendingPermission: undefined, permissionGrants: t.permissionGrants.filter(g => g.scope !== 'once' || g.requestId !== request.id),
    permissionReceipts: [...t.permissionReceipts, { ...request, status, detail,
      authorityRevision: request.turnId === t.currentTurnId ? t.authority?.revision ?? t.execution.revision : t.execution.revision, time: new Date().toISOString() }] };
}
export function authorize(t: Task, request: PermissionRequest): { task: Task; allowed: boolean } {
  const decision = permissionDecision(t, request);
  if (decision.effect === 'allow') return { task: receipt(t, request, 'executed', `${decision.reason} 已执行（模拟）。`), allowed: true };
  return { task: { ...decision.effect === 'deny' ? receipt(t, request, 'blocked', decision.reason) : t,
    pendingPermission: { ...request, reason: decision.reason }, phase: 'approval', queuePaused: true }, allowed: false };
}
export function grantPermission(t: Task, scope: PermissionGrant['scope']): Task {
  const request = t.pendingPermission;
  if (!request || permissionDecision(t, request).effect === 'deny') return t;
  return { ...t, permissionGrants: [...t.permissionGrants, { action: request.action, resource: request.resource,
    location: request.location, scope, requestId: request.id, turnId: request.turnId, revision: t.execution.revision }] };
}
