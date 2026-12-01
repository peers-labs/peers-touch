import { useLayoutEffect, useRef } from 'react';
import { ArrowLeft, FileText, X } from 'lucide-react';
import { Button, Field, TextArea } from '@peers-touch/ui';
import { currentCriteria } from './state';
import type { Workspace } from './useWorkspace';
import { ToolWorkbench } from './ToolWorkbench';
import { TaskMemory } from './TaskMemory';
import { CollaborationWorkbench } from './CollaborationWorkbench';
import { ExecutionSettings } from './ExecutionSettings';
import { TerminalWorkbench } from './TerminalWorkbench';
import { BrowserWorkbench } from './BrowserWorkbench';
import { ArtifactWorkbench } from './ArtifactWorkbench';
import { GoalWorkbench } from './GoalWorkbench';

export function ObjectView({ w, onQuote }: { w: Workspace; onQuote: () => void }) {
  const { task: t, patch } = w;
  const body = useRef<HTMLDivElement>(null);
  const sourceKey = t.sourceId?.split(':'), snapshot = sourceKey?.[0] === 'snapshot';
  const sourceVersion = snapshot ? Number(sourceKey[1]) : t.version;
  const snapshotSourceId = sourceKey?.slice(2).join(':');
  const source = snapshot ? (sourceVersion === t.version ? t.runSources : t.versions.find(v => v.version === sourceVersion)?.sources ?? [])
    .find(s => s.id === snapshotSourceId) : t.sources.find(s => s.id === t.sourceId);
  const object = t.openObject ?? 'document', artifact = object === 'document' || object === 'diff';
  const title = artifact ? '成果与版本' : object === 'goal' ? '持续目标' : object === 'execution' ? '工作根与权限' : object === 'collaboration' ? '待办与协作'
    : object === 'tools' ? '工具与资源' : object === 'terminal' ? '终端' : object === 'browser' ? '浏览器' : object === 'source' ? source?.name ?? '资料' : '资料与要求';
  useLayoutEffect(() => { if (body.current) body.current.scrollTop = t.objectScroll; }, [t.id, object]);
  return <aside className="na-object" aria-label={`阅读 ${title}`}>
    <header className="na-object-head"><Button actionId="object.back" emphasis="quiet" aria-label="返回对话" title="返回对话"
      leading={<ArrowLeft size={16}/>} onActivate={() => patch({ objectOpen: false })}/>
      <div className="na-object-title"><FileText size={16}/><strong>{title}</strong></div>
      <Button actionId="object.close" emphasis="quiet" aria-label={`关闭 ${title}`} title="关闭查看" leading={<X size={16}/>}
        onActivate={() => patch({ objectOpen: false })}/></header>
    <div className="na-object-body" ref={body} onScroll={event => patch({ objectScroll: event.currentTarget.scrollTop })}>
      {artifact ? <ArtifactWorkbench w={w} onQuote={onQuote}/> : object === 'goal' ? <GoalWorkbench w={w}/> : object === 'execution' ? <ExecutionSettings w={w}/>
        : object === 'collaboration' ? <CollaborationWorkbench w={w}/> : object === 'tools' ? <ToolWorkbench w={w}/>
        : object === 'context' ? <div className="na-context">
        {t.agentSnapshot && <section><h3>本轮采用的我的助手</h3><p>{t.agentSnapshot.name} · v{t.agentSnapshot.revision} · {t.agentSnapshot.model}</p>
          <p className="na-muted">模型来自{t.agentSnapshot.modelSource === 'topic' ? '本任务覆盖' : '账户默认'}；Profile 不设置普通 Chat 模型。</p>
          <p className="na-muted">{t.agentSnapshot.modelSelection.providerId}/{t.agentSnapshot.modelSelection.modelId} · {t.agentSnapshot.modelSelection.variant ?? '标准'}
            {t.agentSnapshot.request && ` · 最大输出 ${t.agentSnapshot.request.maxOutputTokens} · 参数来自${t.agentSnapshot.requestSource === 'topic' ? '本任务' : '账户默认'}`}</p>
          <p className="na-muted">SOUL.md：{t.agentSnapshot.soul || '默认身份规则'}；AGENTS.md：{t.agentSnapshot.instructions || '默认工作规则'}。下一轮重新读取配置；当前依据保持快照。</p>
          <p className="na-muted">工作模式：{t.agentSnapshot.mode === 'plan' ? '只计划' : '执行'} · 每轮步骤预算 {t.agentSnapshot.maxSteps ?? 12}。</p>
          <p className="na-muted">可用能力：{t.agentSnapshot.extensions.map(e => `${e.kind} / ${e.name}`).join('、') || '内建能力'}。绑定不表示本次已调用，活动记录显示实际模拟消费。</p>
        </section>}
        <h2>这件事要怎么完成</h2><Field label="结果与检查范围"><TextArea aria-label="结果与检查范围" value={t.criteriaDraft ?? currentCriteria(t)}
          minimumRows={3} onValueChange={criteriaDraft => patch({ criteriaDraft })}/></Field>
        {t.criteriaDraft !== undefined && <Button actionId="criteria.save" label="保存本次要求" onActivate={w.saveCriteria}/>}
        {!!t.criteriaHistory.length && <details><summary>查看之前的要求</summary>{t.criteriaHistory.map((c, i) =>
          <p key={i}>v{c.version} · {c.checked ? '曾检查' : '未检查'} · {c.criteria}（已过时）</p>)}</details>}
        {t.kind === 'writing' && t.phase === 'review' && <Button actionId="brief.revise" label="重新调整活动安排" onActivate={w.reviseBrief}/>}
        <h3>下一轮可用资料</h3>{t.sources.length ? t.sources.map(s => <div key={s.id} className="na-source-row"><Button actionId={`context.source.${s.id}`}
          label={s.name} emphasis="quiet" leading={<FileText size={15}/>} onActivate={() => w.openObject('source', s.id)}/><small>{s.readStatus === 'unsupported' || s.readStatus === 'too-large' ? '未解析，不会作为依据' : '已选择'}</small></div>)
          : <p className="na-muted">{t.kind === 'code' ? 'peers-demo / login-return.ts（示例）' : '这次未添加资料'}</p>}
        {!!t.runSources.length && <><h3>本轮已采用的资料</h3>{t.runSources.map(s => <Button key={s.id} actionId={`context.snapshot.${s.id}`} label={`${s.name} · 快照`}
          emphasis="quiet" onActivate={() => w.openObject('source', `snapshot:${t.version}:${s.id}`)}/>)}
          <p className="na-muted">之后修改或移除选择，只影响下一轮。需要更新成果时，在对话里继续修改。</p></>}
        <TaskMemory w={w}/>
      </div> : object === 'source' ? <article className="na-source"><p className="na-eyebrow">{snapshot ? `v${sourceVersion} 的只读资料快照` : source?.readStatus === 'ready' ? '下一轮可用资料' : '未解析的资料'}</p>
        <h2>{source?.name}</h2>{source?.origin && <p>来源：{source.origin} · 资料版本 {source.revision}</p>}{!snapshot && source?.readStatus === 'ready' ? <>
          <TextArea aria-label="资料正文" value={t.sourceEdits?.[source.id] ?? source.text} minimumRows={10}
            onValueChange={sourceEdit => patch({ sourceEdits: { ...t.sourceEdits, [source.id]: sourceEdit } })}/>
          <Button actionId="source.save" label="保存资料" onActivate={() => {
            const edits = { ...t.sourceEdits }; delete edits[source.id];
            patch({ sources: t.sources.map(s => s.id === source.id ? { ...s, text: t.sourceEdits?.[source.id] ?? s.text } : s), sourceEdits: edits });
            w.notify('资料已保存。已经采用的历史快照保持；下次发送会重新读取。');
          }}/>
        </> : <pre>{source?.text ?? '这份资料已从下一轮选择中移除。已有版本保留自己的资料快照。'}</pre>}
        <p className="na-muted">本地资料预览；未发送给真实模型。</p></article>
        : object === 'terminal' ? <TerminalWorkbench w={w}/> : <BrowserWorkbench w={w}/>}
    </div>
  </aside>;
}
