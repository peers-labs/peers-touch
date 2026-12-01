import { useState } from 'react';
import { ArrowLeft, Plus } from 'lucide-react';
import { Button, Checkbox, Dialog, Field, Select, TextArea, TextField } from '@peers-touch/ui';
import { agentProblem, type AgentConfig, type ExtensionKind } from './capabilities';
import type { CapabilitySection } from './CapabilitySettings';
import type { Workspace } from './useWorkspace';
import { prototypeId } from './identity';
import { agentPackage } from './AgentPortability';
import { DownloadButton } from '@peers-touch/ui';

const kinds: ExtensionKind[] = ['Skill', 'MCP', 'Plugin', 'Hooks'];
function toggle(ids: string[], id: string, on: boolean) {
  return on ? [...new Set([...ids, id])] : ids.filter(i => i !== id);
}

function AgentEditor({ w, onDone, onOpenSettings }: {
  w: Workspace; onDone: () => void; onOpenSettings: (section: CapabilitySection) => void;
}) {
  const draft = w.state.agentDraft!;
  const [bindingKind, setBindingKind] = useState<ExtensionKind | null>(null);
  const [query, setQuery] = useState('');
  const change = (values: Partial<AgentConfig>) => w.setState(s => ({ ...s, agentDraft: { ...draft, ...values } }));
  const problem = !draft.name.trim() ? '请给助手起一个名字。' : draft.enabled ? agentProblem(draft, w.state.extensions) : undefined;
  return <div className="na-library-editor">
    <header><div><span className="na-eyebrow">只属于我 · 配置草稿自动保留</span><h2>{draft.name || '创建一个助手'}</h2></div>
      <Button actionId="agent.save" label="保存助手" emphasis="primary" availability={problem ? { kind: 'disabled', reason: problem } : undefined}
        onActivate={() => { if (w.saveAgent(draft)) onDone(); }}/></header>
    <div className="na-library-fields">
      <Field label="助手名称"><TextField aria-label="助手名称" placeholder="例如：我的活动助手" value={draft.name} onValueChange={name => change({ name })}/></Field>
      <Field label="用来做什么"><TextField aria-label="助手用途" placeholder="一句话说明擅长的事" value={draft.purpose} onValueChange={purpose => change({ purpose })}/></Field>
    </div>
    <p className="na-muted">描述助手的角色和工作要求。模型使用你的默认选择，也可在任务中调整。</p>
    <Field label="角色与原则"><TextArea aria-label="角色与原则" placeholder="这个角色是谁，有哪些长期原则。" value={draft.soul}
      onValueChange={soul => change({ soul })} minimumRows={3}/></Field>
    <Field label="工作要求"><TextArea aria-label="工作要求" placeholder="告诉助手怎样工作，什么要保留，什么先问你。" value={draft.instructions}
      onValueChange={instructions => change({ instructions })} minimumRows={3}/></Field>
    <details className="na-profile-advanced"><summary>知识与记忆</summary><section>
      {w.state.knowledge.map(k => <Checkbox key={k.id} label={`知识：${k.name}`} checked={draft.knowledgeIds.includes(k.id)}
        onChange={event => change({ knowledgeIds: toggle(draft.knowledgeIds, k.id, event.target.checked) })}/>)}
      <Checkbox label="可以参考我确认过的记忆" checked={draft.memoryEnabled} onChange={event => change({ memoryEnabled: event.target.checked })}/>
      <div className="na-actions"><Button actionId="profile.settings.knowledge" label="在 Settings → AI 管理知识" emphasis="quiet" onActivate={() => onOpenSettings('knowledge')}/>
        <Button actionId="profile.settings.memory" label="在 Settings → AI 管理记忆" emphasis="quiet" onActivate={() => onOpenSettings('memory')}/></div>
    </section></details>
    <details className="na-profile-advanced">
      <summary data-profile-advanced-toggle>高级能力{draft.extensionIds.length ? ` · 已绑定 ${draft.extensionIds.length} 项` : ''}</summary>
      <section><p className="na-muted">需要扩展助手的工具或自动化行为时，再绑定已配置的能力。停用只影响后续工作。</p>
        <div className="na-library-fields">
          <Field label="工作方式"><Select label="助手工作方式" value={draft.kind}
            options={[{ value: 'general', label: '日常问答' }, { value: 'writing', label: '资料整理' }, { value: 'code', label: '代码工作' }]}
            onValueChange={kind => change({ kind: kind as AgentConfig['kind'] })}/></Field>
          <Field label="工作模式"><Select label="工作模式" value={draft.mode}
            options={[{ value: 'execute', label: '执行' }, { value: 'plan', label: '只计划' }]}
            onValueChange={mode => change({ mode: mode as AgentConfig['mode'] })}/></Field>
        </div>
        <Field label="每轮步骤预算"><TextField aria-label="每轮步骤预算" inputMode="numeric" value={String(draft.maxSteps)}
          onValueChange={value => change({ maxSteps: Number(value) })}/></Field>
        {kinds.map(kind => <section key={kind}><div className="na-library-group"><strong>{kind}</strong>
          <Button actionId={`profile.bind.${kind}`} aria-label={`添加 ${kind}`} title={`添加 ${kind}`} leading={<Plus size={14}/>}
            emphasis="quiet" density="compact" onActivate={() => { setBindingKind(kind); setQuery(''); }}/></div>
          {w.state.extensions.filter(e => e.kind === kind && draft.extensionIds.includes(e.id)).map(e => <div className="na-library-group" key={e.id}>
            <span>{e.name}{e.enabled ? '' : '（已停用）'}</span>
            <Button actionId={`profile.unbind.${e.id}`} label="移除绑定" emphasis="quiet" density="compact"
              onActivate={() => change({ extensionIds: draft.extensionIds.filter(id => id !== e.id) })}/>
          </div>)}
        </section>)}
      </section>
    </details>
    <section><Checkbox label="启用这个助手" checked={draft.enabled} onChange={event => change({ enabled: event.target.checked })}/></section>
    {problem && <p className="na-muted" role="status">{problem}</p>}
    <div className="na-actions"><Button actionId="agent.edit-return" label="返回任务，保留草稿" emphasis="quiet" onActivate={onDone}/>
      <Button actionId="agent.discard" label="放弃配置草稿" emphasis="quiet" onActivate={() => { w.setState(s => ({ ...s, agentDraft: undefined })); onDone(); }}/></div>
    <details className="na-profile-advanced"><summary>复制与导出</summary><div className="na-actions">
      <Button actionId={`agent.copy.${draft.id}`} label="复制 Agent" emphasis="quiet"
        onActivate={() => change({ id: prototypeId(), name: `${draft.name}的副本`, revision: 1 })}/>
      <DownloadButton label="导出当前助手" filename={`${draft.name}.agent.json`}
        source={`data:application/json;charset=utf-8,${encodeURIComponent(agentPackage(draft))}`}/>
    </div></details>
    <Dialog open={bindingKind !== null} title={`添加 ${bindingKind ?? '能力'}`} closeLabel="返回 Profile" onDismiss={() => setBindingKind(null)}>
      <TextField aria-label="搜索已配置能力" placeholder="搜索已配置能力" appearance="search" value={query} onValueChange={setQuery}/>
      <div className="na-library-list">{w.state.extensions.filter(e => e.kind === bindingKind && !draft.extensionIds.includes(e.id)
        && e.name.toLocaleLowerCase().includes(query.toLocaleLowerCase())).slice(0, 20).map(e => <div className="na-library-item" key={e.id}>
        <span>{e.name}{e.enabled ? '' : '（已停用）'}</span>
        <Button actionId={`profile.bind.choose.${e.id}`} label="绑定" emphasis="quiet"
          onActivate={() => { change({ extensionIds: [...draft.extensionIds, e.id] }); setBindingKind(null); }}/>
      </div>)}</div>
      <p className="na-muted">最多显示 20 项，可搜索其他能力。</p>
      <Button actionId={`profile.settings.${bindingKind ?? 'Skill'}`} label="管理个人能力" emphasis="quiet" onActivate={() => {
        if (bindingKind) onOpenSettings(({ Skill: 'skills', MCP: 'mcp', Plugin: 'plugins', Hooks: 'hooks' } as const)[bindingKind]);
        setBindingKind(null);
      }}/>
    </Dialog>
  </div>;
}

export function AgentProfileView({ w, onOpenSettings, onReturn }: {
  w: Workspace; onOpenSettings: (section: CapabilitySection) => void; onReturn: () => void;
}) {
  return <main className="na-library" aria-label="Agent Profile">
    <header className="na-conv-head"><Button actionId="profile.return" label="返回任务" emphasis="quiet" leading={<ArrowLeft size={15}/>} onActivate={onReturn}/>
      <strong>Agent Profile</strong><span className="na-fill"/><span className="na-muted">shuxian · 个人角色</span></header>
    <div className="na-library-body">
      {w.state.agentDraft && <AgentEditor w={w} onDone={onReturn} onOpenSettings={onOpenSettings}/>}
    </div>
  </main>;
}
