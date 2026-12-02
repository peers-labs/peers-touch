import { useEffect, useRef, useState } from 'react';
import { Button, Checkbox, Dialog, DownloadButton, Field, Markdown, RadioGroup, Select, TextArea, TextField } from '@peers-touch/ui';
import { artifactFiles, fileProblem, unifiedDiff } from './artifacts';
import { currentCriteria, resultName, resultText } from './state';
import type { Workspace } from './useWorkspace';

export function ArtifactWorkbench({ w, onQuote }: { w: Workspace; onQuote: () => void }) {
  const t = w.task, revision = t.versions.find(v => v.version === t.viewedVersion), version = revision?.version ?? t.version;
  const files = artifactFiles(t, revision), file = files.find(f => f.path === t.selectedFile) ?? files.find(f => t.openObject === 'diff' && f.path.endsWith('.ts')) ?? files[0];
  const prior = [...t.versions].reverse().find(v => v.version < version);
  const previous = prior && artifactFiles(t, prior).find(f => f.path === file.path);
  const [compare, setCompare] = useState(t.openObject === 'diff');
  const [selection, setSelection] = useState('');
  const [paragraphs, setParagraphs] = useState(false), [paragraph, setParagraph] = useState('0');
  const [restore, setRestore] = useState(false), [confirmed, setConfirmed] = useState(false);
  const document = useRef<HTMLElement>(null), upload = useRef<HTMLInputElement>(null);
  const current = !revision;
  const text = file.content, segments = text.split('\n\n').filter(p => p.trim());
  const editTarget = t.editPath ?? resultName(t);
  const latest = artifactFiles(t).find(f => f.path === editTarget)?.content ?? resultText(t);
  const blocked = w.active || t.resultEdit !== undefined || t.outcome === 'unknown';
  useEffect(() => { setSelection(''); setParagraph('0'); }, [t.id, file.path, version]);
  const quote = (value: string) => { w.quote(value, version, file.path); setSelection(''); setParagraphs(false); onQuote(); };
  const capture = () => { const s = window.getSelection(); if (s && document.current?.contains(s.anchorNode) && document.current?.contains(s.focusNode)) setSelection(s.toString().trim().slice(0, 6000)); };
  return <div className="na-artifacts">
    <div className="na-actions">
      <Select label="成果文件" value={file.path} options={files.map(f => ({ value: f.path, label: f.path }))}
        onValueChange={path => w.patch({ selectedFile: String(path) })}/>
      <Select label="成果版本" value={version} options={[...t.versions.map(v => ({ value: v.version, label: `v${v.version} · 历史版` })), { value: t.version, label: `v${t.version} · 当前版` }]}
        onValueChange={v => w.patch({ viewedVersion: v === t.version ? undefined : Number(v) })}/>
      <Button actionId="artifact.compare" label={compare ? '返回正文' : '比较版本'} emphasis="quiet" onActivate={() => setCompare(!compare)}/>
      <Button actionId="artifact.edit" label={t.editing ? '返回阅读' : t.resultEdit !== undefined ? '继续修订草稿' : '直接修订'} emphasis="quiet"
        availability={!current || w.active ? { kind: 'disabled', reason: '回到当前版并结束当前轮后修订。' } : undefined}
        onActivate={() => t.editing ? w.patch({ editing: false }) : w.patch({ selectedFile: t.resultEdit !== undefined ? editTarget : file.path,
          resultEdit: t.resultEdit ?? text, editPath: t.editPath ?? file.path, editBase: t.editBase ?? t.version, editOriginal: t.editOriginal ?? text, editing: true })}/>
    </div>
    <p className="na-muted">{files.length} 个文件 · v{version} · {file.origin === 'human' ? '人工修订' : file.origin === 'feedback' ? '根据选段反馈' : file.origin === 'restore' ? `恢复自 v${file.restoredFrom}` : file.origin === 'agent' ? '助手输出（模拟）' : '文本导入'}
      {file.turnId ? ` · 第 ${t.turns.findIndex(turn => turn.id === file.turnId) + 1} 轮` : ''} {file.time}</p>
    {t.resultEdit !== undefined && t.editBase !== t.version && <section className="na-conflict" aria-label="修订冲突">
      <strong>{editTarget} 的草稿基于 v{t.editBase}，当前是 v{t.version}</strong><p>两份都保留。合并只处理没有重叠的段落。</p>
      <details><summary>并排核对当前稿与我的草稿</summary><div className="na-comparison"><pre>{latest}</pre><pre>{t.resultEdit}</pre></div></details>
      <div className="na-actions"><Button actionId="conflict.merge" label="把我的修订合入当前稿" onActivate={() => w.resolveEdit('merge')}/>
        <Button actionId="conflict.draft" label="以我的草稿另存一版" onActivate={() => w.resolveEdit('draft')}/>
        <Button actionId="conflict.discard" label="放弃草稿，使用助手稿" emphasis="quiet" onActivate={() => w.resolveEdit('discard')}/></div>
    </section>}
    {current && t.editing && t.resultEdit !== undefined && file.path === editTarget ? <div className="na-editing">
      <p>修订 {file.path} · 基于 v{t.editBase}。切换文件或刷新保留草稿。</p>
      <TextArea aria-label="成果修订" value={t.resultEdit} minimumRows={14} onValueChange={resultEdit => w.patch({ resultEdit })}/>
      <Button actionId="artifact.save" label="保存新版本" emphasis="primary" availability={t.editBase !== t.version || w.active
        ? { kind: 'disabled', reason: '先核对基础版本并结束当前轮，文字保留。' } : undefined} onActivate={w.saveRevision}/>
    </div> : <article className={compare ? 'na-diff' : 'na-document'} ref={document} onPointerUp={capture} onKeyUp={capture} tabIndex={0}>
      {compare ? <><p className="na-muted">{prior ? `相对 v${prior.version}` : '相对首次修改前'} · 基于所选文件字节的模拟 Diff</p>
        <pre>{unifiedDiff(file.path, previous?.content ?? file.before ?? '', text)}</pre></>
        : file.path.endsWith('.md') ? <Markdown content={text}/> : <pre className="na-file-content">{text}</pre>}
    </article>}
    {!!selection && <div className="na-selectionbar"><span>已选 {selection.length} 字 · {file.path} · v{version}</span>
      <Button actionId="selection.quote" label="针对这段补充" onActivate={() => quote(selection)}/></div>}
    <div className="na-document-actions">
      <Button actionId="paragraph.choose" label="选择段落，继续修改" emphasis="quiet" onActivate={() => setParagraphs(true)}/>
      <DownloadButton label="下载这版" filename={`${file.path.split('/').pop()}-v${version}`} source={`data:text/plain;charset=utf-8,${encodeURIComponent(text)}`}/>
      <DownloadButton label="导出全部文件与版本" filename={`${t.title}.artifacts.json`}
        source={`data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify({ format: 'peers-prototype-artifacts', simulation: true,
          taskId: t.id, version, files, versions: t.versions, criteria: currentCriteria(t), checkedVersion: t.checkedVersion, acceptedVersion: t.acceptedVersion }, null, 2))}`}/>
    </div>
    <details className="na-activity"><summary>添加文本成果</summary>
      <p className="na-muted">导入可读文本或手写文件，保存为本任务的模拟成果；不写入真实磁盘。</p>
      <Button actionId="artifact.import" label="选择文本文件" onActivate={() => upload.current?.click()}/>
      <input hidden ref={upload} type="file" accept=".txt,.md,.json,.csv,.ts,.js,.py,.sh" onChange={async event => {
        const picked = event.target.files?.[0], id = t.id;
        if (!picked) return;
        if (picked.size > 512000) { w.patch({ artifactProblem: '文本文件超过 512 KB，原草稿保留。' }); return; }
        const content = await picked.text(); w.update(id, old => ({ ...old, fileDraft: { path: picked.name, content }, artifactProblem: undefined }));
      }}/>
      <Field label="成果相对路径"><TextField aria-label="成果相对路径" value={t.fileDraft?.path ?? ''} onValueChange={path => w.patch({ fileDraft: { path, content: t.fileDraft?.content ?? '' } })}/></Field>
      <TextArea aria-label="新文件正文" minimumRows={4} value={t.fileDraft?.content ?? ''} onValueChange={content => w.patch({ fileDraft: { path: t.fileDraft?.path ?? '', content } })}/>
      {t.artifactProblem && <p role="status">{t.artifactProblem}</p>}
      <Button actionId="artifact.add" label="保存文本成果" availability={w.active || !t.fileDraft || fileProblem(t.fileDraft.path)
        ? { kind: 'disabled', reason: fileProblem(t.fileDraft?.path ?? '') ?? '结束当前轮后保存，文件草稿保留。' } : undefined} onActivate={w.addArtifact}/>
    </details>
    {!!(revision?.sources ?? t.runSources).length && <details className="na-activity"><summary>本版资料快照</summary>
      {(revision?.sources ?? t.runSources).map(s => <Button key={s.id} actionId={`artifact.source.${s.id}`} label={s.name} emphasis="quiet"
        onActivate={() => w.openObject('source', `snapshot:${version}:${s.id}`)}/>)}</details>}
    <section className="na-artifact-check" aria-label="当前版本检查"><div>
      <strong>{revision ? `历史版 · ${revision.checked ? '曾完成规则检查' : '未检查'} · ${revision.accepted ? '曾采用' : '未采用'}`
        : t.checkedVersion === version ? '规则检查完成，仍需逐份阅读确认' : '这版尚未通过检查'}</strong>
      <p>{revision?.criteria ?? currentCriteria(t)}</p>
      {(revision?.checks ?? t.checks).map(c => <p key={c.label} data-check={c.label} data-status={c.status}>{c.status === 'pass' ? '✓' : c.status === 'fail' ? '未通过' : '待你确认'} · {c.label}<br/>{c.detail}</p>)}
      {current && t.checkedVersion === version && <Checkbox label="我已阅读，确认满足本次要求" checked={!!t.humanConfirmed}
        onChange={event => w.patch({ humanConfirmed: event.target.checked, acceptedVersion: undefined })}/>}
    </div></section>
    <div className="na-actions">
      {current && t.phase === 'review' && <Button actionId="artifact.check" label={t.checks.length ? '重新检查这版' : '按本次要求检查'} onActivate={w.check}/>}
      <Button actionId="artifact.accept" label={t.acceptedVersion === version ? '已采用这版' : '采用这版'} emphasis="primary"
        availability={!current || t.phase !== 'review' || t.checkedVersion !== version || !t.humanConfirmed || t.resultEdit !== undefined
          ? { kind: 'disabled', reason: '回到当前版，保存草稿、检查并逐份阅读确认后采用。' } : undefined}
        onActivate={() => w.patch({ acceptedVersion: version })}/>
      {revision && <Button actionId="artifact.restore" label="恢复这版成果" availability={blocked
        ? { kind: 'disabled', reason: '先结束当前轮、核对未知操作并处理人工草稿。' } : undefined}
        onActivate={() => { setConfirmed(false); setRestore(true); }}/>}
    </div>
    <details className="na-activity"><summary>分支与会话来源</summary>
      <p>{t.forkedFrom ? `从任务 ${t.forkedFrom.taskId} 的轮次 ${t.forkedFrom.turnId} 分叉。` : '当前任务是源会话。'}执行工作根：{t.workRoot}。这里的分支是会话分叉，未创建真实 Git 分支。</p>
      {t.turns.filter(turn => turn.endedAt).map((turn, i) => <Button key={turn.id} actionId={`artifact.fork.${turn.id}`} label={`从第 ${i + 1} 轮分叉`}
        onActivate={() => w.forkSession(turn.id)}/>)}
      {w.state.tasks.filter(other => other.forkedFrom?.taskId === t.id).map(other => <Button key={other.id} actionId={`artifact.branch.${other.id}`} label={other.title}
        onActivate={() => w.setState(s => ({ ...s, selectedId: other.id }))}/>)}
    </details>
    <Dialog open={paragraphs} title="选择要修改的段落" closeLabel="返回正文" onDismiss={() => setParagraphs(false)}
      footer={<Button actionId="paragraph.quote" label="引用这段" onActivate={() => quote(segments[Number(paragraph)] ?? '')}/>}>
      <RadioGroup label="文档段落" value={paragraph} onValueChange={setParagraph} options={segments.map((p, i) => ({ value: String(i), label: p.slice(0, 140) }))}/>
    </Dialog>
    <Dialog open={restore} title={`恢复 v${version} 的成果副本`} closeLabel="保留当前版" onDismiss={() => setRestore(false)}
      footer={<Button actionId="artifact.restore-confirm" label="确认恢复并新建版本" emphasis="primary" availability={!confirmed || blocked
        ? { kind: 'disabled', reason: '阅读恢复范围并确认；当前轮和人工草稿必须先结束。' } : undefined}
        onActivate={() => { w.restoreArtifact(version); setRestore(false); }}/>}>
      <p>用这版的 {files.length} 个文件新建版本。当前稿、旧版与会话保留；检查与采用失效。历史版之后新增的文件只留在历史中。</p>
      <p>原型只恢复本任务的成果副本。真实磁盘、Git 分支、终端进程、已发送网络请求和工具副作用没有回滚；需要在执行位置单独核对。</p>
      <Checkbox label="我已理解恢复范围及未回滚的操作" checked={confirmed} onChange={event => setConfirmed(event.target.checked)}/>
    </Dialog>
  </div>;
}
