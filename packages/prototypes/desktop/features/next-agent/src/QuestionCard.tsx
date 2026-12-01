import { Button, Checkbox, Field, RadioGroup, TextArea, TextField } from '@peers-touch/ui';
import type { Workspace } from './useWorkspace';
import { questionErrors } from './questions';

export function QuestionCard({ w }: { w: Workspace }) {
  const q = w.task.question;
  if (!q || q.status !== 'pending') return null;
  const update = (key: string, value: string | string[]) => w.patch({ question: { ...q, values: { ...q.values, [key]: value },
    errors: { ...q.errors, [key]: '' } } });
  const unavailable = w.unavailable ? { kind: 'disabled' as const, reason: '连接不可用，已填答案保留。' } : undefined;
  const errors = questionErrors(q);
  return <section className="na-decision" aria-label="结构化问答">
    <span className="na-eyebrow">需要你补充 · {q.fields.length} 项</span><h2>{q.title}</h2>
    <p>填写后一起返回当前轮。自由答案和未提交内容会保留。</p>
    <div className="na-profile-form">{q.fields.map(f => {
      const value = q.values[f.key] ?? (f.type === 'multi' ? [] : '');
      const scalar = Array.isArray(value) ? '' : value;
      const values = Array.isArray(value) ? value : [];
      const custom = f.type === 'multi' ? values.filter(v => !f.options?.some(o => o.value === v)).join('、')
        : f.options?.some(o => o.value === scalar) ? '' : scalar;
      return <Field key={f.key} label={f.title} description={f.description} required={f.required}
        validation={q.errors[f.key] ? { state: 'invalid', message: q.errors[f.key] } : undefined}>
        <div>{f.type === 'multi' ? f.options?.map(o => <Checkbox key={o.value} label={`${f.title}：${o.label}`} checked={values.includes(o.value)}
          onChange={event => update(f.key, event.target.checked ? [...values, o.value] : values.filter(v => v !== o.value))}/>)
          : f.type === 'single' ? <RadioGroup label={f.title} value={scalar} options={f.options ?? []} onValueChange={value => update(f.key, String(value))}/>
            : <TextField aria-label={f.title} inputMode={f.type === 'number' ? 'numeric' : undefined} value={scalar} onValueChange={value => update(f.key, value)}
              aria-invalid={!!q.errors[f.key]}/>}
          {f.custom && <TextField aria-label={`${f.title}自由答案`} placeholder="填写自己的答案" value={custom}
            onValueChange={value => update(f.key, f.type === 'multi' ? [...values.filter(v => f.options?.some(o => o.value === v)), ...(value.trim() ? [value] : [])] : value)}/>}
        </div>
      </Field>;
    })}</div>
    <div className="na-actions"><Button actionId={q.purpose === 'brief' ? 'brief.confirm' : 'ask.answer'}
      label={q.purpose === 'brief' ? '按这个安排，开始' : '确认，继续'} emphasis="primary" availability={unavailable} onActivate={w.answer}/>
      <Button actionId="ask.validate" label="检查填写" emphasis="quiet" onActivate={() => w.patch({ question: { ...q, errors } })}/>
      <Button actionId="ask.cancel" label="取消提问，保留答案" emphasis="quiet" onActivate={() => w.cancelQuestion(false)}/></div>
    <details className="na-profile-advanced"><summary>无法回答，给助手反馈</summary>
      <TextArea aria-label="取消提问的反馈" value={q.cancelMessage ?? ''} onValueChange={cancelMessage => w.patch({ question: { ...q, cancelMessage } })}/>
      <Button actionId="ask.feedback" label="发送反馈后继续" availability={!q.cancelMessage?.trim() ? { kind: 'disabled', reason: '先填写反馈；直接取消会暂停本轮。' } : unavailable}
        onActivate={() => w.cancelQuestion(true)}/></details>
  </section>;
}
