import { useRef, useState } from 'react';
import { Button, DownloadButton, Field, Select, TextArea, TextField } from '@peers-touch/ui';
import { SettingsSection } from '../../../../shared/ui-system/settings/SettingsPrimitives';
import type { Knowledge, MemoryEntry } from './capabilities';
import { indexKnowledge, knowledgeProblem, memoryProblem, newKnowledge, newMemory, revisedMemory } from './knowledgeMemory';
import type { Workspace } from './useWorkspace';

export function KnowledgeMemorySettings({ w, section }: { w: Workspace; section: 'knowledge' | 'memory' }) {
  const [query, setQuery] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const k = w.state.knowledgeDraft, m = w.state.memoryDraft;
  const setKnowledge = (knowledgeDraft?: Knowledge) => w.setState(s => ({ ...s, knowledgeDraft }));
  const setMemory = (memoryDraft?: MemoryEntry) => w.setState(s => ({ ...s, memoryDraft }));
  const saveKnowledge = () => {
    if (!k || knowledgeProblem(k)) return;
    w.setState(s => {
      const old = s.knowledge.find(x => x.id === k.id);
      const next: Knowledge = { ...k, revision: old ? old.revision + 1 : 1, status: 'pending', problem: undefined,
        history: old ? [...old.history, { revision: old.revision, text: old.text, source: old.source }] : [] };
      return { ...s, knowledgeDraft: undefined, knowledge: old ? s.knowledge.map(x => x.id === k.id ? next : x) : [...s.knowledge, next] };
    });
    w.notify('已保存，待索引。索引完成并绑定助手后在下一轮采用。');
  };
  const saveMemory = () => {
    if (!m || memoryProblem(m)) return;
    w.setState(s => {
      const old = s.memories.find(x => x.id === m.id);
      const next = old ? revisedMemory(old, { ...m, status: 'candidate' }) : { ...m, status: 'candidate' as const };
      return { ...s, memoryDraft: undefined, memories: old ? s.memories.map(x => x.id === m.id ? next : x) : [...s.memories, next] };
    });
    w.notify('已保存候选，确认后才进入下一轮；纠正前的历史仍保留。');
  };
  return <>
    <div className="na-library-title"><p>{section === 'knowledge' ? '准备可反复使用的资料，索引成功后绑定给助手。' : '确认、纠正或忘记自己的记忆。只有确认过且符合范围的条目进入新一轮。'}</p>
      <Button actionId={`${section}.add`} label={section === 'knowledge' ? '添加知识' : '添加记忆候选'} emphasis="primary" onActivate={() => {
        if (section === 'knowledge') { if (k) w.notify('已有知识草稿，请先处理。'); else setKnowledge(newKnowledge()); }
        else { if (m) w.notify('已有记忆草稿，请先处理。'); else setMemory(newMemory()); }
      }}/></div>
    <p className="na-muted">文件解析、索引和召回为模拟；记忆按可见触发词匹配。真实语义召回质量尚未验证。</p>
    <TextField aria-label={section === 'knowledge' ? '搜索知识' : '搜索记忆'} placeholder="搜索名称、正文或来源" value={query} onValueChange={setQuery}/>
    {section === 'knowledge' && k && <SettingsSection title="知识草稿 · 自动保留"><div className="na-library-editor">
      <Field label="名称"><TextField aria-label="知识名称" value={k.name} onValueChange={name => setKnowledge({ ...k, name })}/></Field>
      <Field label="来源"><TextField aria-label="知识来源" value={k.source} onValueChange={source => setKnowledge({ ...k, source })}/></Field>
      <Button actionId="knowledge.import" label="导入文本文件" emphasis="quiet" onActivate={() => input.current?.click()}/>
      <input ref={input} type="file" hidden multiple onChange={async event => {
        const files = Array.from(event.target.files ?? []); event.target.value = '';
        if (!files.length) return;
        const imported = await Promise.all(files.map(async f => ({ ...newKnowledge(), name: f.name, source: f.name,
          text: f.size > 120000 ? '文件较大，保留名称，尚未读取。' : /\.(txt|md|csv|json)$/i.test(f.name) ? await f.text() : '尚不能解析，请提供文本版。',
          status: 'pending' as const, readStatus: f.size > 120000 ? 'too-large' as const : /\.(txt|md|csv|json)$/i.test(f.name) ? 'ready' as const : 'unsupported' as const })));
        w.setState(s => ({ ...s, knowledgeDraft: s.knowledgeDraft?.name || s.knowledgeDraft?.text ? s.knowledgeDraft : undefined, knowledge: [...s.knowledge, ...imported] }));
        w.notify('已导入，待索引；无法解析的选择保留并显示原因。');
      }}/>
      <Field label="正文"><TextArea aria-label="知识正文" minimumRows={6} value={k.text} onValueChange={text => setKnowledge({ ...k, text, readStatus: 'ready' })}/></Field>
      <Select label="知识范围" value={k.scope} options={[{ value: 'personal', label: '我的全部任务' }, { value: 'root', label: '指定工作根' }]}
        onValueChange={scope => setKnowledge({ ...k, scope: scope as Knowledge['scope'] })}/>
      {k.scope === 'root' && <TextField aria-label="知识工作根" value={k.root} onValueChange={root => setKnowledge({ ...k, root })}/>}
      <details className="na-profile-advanced"><summary>索引故障示例</summary><Select label="知识索引模拟响应" value={k.fixture}
        options={[{ value: 'ready', label: '正常索引' }, { value: 'index-error', label: '索引服务失败' }]} onValueChange={fixture => setKnowledge({ ...k, fixture: fixture as Knowledge['fixture'] })}/></details>
      {knowledgeProblem(k) && <p role="status">{knowledgeProblem(k)}</p>}
      <div className="na-actions"><Button actionId="knowledge.save" label="保存知识" emphasis="primary" availability={knowledgeProblem(k) ? { kind: 'disabled', reason: knowledgeProblem(k)! } : undefined} onActivate={saveKnowledge}/>
        <Button actionId="knowledge.discard" label="放弃知识草稿" emphasis="quiet" onActivate={() => setKnowledge()}/></div>
    </div></SettingsSection>}
    {section === 'memory' && m && <SettingsSection title="记忆候选草稿 · 自动保留"><div className="na-library-editor">
      <Field label="内容"><TextArea aria-label="记忆内容" minimumRows={4} value={m.text} onValueChange={text => setMemory({ ...m, text })}/></Field>
      <Field label="来源"><TextField aria-label="记忆来源" value={m.source} onValueChange={source => setMemory({ ...m, source })}/></Field>
      <Select label="记忆范围" value={m.scope} options={[{ value: 'personal', label: '我的全部任务' }, { value: 'agent', label: '指定助手' }, { value: 'root', label: '指定工作根' }]}
        onValueChange={scope => setMemory({ ...m, scope: scope as MemoryEntry['scope'] })}/>
      {m.scope === 'agent' && <Select label="记忆适用助手" value={m.agentId} options={[{ value: '', label: '选择助手' }, ...w.state.agents.map(a => ({ value: a.id, label: a.name }))]}
        onValueChange={agentId => setMemory({ ...m, agentId: String(agentId) })}/>}
      {m.scope === 'root' && <TextField aria-label="记忆工作根" value={m.root} onValueChange={root => setMemory({ ...m, root })}/>}
      <Field label="触发词"><TextField aria-label="记忆触发词" value={m.keywords} onValueChange={keywords => setMemory({ ...m, keywords })}/></Field>
      {memoryProblem(m) && <p role="status">{memoryProblem(m)}</p>}
      <div className="na-actions"><Button actionId="memory.save" label="保存待确认候选" emphasis="primary" availability={memoryProblem(m) ? { kind: 'disabled', reason: memoryProblem(m)! } : undefined} onActivate={saveMemory}/>
        <Button actionId="memory.discard" label="放弃记忆草稿" emphasis="quiet" onActivate={() => setMemory()}/></div>
    </div></SettingsSection>}
    {section === 'knowledge' ? <SettingsSection title="我的知识"><div className="na-library-list">
      {w.state.knowledge.filter(k => `${k.name} ${k.text} ${k.source}`.includes(query)).map(k => <article className="na-library-item" key={k.id}>
        <div><h2>{k.name} · v{k.revision}</h2><small>{k.source} · {k.scope === 'personal' ? '个人范围' : k.root} · {k.status === 'ready' ? '已读取并索引（模拟）' : k.status === 'error' ? '尚不可采用' : '待索引'}</small>
          {k.problem && <p role="status">{k.problem}</p>}<details><summary>正文与历史</summary><pre className="na-history-json">{k.text}</pre>
            {k.history.map(h => <p key={h.revision}>v{h.revision} · {h.source}<br/>{h.text}</p>)}</details></div>
        <div className="na-actions"><Button actionId={`knowledge.edit.${k.id}`} label="编辑" emphasis="quiet" onActivate={() => {
          if (w.state.knowledgeDraft && w.state.knowledgeDraft.id !== k.id) { w.notify('已有知识草稿，请先处理。'); return; }
          setKnowledge(w.state.knowledgeDraft ?? structuredClone(k));
        }}/>
          <Button actionId={`knowledge.index.${k.id}`} label={k.status === 'error' ? '重新索引（模拟）' : '读取并索引（模拟）'} emphasis="secondary"
            onActivate={() => w.setState(s => ({ ...s, knowledge: s.knowledge.map(x => x.id === k.id ? indexKnowledge(x) : x) }))}/>
          <DownloadButton label="导出正文" filename={k.name.endsWith('.txt') ? k.name : `${k.name}.txt`} source={`data:text/plain;charset=utf-8,${encodeURIComponent(k.text)}`}/>
          <Button actionId={`knowledge.remove.${k.id}`} label="移除知识" emphasis="quiet" onActivate={() => {
            w.setState(s => ({ ...s, knowledge: s.knowledge.filter(x => x.id !== k.id),
              agentDraft: s.agentDraft ? { ...s.agentDraft, knowledgeIds: s.agentDraft.knowledgeIds.filter(id => id !== k.id) } : undefined,
              agents: s.agents.map(a => a.knowledgeIds.includes(k.id) ? { ...a, revision: a.revision + 1, knowledgeIds: a.knowledgeIds.filter(id => id !== k.id) } : a) }));
            w.notify('知识已移除，旧轮采用的正文与版本保留。');
          }}/></div>
      </article>)}</div></SettingsSection> : <SettingsSection title="我的记忆"><div className="na-library-list">
      {w.state.memories.filter(m => `${m.text} ${m.source}`.includes(query)).map(m => <article className="na-library-item" key={m.id}>
        <div><h2>记忆 v{m.revision} · {{ candidate: '待确认', confirmed: '已确认', rejected: '已拒绝', forgotten: '已忘记' }[m.status]}</h2><p>{m.text}</p>
          <small>{m.scope === 'agent' ? w.state.agents.find(a => a.id === m.agentId)?.name : m.scope === 'root' ? m.root : '我的全部任务'} · 来源：{m.source} · 触发词 {m.keywords}</small>
          {!!m.history.length && <details><summary>纠正历史</summary>{m.history.map(h => <p key={h.revision}>v{h.revision} · {h.status} · {h.text}</p>)}</details>}</div>
        <div className="na-actions">
          {m.status === 'candidate' && <><Button actionId={`memory.confirm.${m.id}`} label="确认记住" emphasis="primary" onActivate={() => w.setMemoryStatus(m.id, 'confirmed')}/>
            <Button actionId={`memory.reject.${m.id}`} label="拒绝候选" emphasis="quiet" onActivate={() => w.setMemoryStatus(m.id, 'rejected')}/></>}
          <Button actionId={`memory.edit.${m.id}`} label="纠正 / 调整范围" emphasis="quiet" onActivate={() => {
            if (w.state.memoryDraft && w.state.memoryDraft.id !== m.id) { w.notify('已有记忆草稿，请先处理。'); return; }
            setMemory(w.state.memoryDraft ?? structuredClone(m));
          }}/>
          {m.status === 'confirmed' && <Button actionId={`memory.forget.${m.id}`} label="忘记" emphasis="quiet" onActivate={() => w.setMemoryStatus(m.id, 'forgotten')}/>}
        </div>
      </article>)}</div></SettingsSection>}
  </>;
}
