import { Button, Checkbox, Field, Select, TextField } from '@peers-touch/ui';
import { actionLabels, defaultExecution, locationLabels, permissionActions, rootProblem, type ExecutionConfig, type PermissionAction, type PermissionEffect } from './authority';
import type { Workspace } from './useWorkspace';

const effects = [{ value: 'allow', label: '允许' }, { value: 'ask', label: '询问' }, { value: 'deny', label: '拒绝' }];
export function ExecutionSettings({ w }: { w: Workspace }) {
  const t = w.task, draft = t.executionDraft ?? t.execution;
  const change = (values: Partial<ExecutionConfig>) => w.patch({ executionDraft: { ...draft, ...values } });
  const problem = rootProblem(draft.root) ?? (draft.mode === 'full-access' && !t.fullAccessConfirmed ? '先明确确认 FullAccess 的操作范围与风险。' : undefined);
  return <div className="na-context"><h2>工作根与权限</h2>
    <p>本任务执行于 {locationLabels[t.authority?.location ?? t.execution.location]} · {t.authority?.root ?? t.workRoot}。
      工作根和放宽策略在下一轮采用；离线、只读和更严格的策略立即阻止后续操作。</p>
    <div className="na-actions"><Button actionId="workspace.terminal" label="打开终端" emphasis="quiet" onActivate={() => w.openObject('terminal')}/>
      <Button actionId="workspace.browser" label="打开浏览器" emphasis="quiet" onActivate={() => w.openObject('browser')}/></div>
    <Field label="执行位置"><Select label="执行位置" value={draft.location} options={[
      { value: 'device', label: '当前设备' }, { value: 'station', label: 'Station 沙箱' }]} onValueChange={location => change({ location: location as ExecutionConfig['location'] })}/></Field>
    <Field label="工作根目录"><TextField aria-label="工作根目录" value={draft.root} onValueChange={root => change({ root })}/></Field>
    <Field label="工作权限模式"><Select label="工作权限模式" value={draft.mode} options={[
      { value: 'read-only', label: '只读' }, { value: 'approval', label: '按操作审批' }, { value: 'full-access', label: 'FullAccess' }]}
      onValueChange={mode => { change({ mode: mode as ExecutionConfig['mode'],
        ...(mode === 'full-access' ? { policies: Object.fromEntries(permissionActions.map(action =>
          [action, draft.policies[action] === 'deny' ? 'deny' : 'allow'])) as ExecutionConfig['policies'] } : {}) });
        w.patch({ fullAccessConfirmed: false }); }}/></Field>
    {draft.mode === 'full-access' && <Checkbox label="我确认允许工作根内操作，承担写入与命令风险；拒绝规则仍生效"
      checked={!!t.fullAccessConfirmed} onCheckedChange={fullAccessConfirmed => w.patch({ fullAccessConfirmed })}/>}
    {permissionActions.map(action => <Field key={action} label={`${actionLabels[action]}默认策略`}><Select label={`${actionLabels[action]}默认策略`}
      value={draft.policies[action]} options={effects} onValueChange={value => change({ policies: { ...draft.policies, [action]: value as PermissionEffect } })}/></Field>)}
    <details><summary>高级：资源策略与连接演练</summary>
      <p>资源匹配支持精确地址、目录 /* 或 *。匹配的拒绝优先，不被 FullAccess、任务批准或 Hook 提升。</p>
      {draft.rules.map((rule, i) => <section key={i} className="na-library-editor">
        <Select label={`资源规则 ${i + 1} 操作`} value={rule.action} options={permissionActions.map(value => ({ value, label: actionLabels[value] }))}
          onValueChange={value => change({ rules: draft.rules.map((r, j) => j === i ? { ...r, action: value as PermissionAction } : r) })}/>
        <TextField aria-label={`资源规则 ${i + 1} 地址`} value={rule.resource} onValueChange={resource => change({ rules: draft.rules.map((r, j) => j === i ? { ...r, resource } : r) })}/>
        <Select label={`资源规则 ${i + 1} 策略`} value={rule.effect} options={effects}
          onValueChange={value => change({ rules: draft.rules.map((r, j) => j === i ? { ...r, effect: value as PermissionEffect } : r) })}/>
        <Button actionId={`execution.rule-remove.${i}`} label="移除规则" emphasis="quiet" onActivate={() => change({ rules: draft.rules.filter((_, j) => j !== i) })}/>
      </section>)}
      <Button actionId="execution.rule-add" label="添加资源规则" emphasis="quiet" onActivate={() => change({ rules: [...draft.rules, { action: 'write', resource: `${draft.root}/*`, effect: 'deny' }] })}/>
      {(['device', 'station'] as const).map(location => <Checkbox key={location} label={`${locationLabels[location]}在线（模拟）`}
        checked={draft.ready[location]} onCheckedChange={ready => change({ ready: { ...draft.ready, [location]: ready } })}/>)}
    </details>
    {problem && <p role="status">{problem}</p>}
    <div className="na-actions"><Button actionId="execution.save" label="保存工作根与权限" emphasis="primary"
      availability={problem ? { kind: 'disabled', reason: problem } : undefined} onActivate={w.saveExecution}/>
      <Button actionId="execution.discard" label="放弃本次配置草稿" emphasis="quiet" onActivate={() => w.patch({ executionDraft: undefined })}/></div>
    {!!t.permissionGrants.length && <section><h3>本任务已允许的资源</h3>{t.permissionGrants.map((g, i) => <p key={`${g.requestId}-${i}`}>
      {actionLabels[g.action]} · {locationLabels[g.location]} · {g.resource} · {g.scope === 'task' ? '本任务' : '本次操作'}
      <Button actionId={`execution.revoke.${i}`} label="撤销允许" emphasis="quiet" onActivate={() => w.patch({ permissionGrants: t.permissionGrants.filter((_, j) => i !== j) })}/></p>)}</section>}
    <details><summary>本轮采用的权限与历史回执</summary><pre className="na-history-json">{JSON.stringify(t.authority ?? defaultExecution(), null, 2)}</pre>
      {t.permissionReceipts.map((r, i) => <p key={`${r.id}-${i}`} data-permission-receipt={r.status}>{actionLabels[r.action]} · {r.location} · {r.resource} · {r.status}<br/>{r.detail}</p>)}
    </details>
  </div>;
}
