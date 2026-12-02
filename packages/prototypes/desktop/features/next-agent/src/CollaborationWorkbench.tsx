import { Button, Checkbox, Field, Select, TextArea, TextField } from '@peers-touch/ui';
import type { Workspace } from './useWorkspace';
import { prototypeId } from './identity';
import type { PlanStep } from './state';
import type { QuestionField } from './questions';

const statuses = [{ value: 'pending', label: '待做' }, { value: 'working', label: '进行中' }, { value: 'done', label: '已完成' }, { value: 'cancelled', label: '已取消' }];
export function CollaborationWorkbench({ w }: { w: Workspace }) {
  const t = w.task, draft = t.todoDraft;
  const fields = t.questionDraft ?? [];
  const fieldChange = (key: string, patch: Partial<QuestionField>) => w.patch({ questionDraft: fields.map(f => f.key === key ? { ...f, ...patch } : f) });
  return <div className="na-profile-form" data-collaboration-workbench>
    <h2>待办与协作</h2><p>待办状态独立于成果检查。协作输出回到同一任务，不代表已通过验收。</p>
    {t.plan.map(p => <section key={p.id} className="na-library-item">
      <strong>{p.title} · {statuses.find(s => s.value === p.status)?.label}</strong><p>{p.detail}</p>
      <small>{p.assignee ? `委派给 ${p.assignee}（模拟）` : p.origin === 'user' ? '你添加的待办' : '本轮行动计划'} · v{p.revision ?? 1}</small>
      <div className="na-actions"><Button actionId={`todo.edit.${p.id}`} label="编辑" emphasis="quiet" onActivate={() => w.patch({ todoDraft: { ...p } })}/>
        <Button actionId={`todo.cancel.${p.id}`} label="取消待办" emphasis="quiet" onActivate={() => w.patch({ plan: t.plan.map(x => x.id === p.id ? { ...x, status: 'cancelled' } : x) })}/></div>
      {p.output && <pre>{p.output}</pre>}
      {p.assignee && <><TextArea aria-label={`协作结果：${p.title}`} value={t.todoResults?.[p.id] ?? ''}
        onValueChange={value => w.patch({ todoResults: { ...t.todoResults, [p.id]: value } })}/>
        <Button actionId={`todo.result.${p.id}`} label="回填协作结果" availability={!t.todoResults?.[p.id]?.trim()
          ? { kind: 'disabled', reason: '填写协作结果后回到当前任务。' } : undefined} onActivate={() => w.receiveTodo(p.id)}/></>}
      {!!p.history?.length && <details><summary>修改记录</summary>{p.history.map((x, i) => <p key={i}>v{x.revision} · {x.title} · {x.status}</p>)}</details>}
    </section>)}
    <Button actionId="todo.add" label="添加待办" onActivate={() => w.patch({ todoDraft: { id: prototypeId(), title: '', detail: '', status: 'pending', origin: 'user' } })}/>
    {draft && <section className="na-profile-form">
      <Field label="待办名称"><TextField aria-label="待办名称" value={draft.title} onValueChange={title => w.patch({ todoDraft: { ...draft, title } })}/></Field>
      <Field label="待办说明"><TextArea aria-label="待办说明" value={draft.detail} onValueChange={detail => w.patch({ todoDraft: { ...draft, detail } })}/></Field>
      <Select label="待办状态" value={draft.status} options={statuses} onValueChange={status => w.patch({ todoDraft: { ...draft, status: status as PlanStep['status'] } })}/>
      <TextField aria-label="委派给" placeholder="协作助手名称（可选，模拟）" value={draft.assignee ?? ''} onValueChange={assignee => w.patch({ todoDraft: { ...draft, assignee } })}/>
      <Button actionId="todo.save" label="保存待办" emphasis="primary" availability={!draft.title.trim() ? { kind: 'disabled', reason: '请填写待办名称。' } : undefined} onActivate={w.saveTodo}/>
      <Button actionId="todo.draft-cancel" label="放弃编辑" emphasis="quiet" onActivate={() => w.patch({ todoDraft: undefined })}/>
    </section>}
    <details className="na-profile-advanced"><summary>结构化提问演练</summary>
      <p>用不同字段演练 Agent / 工具返回的动态表单。未连接真实模型；原始请求、答案和取消回执留在当前任务。</p>
      {fields.map(f => <section key={f.key} className="na-profile-form">
        <TextField aria-label={`问题标题 ${f.key}`} value={f.title} onValueChange={title => fieldChange(f.key, { title })}/>
        <Select label={`问题类型 ${f.key}`} value={f.type} options={[{ value: 'text', label: '文本' }, { value: 'number', label: '整数' }, { value: 'single', label: '单选' }, { value: 'multi', label: '多选' }]}
          onValueChange={type => fieldChange(f.key, { type: type as QuestionField['type'] })}/>
        <Checkbox label={`必填 ${f.key}`} checked={!!f.required} onChange={e => fieldChange(f.key, { required: e.target.checked })}/>
        {(f.type === 'single' || f.type === 'multi') && <><TextField aria-label={`问题选项 ${f.key}`} placeholder="选项用逗号分隔"
          value={f.options?.map(o => o.label).join(',') ?? ''} onValueChange={value => fieldChange(f.key, { options: value.split(/[,，]/).filter(x => x.trim()).map(x => ({ value: x.trim(), label: x.trim() })) })}/>
          <Checkbox label={`允许自由答案 ${f.key}`} checked={!!f.custom} onChange={e => fieldChange(f.key, { custom: e.target.checked })}/></>}
        {f.type === 'number' && <div className="na-brief-fields"><TextField aria-label={`最小值 ${f.key}`} value={String(f.minimum ?? 0)} onValueChange={value => fieldChange(f.key, { minimum: Number(value) })}/>
          <TextField aria-label={`最大值 ${f.key}`} value={String(f.maximum ?? 100)} onValueChange={value => fieldChange(f.key, { maximum: Number(value) })}/></div>}
        <Button actionId={`ask.remove.${f.key}`} label="移除问题" emphasis="quiet" onActivate={() => w.patch({ questionDraft: fields.filter(x => x.key !== f.key) })}/>
      </section>)}
      <Button actionId="ask.add" label="添加问题" onActivate={() => w.patch({ questionDraft: [...fields, { key: prototypeId(), title: '', type: 'text', required: true }] })}/>
      <Button actionId="ask.start" label="发起问答（模拟）" emphasis="primary" availability={!fields.length || fields.some(f => !f.title.trim() || ((f.type === 'multi' || f.type === 'single') && !f.options?.length))
        ? { kind: 'disabled', reason: '至少添加一个具名问题；选择题需要选项。' } : w.active ? { kind: 'disabled', reason: '先回答或停止当前轮，再演练新的提问。' } : undefined} onActivate={w.askCustom}/>
    </details>
    {!!t.questionReceipts.length && <details><summary>问答回执 · {t.questionReceipts.length} 项</summary>
      {t.questionReceipts.map((q, index) => <section key={`${q.id}:${index}`}><strong>{q.title} · {q.status}</strong><pre>{JSON.stringify(q.values, null, 2)}</pre>
        <small>{q.cancelMessage ?? '答案已返回同一轮'}</small></section>)}</details>}
  </div>;
}
