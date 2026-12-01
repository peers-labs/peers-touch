import { Button } from '@peers-touch/ui';
import { actionLabels, locationLabels, permissionDecision } from './authority';
import type { Workspace } from './useWorkspace';

export function PermissionCard({ w }: { w: Workspace }) {
  const request = w.task.pendingPermission;
  if (!request) return null;
  const decision = permissionDecision(w.task, request);
  const availability = w.unavailable ? { kind: 'disabled' as const, reason: '连接不可用，请先恢复。' }
    : decision.effect === 'deny' ? { kind: 'disabled' as const, reason: decision.reason } : undefined;
  return <section className="na-decision" aria-label="操作权限请求">
    <span className="na-eyebrow">{decision.effect === 'deny' ? '这项操作被阻止' : '需要你的允许'}</span>
    <h2>{request.label}</h2><p>{actionLabels[request.action]} · {locationLabels[request.location]} · {request.resource}</p>
    <p role="status">{decision.reason}</p><p className="na-muted">一次允许只覆盖这项操作；本任务允许仅覆盖同位置、同操作、同资源。模拟不会修改真实项目。</p>
    <div className="na-actions">
      <Button actionId="permission.allow" label="允许这一次" emphasis="primary" availability={availability} onActivate={() => w.approve(true, 'once')}/>
      <Button actionId="permission.task" label="本任务允许此资源" emphasis="secondary" availability={availability} onActivate={() => w.approve(true, 'task')}/>
      <Button actionId="permission.reject" label="暂不允许，保留输入" emphasis="quiet" onActivate={() => w.approve(false)}/>
      <Button actionId="execution.configure" label="工作根与权限" emphasis="quiet" onActivate={() => w.openObject('execution')}/>
    </div>
  </section>;
}
