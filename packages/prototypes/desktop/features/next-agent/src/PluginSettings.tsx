import { Button, Checkbox, Field, Select, TextArea, TextField } from '@peers-touch/ui';
import { SettingsSection } from '../../../../shared/ui-system/settings/SettingsPrimitives';
import type { Extension, PluginConfig } from './capabilities';
import { activatePlugin, parseManifest, pluginConfig, pluginProblem } from './plugins';
import { prototypeId } from './identity';
import type { Workspace } from './useWorkspace';

export function PluginSettings({ w }: { w: Workspace }) {
  const draft = w.state.extensionDrafts?.Plugin, c = draft ? pluginConfig(draft) : undefined;
  const setDraft = (extension?: Extension) => w.setState(s => ({ ...s, extensionDrafts: { ...s.extensionDrafts, Plugin: extension } }));
  const change = (values: Partial<PluginConfig>) => { if (draft && c) setDraft({ ...draft, plugin: { ...c, ...values } }); };
  const problem = draft && c ? !draft.name.trim() ? '请填写插件名称。' : pluginProblem(c) : undefined;
  const update = (id: string, mutate: (c: PluginConfig) => PluginConfig) => w.setState(s => ({ ...s,
    extensions: s.extensions.map(e => e.id === id ? { ...e, plugin: mutate(pluginConfig(e)) } : e) }));
  return <>
    <div className="na-library-title"><p>安装到个人目录，激活并绑定给助手后使用贡献工具。</p>
      <Button actionId="plugin.add" label="安装 Plugin" emphasis="primary" onActivate={() => {
        if (draft) { w.notify('已有插件草稿，请先保存或放弃。'); return; }
        const e: Extension = { id: prototypeId(), name: '', kind: 'Plugin', enabled: true, config: '' };
        setDraft({ ...e, plugin: pluginConfig(e) });
      }}/></div>
    <p className="na-muted">安装、激活与工具执行均为模拟，不下载或执行外部代码。Manifest 描述贡献项，保存不会自动授权。</p>
    {draft && c && <SettingsSection title="安装配置 · 草稿自动保留"><div className="na-library-editor">
      <Field label="名称"><TextField aria-label="Plugin 名称" value={draft.name} onValueChange={name => setDraft({ ...draft, name })}/></Field>
      <Field label="来源类型"><Select label="Plugin 来源类型" value={c.sourceKind} options={[
        { value: 'package', label: '包管理器' }, { value: 'local', label: '本地目录' }, { value: 'git', label: 'Git 仓库' }]}
        onValueChange={value => change({ sourceKind: value as PluginConfig['sourceKind'] })}/></Field>
      <Field label="来源"><TextField aria-label="Plugin 来源" value={c.source} onValueChange={source => change({ source })}/></Field>
      <Field label="版本锁定"><TextField aria-label="Plugin 版本" value={c.version} onValueChange={version => change({ version })}/></Field>
      <Field label="Manifest · JSON"><TextArea aria-label="Plugin Manifest" minimumRows={8} value={c.manifest}
        onValueChange={manifest => change({ manifest, granted: [] })}/></Field>
      <details className="na-profile-advanced"><summary>激活与故障示例</summary>
        <Select label="Plugin 模拟响应" value={c.fixture} options={[{ value: 'ready', label: '正常插件' }, { value: 'activation-error', label: '初始化失败' }, { value: 'tool-error', label: '工具执行失败' }]}
          onValueChange={value => change({ fixture: value as PluginConfig['fixture'] })}/>
      </details>
      {problem && <p role="status">{problem}</p>}
      <div className="na-actions"><Button actionId="plugin.save" label="保存安装配置" emphasis="primary"
        availability={problem ? { kind: 'disabled', reason: problem } : undefined} onActivate={() => w.saveExtension({
          ...draft, config: `${c.source}@${c.version}`, plugin: { ...c, status: 'installed', catalog: [], granted: [], problem: undefined, fingerprint: undefined } })}/>
        <Button actionId="plugin.discard" label="放弃插件草稿" emphasis="quiet" onActivate={() => setDraft(undefined)}/></div>
    </div></SettingsSection>}
    <SettingsSection title="我的 Plugins"><div className="na-library-list">{w.state.extensions.filter(e => e.kind === 'Plugin').map(e => {
      const c = pluginConfig(e), manifest = parseManifest(c.manifest);
      return <article className="na-library-item" key={e.id}><div><h2>{e.name}</h2>
        <small>{c.sourceKind} · {c.source}@{c.version} · 修订 {e.revision ?? 1} · {c.status === 'active' ? '已激活（模拟）' : c.status === 'failed' ? '激活失败' : '已保存 · 未激活'}</small>
        {c.problem && <p role="status">{c.problem}</p>}
        <details><summary>Manifest 与贡献项</summary><pre className="na-history-json">{c.manifest}</pre>
          <p>当前注册 {c.catalog.length} 个工具；失败或停用后任务不可调用。</p></details>
        <div className="na-actions">{manifest?.permissions.map(p => <Checkbox key={p} label={`授予 ${e.name} ${p}`} checked={c.granted.includes(p)}
          onChange={event => update(e.id, value => ({ ...value, granted: event.target.checked ? [...value.granted, p] : value.granted.filter(x => x !== p) }))}/>)}</div>
        {!!e.history?.length && <details><summary>安装历史</summary>{e.history.map(h => <p key={h.revision}>修订 {h.revision} · {h.config}</p>)}</details>}
      </div><div className="na-actions">
        <Button actionId={`plugin.edit.${e.id}`} label="更新来源 / 版本" emphasis="quiet" onActivate={() => {
          if (draft && draft.id !== e.id) { w.notify('已有插件草稿，请先处理。'); return; }
          setDraft(draft ?? { ...structuredClone(e), plugin: c });
        }}/>
        <Checkbox label={`启用 ${e.name}`} checked={e.enabled} onChange={event => w.setExtensionEnabled(e.id, event.target.checked)}/>
        <Button actionId={`plugin.activate.${e.id}`} label={c.status === 'installed' ? '激活（模拟）' : '清理贡献项并重载（模拟）'} emphasis="secondary"
          availability={!e.enabled ? { kind: 'disabled', reason: '先启用插件再激活。' } : undefined} onActivate={() => update(e.id, activatePlugin)}/>
        <Button actionId={`plugin.remove.${e.id}`} label="卸载插件" emphasis="quiet" onActivate={() => w.removeExtension(e.id)}/>
      </div></article>;
    })}</div></SettingsSection>
  </>;
}
