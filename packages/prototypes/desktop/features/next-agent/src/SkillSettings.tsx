import { useRef, useState } from 'react';
import { Button, Checkbox, DownloadButton, Field, Markdown, Select, TextArea, TextField } from '@peers-touch/ui';
import { SettingsSection } from '../../../../shared/ui-system/settings/SettingsPrimitives';
import type { Extension } from './capabilities';
import { parseSkill, skillConfig, skillProblem } from './skills';
import type { Workspace } from './useWorkspace';
import { prototypeId } from './identity';

export function SkillSettings({ w }: { w: Workspace }) {
  const [query, setQuery] = useState('');
  const [importProblem, setImportProblem] = useState('');
  const files = useRef<HTMLInputElement>(null);
  const draft = w.state.extensionDrafts?.Skill;
  const skill = draft ? skillConfig(draft) : undefined;
  const setDraft = (value?: Extension) => w.setState(s => ({ ...s, extensionDrafts: { ...s.extensionDrafts, Skill: value } }));
  const change = (values: Partial<NonNullable<Extension['skill']>>) => {
    if (draft && skill) setDraft({ ...draft, skill: { ...skill, ...values } });
  };
  const problem = skill ? skillProblem(skill) ?? (w.state.extensions.some(e => e.kind === 'Skill' && e.id !== draft?.id
    && parseSkill(skillConfig(e).document).name === parseSkill(skill.document).name) ? '技能 name 已存在，请改名或编辑已有技能。' : undefined) : undefined;
  return <>
    <div className="na-library-title"><p>个人技能在这里准备，在 Profile 绑定；按需加载正文与资源。</p>
      <Button actionId="skill.add" label="新建 Skill" emphasis="primary" onActivate={() => {
        if (draft) { w.notify('已有技能草稿，先继续保存或放弃。'); return; }
        setDraft({ id: prototypeId(), name: '', kind: 'Skill', enabled: true, config: '',
          skill: { document: '---\nname: my-skill\ndescription: 说明什么时候使用\n---\n\n写下技能指令。',
            source: '我的手写技能', version: '1.0.0', scope: 'personal', root: '/workspace/peers-demo', trigger: 'explicit', keywords: '', resources: [] } });
      }}/></div>
    <p className="na-muted">支持选择 SKILL.md 与文本资源导入。脚本资源可查看，执行需经过工作权限；本原型不运行脚本。</p>
    {draft && skill && <SettingsSection title="技能草稿 · 自动保留"><div className="na-library-editor">
      <Button actionId="skill.import-files" label="导入 SKILL.md 与资源" emphasis="secondary" onActivate={() => files.current?.click()}/>
      <input type="file" ref={files} hidden multiple accept=".md,.txt,.json,.csv,.ts,.js,.py,.sh" onChange={async event => {
        const selected = Array.from(event.target.files ?? []);
        const owner = draft.id;
        if (selected.some(f => f.size > 200000)) { setImportProblem('单文件超过 200 KB，原草稿保留。'); return; }
        const imported = await Promise.all(selected.map(async f => ({ path: f.webkitRelativePath || f.name, text: await f.text() })));
        if (imported.length === 1 && imported[0].path.endsWith('.json')) {
          try {
            const data = JSON.parse(imported[0].text);
            const value = data.skill;
            if (data.format !== 'peers-personal-skill' || data.version !== 1 || !value
              || !['document', 'source', 'version', 'root', 'keywords'].every(key => typeof value[key] === 'string')
              || !['personal', 'root'].includes(value.scope) || !['explicit', 'keywords'].includes(value.trigger)
              || !Array.isArray(value.resources) || !value.resources.every((r: Record<string, unknown>) => r && typeof r.path === 'string' && typeof r.text === 'string'))
              throw new Error('需要 version 1 的 peers-personal-skill 包，含完整文本资源。');
            const problem = skillProblem(value);
            if (problem) throw new Error(problem);
            w.setState(s => s.extensionDrafts?.Skill?.id === owner ? { ...s, extensionDrafts: { ...s.extensionDrafts,
              Skill: { ...s.extensionDrafts.Skill, skill: value } } } : s);
            setImportProblem(''); event.target.value = ''; return;
          } catch (error) { setImportProblem(error instanceof Error ? error.message : '无法读取技能包 JSON。'); return; }
        }
        const doc = imported.find(f => f.path.split('/').pop() === 'SKILL.md');
        if (!doc) { setImportProblem('请选择包含 SKILL.md 的文件包。原草稿保留。'); return; }
        const resources = imported.filter(f => f !== doc);
        w.setState(s => {
          const current = s.extensionDrafts?.Skill;
          if (current?.id !== owner) return s;
          return { ...s, extensionDrafts: { ...s.extensionDrafts, Skill: { ...current,
            skill: { ...skillConfig(current), document: doc.text, resources, source: `本地导入：${doc.path}` } } } };
        });
        setImportProblem(''); event.target.value = '';
      }}/>
      <Field label="SKILL.md"><TextArea aria-label="SKILL.md" minimumRows={8} value={skill.document} onValueChange={document => change({ document })}/></Field>
      <div className="na-library-fields">
        <Field label="来源"><TextField aria-label="技能来源" value={skill.source} onValueChange={source => change({ source })}/></Field>
        <Field label="锁定版本"><TextField aria-label="技能版本" value={skill.version} onValueChange={version => change({ version })}/></Field>
        <Field label="适用范围"><Select label="技能范围" value={skill.scope} options={[{ value: 'personal', label: '我的个人技能' }, { value: 'root', label: '指定工作根' }]}
          onValueChange={scope => change({ scope: scope as 'personal' | 'root' })}/></Field>
        <Field label="调用方式"><Select label="技能调用方式" value={skill.trigger} options={[{ value: 'explicit', label: '按需 · /skill 调用' }, { value: 'keywords', label: '触发词匹配（模拟）' }]}
          onValueChange={trigger => change({ trigger: trigger as 'explicit' | 'keywords' })}/></Field>
      </div>
      {skill.scope === 'root' && <Field label="工作根"><TextField aria-label="技能工作根" value={skill.root} onValueChange={root => change({ root })}/></Field>}
      {skill.trigger === 'keywords' && <Field label="触发词，逗号分隔"><TextField aria-label="技能触发词" value={skill.keywords} onValueChange={keywords => change({ keywords })}/></Field>}
      <section><h3>资源 · {skill.resources.length}</h3>{skill.resources.map((resource, i) => <div className="na-library-editor" key={i}>
        <TextField aria-label={`资源路径 ${i + 1}`} value={resource.path} onValueChange={path => change({ resources: skill.resources.map((r, j) => j === i ? { ...r, path } : r) })}/>
        <TextArea aria-label={`资源正文 ${i + 1}`} value={resource.text} minimumRows={2} onValueChange={text => change({ resources: skill.resources.map((r, j) => j === i ? { ...r, text } : r) })}/>
        <Button actionId={`skill.resource-remove.${i}`} label="移除资源" emphasis="quiet" onActivate={() => change({ resources: skill.resources.filter((_, j) => j !== i) })}/>
      </div>)}
        <Button actionId="skill.resource-add" label="添加文本资源" emphasis="quiet" onActivate={() => change({ resources: [...skill.resources, { path: 'references/guide.md', text: '' }] })}/>
      </section>
      {(problem || importProblem) && <p role="status">{problem || importProblem}</p>}
      <div className="na-actions"><Button actionId="skill.save" label="校验并保存技能" emphasis="primary" availability={problem ? { kind: 'disabled', reason: problem } : undefined}
        onActivate={() => {
          if (problem) return;
          const parsed = parseSkill(skill.document);
          w.saveExtension({ ...draft, name: parsed.name, config: parsed.body, skill });
        }}/>
        <Button actionId="skill.discard" label="放弃技能草稿" emphasis="quiet" onActivate={() => setDraft(undefined)}/></div>
    </div></SettingsSection>}
    <TextField aria-label="搜索技能" appearance="search" value={query} onValueChange={setQuery}/>
    <SettingsSection title="我的技能"><div className="na-library-list">
      {w.state.extensions.filter(e => e.kind === 'Skill' && `${e.name} ${skillConfig(e).source}`.includes(query)).map(e => {
        const config = skillConfig(e), parsed = parseSkill(config.document);
        return <article className="na-library-item" key={e.id}><div><h2>{e.name}</h2><p>{parsed.description}</p>
          <small>{config.source} · {config.version} · 修订 {e.revision ?? 1} · {config.scope === 'root' ? config.root : '个人'} · {e.enabled ? '启用' : '停用'}</small>
          <p className="na-muted">调用：/skill {parsed.name} · {config.resources.length} 个资源 · {skillProblem(config) ?? '校验通过'}</p>
          <details><summary>正文、资源与升级记录</summary><Markdown content={parsed.body}/>
            {config.resources.map(r => <details key={r.path}><summary>{r.path}</summary><pre className="na-history-json">{r.text}</pre></details>)}
            {e.history?.map(h => <details key={h.revision}><summary>修订 {h.revision} · {h.version}</summary><Markdown content={h.config}/></details>)}</details>
        </div><div className="na-actions">
          <Button actionId={`skill.edit.${e.id}`} label="编辑 / 升级" emphasis="quiet" onActivate={() => {
            if (draft && draft.id !== e.id) { w.notify('已有技能草稿，请先保存或放弃。'); return; } setDraft(draft ?? { ...structuredClone(e), skill: config });
          }}/>
          <Checkbox label={`启用 ${e.name}`} checked={e.enabled} onChange={event => w.setExtensionEnabled(e.id, event.target.checked)}/>
          <DownloadButton label="导出技能包" filename={`${parsed.name}.skill.json`} source={`data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify({ format: 'peers-personal-skill', version: 1, skill: config }, null, 2))}`}/>
          <Button actionId={`skill.remove.${e.id}`} label="删除技能" emphasis="quiet" onActivate={() => w.removeExtension(e.id)}/>
        </div></article>;
      })}
    </div></SettingsSection>
  </>;
}
