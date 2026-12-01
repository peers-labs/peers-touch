import { Button, Checkbox, Field, Select, TextArea, TextField } from '@peers-touch/ui';
import { SettingsSection } from '../../../../shared/ui-system/settings/SettingsPrimitives';
import type { Extension, HookConfig } from './capabilities';
import { hookConfig, hookEvents, hookProblem, runHooks } from './hooks';
import { prototypeId } from './identity';
import type { Workspace } from './useWorkspace';

export function HookSettings({ w }: { w: Workspace }) {
  const draft = w.state.extensionDrafts?.Hooks, c = draft ? hookConfig(draft) : undefined;
  const setDraft = (e?: Extension) => w.setState(s => ({ ...s, extensionDrafts: { ...s.extensionDrafts, Hooks: e } }));
  const change = (values: Partial<HookConfig>) => { if (draft && c) setDraft({ ...draft, hook: { ...c, ...values } }); };
  const problem = draft && c ? !draft.name.trim() ? '请填写规则名称。' : hookProblem(c) : undefined;
  return <>
    <div className="na-library-title"><p>你定义触发时机与动作，再绑定给自己的助手。规则顺序和结果可以在任务内回看。</p>
      <Button actionId="hook.add" label="添加 Hook" emphasis="primary" onActivate={() => {
        if (draft) { w.notify('已有 Hook 草稿，请先处理。'); return; }
        const e: Extension = { id: prototypeId(), name: '', kind: 'Hooks', enabled: true, config: '' };
        setDraft({ ...e, hook: hookConfig(e) });
      }}/></div>
    <p className="na-muted">规则和命令引用使用模拟执行。Hook 不能绕过权限；停止 / 工具完成后的规则也不能撤销已经发生的动作。</p>
    {draft && c && <SettingsSection title="规则配置 · 草稿自动保留"><div className="na-library-editor">
      <Field label="名称"><TextField aria-label="Hook 名称" value={draft.name} onValueChange={name => setDraft({ ...draft, name })}/></Field>
      <Field label="触发时机"><Select label="Hook 事件" value={c.event} options={hookEvents} onValueChange={event => change({ event: event as HookConfig['event'] })}/></Field>
      <Field label="匹配目标"><TextField aria-label="Hook matcher" value={c.matcher} onValueChange={matcher => change({ matcher })}/></Field>
      <Field label="动作"><Select label="Hook 动作" value={c.action} options={[{ value: 'remind', label: '提醒' }, { value: 'rule', label: '追加规则' }, { value: 'command', label: '命令引用' }]}
        onValueChange={action => change({ action: action as HookConfig['action'], commandGranted: false })}/></Field>
      <Field label={c.action === 'command' ? '命令引用' : '内容'}><TextArea aria-label="Hook 内容" minimumRows={3} value={c.text} onValueChange={text => change({ text, commandGranted: false })}/></Field>
      {c.action === 'command' && <Checkbox label="允许这个命令引用在模拟工作根执行" checked={c.commandGranted} onChange={event => change({ commandGranted: event.target.checked })}/>}
      <details className="na-profile-advanced"><summary>顺序、超时与失败策略</summary><div className="na-library-editor">
        <Field label="顺序"><TextField aria-label="Hook 顺序" inputMode="numeric" value={String(c.order)} onValueChange={value => change({ order: Number(value) })}/></Field>
        <Field label="超时（毫秒）"><TextField aria-label="Hook 超时" inputMode="numeric" value={String(c.timeoutMs)} onValueChange={value => change({ timeoutMs: Number(value) })}/></Field>
        <Field label="失败策略"><Select label="Hook 失败策略" value={c.failure} options={[{ value: 'continue', label: '记录后继续' }, { value: 'pause', label: '暂停，等待处理' }, { value: 'block', label: '阻止本次动作' }]}
          onValueChange={failure => change({ failure: failure as HookConfig['failure'] })}/></Field>
        <Field label="原型响应"><Select label="Hook 模拟响应" value={c.fixture} options={[{ value: 'ready', label: '成功' }, { value: 'error', label: '执行错误' }, { value: 'timeout', label: '超时' }]}
          onValueChange={fixture => change({ fixture: fixture as HookConfig['fixture'] })}/></Field>
      </div></details>
      {problem && <p role="status">{problem}</p>}
      <div className="na-actions"><Button actionId="hook.save" label="保存 Hook" emphasis="primary" availability={problem ? { kind: 'disabled', reason: problem } : undefined}
        onActivate={() => w.saveExtension({ ...draft, event: c.event, config: c.text, hook: c })}/>
        <Button actionId="hook.discard" label="放弃 Hook 草稿" emphasis="quiet" onActivate={() => setDraft(undefined)}/></div>
    </div></SettingsSection>}
    <SettingsSection title="我的 Hooks"><div className="na-library-list">{w.state.extensions.filter(e => e.kind === 'Hooks').map(e => {
      const c = hookConfig(e);
      return <article className="na-library-item" key={e.id}><div><h2>{e.name}</h2><p>{c.text}</p>
        <small>{hookEvents.find(x => x.value === c.event)?.label} · matcher {c.matcher} · 顺序 {c.order} · {c.timeoutMs} ms · {c.failure} · 修订 {e.revision ?? 1}</small>
      </div><div className="na-actions">
        <Button actionId={`hook.edit.${e.id}`} label="配置" emphasis="quiet" onActivate={() => {
          if (draft && draft.id !== e.id) { w.notify('已有 Hook 草稿，请先处理。'); return; }
          setDraft(draft ?? { ...structuredClone(e), hook: c });
        }}/>
        <Checkbox label={`启用 ${e.name}`} checked={e.enabled} onChange={event => w.setExtensionEnabled(e.id, event.target.checked)}/>
        <Button actionId={`hook.test.${e.id}`} label="试运行（模拟）" emphasis="secondary" onActivate={() => {
          const result = runHooks([e], c.event, c.matcher === '*' ? '试运行' : c.matcher);
          w.setState(s => ({ ...s, hookTestReceipts: [...s.hookTestReceipts, ...result.receipts] }));
          if (!result.receipts.length) w.notify('这条 Hook 已停用，试运行未执行。先启用再试。');
        }}/>
        <Button actionId={`hook.remove.${e.id}`} label="删除 Hook" emphasis="quiet" onActivate={() => w.removeExtension(e.id)}/>
      </div></article>;
    })}</div></SettingsSection>
    {!!w.state.hookTestReceipts.length && <SettingsSection title="试运行记录">{w.state.hookTestReceipts.map(r => <p key={r.id}>
      {r.name} · {r.event} · {r.status} · {r.detail}</p>)}</SettingsSection>}
  </>;
}
