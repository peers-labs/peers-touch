import { useState } from 'react';
import { Button, Dialog, DownloadButton, Field, Markdown, TextArea, TextField } from '@peers-touch/ui';
import { contextWindow, sessionPackage, summaryDraft } from './sessionHistory';
import { phaseLabel } from './state';
import type { Workspace } from './useWorkspace';
import { prototypeId } from './identity';

export function SessionControls({ w }: { w: Workspace }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const t = w.task;
  const window = contextWindow(t);
  const matches = t.messages.filter(m => m.text.toLocaleLowerCase().includes(query.toLocaleLowerCase()));
  return <>
    <Button actionId="session.manage" label="会话" emphasis="quiet" density="compact" onActivate={() => setOpen(true)}/>
    <Dialog open={open} title="会话与上下文" closeLabel="返回任务" width={700} onDismiss={() => setOpen(false)}>
      <div className="na-library-editor">
        <Field label="搜索会话内容"><TextField aria-label="搜索会话内容" appearance="search" value={query} onValueChange={setQuery}/></Field>
        {query && <section aria-label="会话搜索结果"><p>{matches.length} 条匹配</p>
          {matches.map(m => <article key={m.id}><small>{m.role} · {t.turns.some(turn => turn.id === m.turnId)
            ? `第 ${t.turns.findIndex(turn => turn.id === m.turnId) + 1} 轮` : m.turnId === 'manual' ? '手动调用回执' : '旧记录'}</small>
            <Markdown content={m.text}/></article>)}</section>}
        <p className="na-muted">下一轮有效窗口：{window.summary ? '摘要 + ' : ''}{window.messageIds.length} 条原文，约 {window.estimatedTokens} tokens（字符估算）。原记录仍可检索与导出。</p>
        {!!window.summary && <details><summary>查看采用的摘要</summary><Markdown content={window.summary}/></details>}
        <div className="na-actions">
          <Button actionId="session.compact-preview" label="整理上下文摘要" emphasis="secondary"
            availability={w.active || !t.messages.length ? { kind: 'disabled', reason: '当前轮结束后再整理上下文；原文和草稿保留。' } : undefined}
            onActivate={() => w.patch({ compactionDraft: t.compactionDraft ?? summaryDraft(t) })}/>
          <DownloadButton label="导出完整会话" filename={`${t.title}.session.json`}
            source={`data:application/json;charset=utf-8,${encodeURIComponent(sessionPackage(t))}`}/>
          <Button actionId="session.archive" label={t.archived ? '恢复到最近任务' : '归档任务'} emphasis="quiet"
            availability={w.active ? { kind: 'disabled', reason: '先停止当前轮，再归档；归档不删除内容。' } : undefined}
            onActivate={() => { w.patch({ archived: !t.archived, queuePaused: true }); w.notify(t.archived ? '任务已恢复。' : '任务已归档，可在已归档列表找回。'); setOpen(false); }}/>
        </div>
        {t.compactionDraft !== undefined && <section aria-label="压缩摘要草稿">
          <p>这是可编辑的摘要草稿（模拟），确认后下一轮使用。所有原文保留。</p>
          <TextArea aria-label="上下文摘要" minimumRows={6} value={t.compactionDraft} onValueChange={compactionDraft => w.patch({ compactionDraft })}/>
          <div className="na-actions"><Button actionId="session.compact-confirm" label="确认摘要，下轮使用" emphasis="primary"
            availability={!t.compactionDraft.trim() || w.active ? { kind: 'disabled', reason: '填写摘要并等待当前轮结束。' } : undefined}
            onActivate={() => w.patch({ compactions: [...t.compactions.map(c => ({ ...c, active: false })),
              { id: prototypeId(), text: t.compactionDraft!, coveredMessageIds: t.messages.map(m => m.id), createdAt: new Date().toISOString(), active: true }],
              compactionDraft: undefined, notes: [...t.notes, '你确认了上下文摘要，下一轮使用摘要。旧轮原文仍保留（模拟）。'] })}/>
            <Button actionId="session.compact-cancel" label="放弃摘要草稿" emphasis="quiet" onActivate={() => w.patch({ compactionDraft: undefined })}/></div>
        </section>}
        {t.compactions.some(c => c.active) && <Button actionId="session.compact-clear" label="下轮恢复完整上下文" emphasis="quiet"
          onActivate={() => w.patch({ compactions: t.compactions.map(c => ({ ...c, active: false })) })}/>}
        <section aria-label="轮次采用历史"><h3>每轮采用记录</h3>
          {t.turns.map((turn, i) => <details key={turn.id} data-turn-id={turn.id}>
            <summary>第 {i + 1} 轮 · {turn.snapshot.name} v{turn.snapshot.revision} · {phaseLabel[turn.phase]}</summary>
            <p>{turn.snapshot.modelSelection.providerId}/{turn.snapshot.modelSelection.modelId} · {turn.snapshot.modelSelection.variant ?? '标准'}
              {' · '}{turn.snapshot.mode === 'plan' ? '计划' : '执行'} · 最大输出 {turn.snapshot.request.maxOutputTokens}</p>
            <p>有效上下文：{turn.context.summary ? '摘要 + ' : ''}{turn.context.messageIds.length} 条原文。{turn.startedAt}</p>
            <details><summary>身份、规则与能力快照</summary><pre className="na-history-json">{JSON.stringify(turn.snapshot, null, 2)}</pre></details>
            {turn.context.summary && <Markdown content={turn.context.summary}/>}
            {turn.sources.map(s => <details key={s.id}><summary>{s.name} · 本轮已读</summary><Markdown content={s.text}/></details>)}
            {turn.activities.map((a, index) => <p className="na-muted" key={index}>{a}</p>)}
            <Button actionId={`session.fork.${turn.id}`} label="从这轮分叉新任务" emphasis="quiet"
              availability={!turn.endedAt ? { kind: 'disabled', reason: '本轮尚未结束，停止或完成后再分叉。' } : undefined}
              onActivate={() => { w.forkSession(turn.id); setOpen(false); }}/>
          </details>)}
          {!t.turns.length && <p className="na-muted">发送后记录每轮采用项。历史版本未记录的采用项保持未知。</p>}
        </section>
        <p className="na-muted">分叉只复制到该轮的会话与资料，沿用当前角色绑定和任务模型。不会回滚或重放文件、终端与工具操作。</p>
      </div>
    </Dialog>
  </>;
}
