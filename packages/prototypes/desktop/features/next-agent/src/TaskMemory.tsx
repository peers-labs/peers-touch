import { Button, Checkbox, Field, TextArea } from '@peers-touch/ui';
import type { Workspace } from './useWorkspace';

export function TaskMemory({ w }: { w: Workspace }) {
  const t = w.task;
  const candidates = w.state.memories.filter(m => m.sourceTaskId === t.id && m.status === 'candidate');
  return <section>
    <h3>本轮采用的记忆</h3>
    {t.agentSnapshot?.memories?.length ? t.agentSnapshot.memories.map(m => <p key={m.id}>{m.text}<br/>
      <small>v{m.revision} · 来源：{m.source} · {m.scope}</small></p>) : <p>这轮没有采用已确认记忆。</p>}
    <h3>下一轮参考范围</h3>
    <Checkbox label="下一轮不参考任何记忆" checked={!!t.memoryExcluded} onChange={event => w.patch({ memoryExcluded: event.target.checked })}/>
    {w.availableMemories.map(m => <Checkbox key={m.id} label={`下一轮参考：${m.text}`} checked={!t.memoryExcluded && !t.memoryExcludedIds.includes(m.id)}
      onChange={event => w.patch({ memoryExcluded: false, memoryExcludedIds: event.target.checked ? t.memoryExcludedIds.filter(id => id !== m.id) : [...new Set([...t.memoryExcludedIds, m.id])] })}/>)}
    <Field label="提出需要记住的内容"><TextArea aria-label="任务记忆候选" minimumRows={3} value={t.memoryCandidateDraft ?? ''}
      onValueChange={memoryCandidateDraft => w.patch({ memoryCandidateDraft })}/></Field>
    <Button actionId="memory.propose" label="保存待确认候选" emphasis="secondary" availability={!t.memoryCandidateDraft?.trim()
      ? { kind: 'disabled', reason: '填写希望后续记住的内容。' } : undefined} onActivate={w.proposeMemory}/>
    {candidates.map(m => <div className="na-library-editor" key={m.id}><p>候选：{m.text}</p><small>{m.source} · 仅此助手</small>
      <div className="na-actions"><Button actionId={`memory.confirm.${m.id}`} label="确认记住" emphasis="primary" onActivate={() => w.setMemoryStatus(m.id, 'confirmed')}/>
        <Button actionId={`memory.reject.${m.id}`} label="拒绝候选" emphasis="quiet" onActivate={() => w.setMemoryStatus(m.id, 'rejected')}/></div></div>)}
  </section>;
}
