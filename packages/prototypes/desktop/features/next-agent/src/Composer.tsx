import { useEffect, useRef, useState, type RefObject } from 'react';
import { ArrowUp, Ellipsis, FileText, Paperclip, Square, X } from 'lucide-react';
import { Button, Checkbox, Dialog, FieldFrame, Select, TextArea } from '@peers-touch/ui';
import type { Source } from './state';
import type { Workspace } from './useWorkspace';
import { findModel } from './capabilities';
import { ModelPicker, RequestFields } from './ModelControls';
import { prototypeId } from './identity';
import { VoiceComposer } from './VoiceComposer';

export function Composer({ w, inputRef, onOpenTaskTools, parametersRequest }: {
  w: Workspace; inputRef: RefObject<HTMLTextAreaElement | null>; onOpenTaskTools: () => void; parametersRequest: number;
}) {
  const { task: t, patch } = w;
  const file = useRef<HTMLInputElement>(null);
  const [parametersOpen, setParametersOpen] = useState(false);
  useEffect(() => { if (parametersRequest) setParametersOpen(true); }, [parametersRequest]);
  const editing = t.queueEdit;
  async function attach(files: FileList | File[]) {
    const owner = t.id;
    const sources: Source[] = await Promise.all(Array.from(files).map(async f => ({
      id: prototypeId(), name: f.name, readStatus: f.size > 120_000 ? 'too-large'
        : /text|json|csv/.test(f.type) || /\.(md|txt|csv|json)$/i.test(f.name) ? 'ready' : 'unsupported',
      text: f.size > 120_000 ? '文件较大，本原型仅保留文件名，未读取正文。请换成不超过 120 KB 的文本。'
        : /text|json|csv/.test(f.type) || /\.(md|txt|csv|json)$/i.test(f.name) ? await f.text()
          : '本原型保留此资料的选择，暂不解析这种文件的正文。',
    })));
    w.update(owner, task => ({ ...task, sources: [...task.sources, ...sources] }));
    w.notify('资料已选择，发送后读取可解析的正文。无法解析的资料会保留并明确标注。');
  }
  const allowSteer = t.phase === 'running' && t.supportsSteering && !t.human;
  const sendLabel = w.active ? allowSteer && t.inputMode === 'steer' ? '补充当前工作' : '排到下一轮' : '发送';
  return <div className="na-composer-region" onDragOver={event => event.preventDefault()} onDrop={event => {
    event.preventDefault(); void attach(event.dataTransfer.files);
  }}>
    {!!t.queue.length && <details className="na-queue"><summary>{t.queuePaused ? '已暂停的后续输入' : '下一轮'} · {t.queue.length} 条</summary>
      <Button actionId="queue.pause" label={t.queuePaused ? '恢复后续输入' : '暂停后续输入'} emphasis="quiet" density="compact"
        onActivate={() => patch({ queuePaused: !t.queuePaused })}/>
      {editing && <p>后续输入有未保存的修改，保存或放弃修改后再继续处理。</p>}
      {t.queue.map((q, index) => <div className="na-queue-row" key={q.id}><span>{index + 1}. {q.text}{q.reference && <small>引用 {q.reference.name} · v{q.reference.version}</small>}</span>
        <Button actionId={`queue.up.${q.id}`} label="提前" emphasis="quiet" density="compact" availability={index === 0 ? { kind: 'disabled', reason: '已经是第一条待处理输入。' } : undefined} onActivate={() => w.moveQueue(q.id, -1)}/>
        <Button actionId={`queue.down.${q.id}`} label="延后" emphasis="quiet" density="compact" availability={index === t.queue.length - 1 ? { kind: 'disabled', reason: '已经是最后一条待处理输入。' } : undefined} onActivate={() => w.moveQueue(q.id, 1)}/>
        <Button actionId={`queue.edit.${q.id}`} label={editing?.id === q.id ? '继续修改草稿' : '修改'} emphasis="quiet" density="compact"
          onActivate={() => patch({ queueEdit: { id: q.id, text: editing?.id === q.id ? editing.text : q.text, open: true } })}/>
        <Button actionId={`queue.remove.${q.id}`} aria-label="取消这条后续输入" title="取消这条后续输入" leading={<X size={14}/>} emphasis="quiet" density="compact"
          onActivate={() => w.cancelQueue(q.id)}/></div>)}
    </details>}
    {!!t.queueHistory.length && <details className="na-queue"><summary>后续输入记录 · {t.queueHistory.length} 条</summary>
      {t.queueHistory.map(q => <p key={q.id}>{q.status === 'started' ? '已开始' : '已取消'} · {q.text}</p>)}</details>}
    <FieldFrame appearance="composer"><div className="na-composer">
      {t.reference && <div className="na-reference"><div><small>引用 {t.reference.name} · v{t.reference.version}</small><blockquote>{t.reference.text}</blockquote></div>
        <Button actionId="reference.clear" emphasis="quiet" aria-label="移除引用" title="移除引用" leading={<X size={14}/>} onActivate={() => patch({ reference: undefined })}/></div>}
      {!!t.sources.length && <div className="na-attachments">{t.sources.map(s => <span key={s.id}>
        <Button actionId={`attachment.open.${s.id}`} label={s.name} emphasis="quiet" density="compact" leading={<FileText size={13}/>} onActivate={() => w.openObject('source', s.id)}/>
        <small>{s.readStatus === 'too-large' || s.readStatus === 'unsupported' ? '未解析' : '下次可用'}</small>
        <Button actionId={`attachment.remove.${s.id}`} emphasis="quiet" density="compact" aria-label={`移除 ${s.name}`} title={`移除 ${s.name}`}
          leading={<X size={12}/>} onActivate={() => w.removeSource(s.id)}/>
      </span>)}</div>}
      <TextArea ref={inputRef} aria-label="任务输入" placeholder={t.phase === 'empty' ? '描述目标，或把资料拖进来…'
        : w.active ? '补充要求，或写下下一轮想做的事…' : '继续聊，或告诉我哪里需要修改…'}
        value={t.draft} onValueChange={draft => patch({ draft })} framing="embedded" minimumRows={2} maximumRows={6} autoGrow
        onEnter={event => { if (!event.shiftKey) { event.preventDefault(); w.send(); } }}/>
      <div className="na-composer-tools">
        <Button actionId="attachment.add" aria-label="添加资料" title="添加资料" emphasis="quiet" leading={<Paperclip size={18}/>} onActivate={() => file.current?.click()}/>
        <VoiceComposer w={w}/>
        <input ref={file} type="file" hidden multiple onChange={event => {
          if (event.target.files) void attach(event.target.files);
          event.target.value = '';
        }}/>
        {w.active ? <Select label="这条输入如何使用" appearance="ghost" density="compact" value={allowSteer ? t.inputMode : 'queue'}
            options={[{ value: 'queue', label: '下一轮再做' }, { value: 'steer', label: '补充当前工作',
              availability: allowSteer ? undefined : { kind: 'disabled', reason: t.human ? '页面由你接管，交还后可以补充当前工作。' : '当前状态或此助手不支持中途调整，可以留给下一轮。' } }]}
            onValueChange={mode => { if (mode === 'queue' || mode === 'steer') patch({ inputMode: mode }); }}/>
            : null}
        <Button actionId="task.more" aria-label="更多任务工具" title="更多任务工具" emphasis="quiet"
          leading={<Ellipsis size={18}/>} onActivate={onOpenTaskTools}/>
        <span className="na-fill"/>
        <ModelPicker value={t.modelOverride} inherited={w.state.defaultModel}
          onChange={selected => { const model = selected ? findModel(selected) : undefined;
            patch({ modelOverride: selected, requestOverride: selected ? { ...(t.requestOverride ?? w.state.defaultRequest),
              maxOutputTokens: Math.min((t.requestOverride ?? w.state.defaultRequest).maxOutputTokens, model?.output ?? 8192),
              temperature: model?.temperature ? (t.requestOverride ?? w.state.defaultRequest).temperature : undefined } : undefined });
            w.notify('模型选择已保存到本任务，下一轮采用；当前轮模型保持不变。'); }}/>
        {w.active && !['paused', 'offline', 'reconcile', 'stopping'].includes(t.phase) &&
          <Button actionId="run.stop" label="停止" emphasis="quiet" density="compact" leading={<Square size={13}/>} onActivate={w.stop}/>}
        <Button actionId="input.send" aria-label={sendLabel} title={sendLabel} emphasis="primary" leading={<ArrowUp size={18}/>}
          availability={t.archived ? { kind: 'disabled', reason: '先在会话管理恢复任务，草稿仍保留。' } : w.capabilityProblem ? { kind: 'disabled', reason: w.capabilityProblem } : w.unavailable ? { kind: 'disabled', reason: '助手无法连接，输入与资料已保留。' } : !t.draft.trim()
            ? { kind: 'disabled', reason: '先写下目标或补充要求。' } : undefined} onActivate={w.send}/>
      </div>
    </div></FieldFrame>
    {w.active && !allowSteer && t.phase === 'running' && <p className="na-input-hint">{t.human ? '页面由你接管，后续要求会保留到下一轮。' : '此助手暂不支持中途调整，可以停止或留给下一轮。'}</p>}
    {['question', 'approval'].includes(t.phase) && <p className="na-input-hint">先在对话里回答当前请求；这里的补充会留给下一轮。</p>}
    <Dialog open={parametersOpen} title="本任务模型与参数" closeLabel="返回任务" onDismiss={() => setParametersOpen(false)}>
      <RequestFields selection={t.modelOverride ?? w.state.defaultModel} request={t.requestOverride ?? w.state.defaultRequest}
        onSelection={modelOverride => patch({ modelOverride })}
        onRequest={requestOverride => patch({ requestOverride })}/>
      <Button actionId="model.topic-inherit" label="清除覆盖，恢复账户默认" emphasis="quiet" onActivate={() => {
        patch({ modelOverride: undefined, requestOverride: undefined }); setParametersOpen(false);
        w.notify('已恢复继承账户默认；当前轮采用快照保持不变。');
      }}/>
    </Dialog>
    {t.phase === 'empty' && !!w.availableMemories.length && <details className="na-input-hint"><summary>本次参考的记忆</summary>
      {w.availableMemories.map(m => <Checkbox key={m.id} label={`本次参考：${m.text}`} checked={!t.memoryExcluded && !t.memoryExcludedIds.includes(m.id)}
        onChange={event => patch({ memoryExcludedIds: event.target.checked ? t.memoryExcludedIds.filter(id => id !== m.id) : [...new Set([...t.memoryExcludedIds, m.id])] })}/>)}
    </details>}
    <Dialog open={!!editing && editing.open !== false} title="修改后续输入" closeLabel="返回，保留修改草稿" onDismiss={() => {
      if (editing) { patch({ queueEdit: { ...editing, open: false } }); w.notify('修改草稿已保留，可再次点修改继续。'); }
    }}
      footer={<Button actionId="queue.save" label="保存修改" emphasis="primary" availability={!editing?.text.trim() ? { kind: 'disabled', reason: '写下后续要求，或返回取消这条输入。' } : undefined}
        onActivate={() => {
          if (!editing) return;
          if (!t.queue.some(q => q.id === editing.id)) {
            w.notify('这条输入已经开始处理或被取消，修改文字仍保留。可以复制到任务输入继续补充。');
            return;
          }
          patch({ queue: t.queue.map(q => q.id === editing.id ? { ...q, text: editing.text } : q), queueEdit: undefined });
        }}/>} >
      <TextArea aria-label="后续输入" value={editing?.text ?? ''} onValueChange={text => editing && patch({ queueEdit: { ...editing, text } })} minimumRows={4}/>
      <Button actionId="queue.discard-edit" label="放弃这次修改，保留原输入" emphasis="quiet" onActivate={() => patch({ queueEdit: undefined })}/>
    </Dialog>
  </div>;
}
