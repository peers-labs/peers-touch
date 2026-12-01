import { useLayoutEffect, useRef } from 'react';
import { ArrowRight, Check, ChevronRight, FileText, GitBranch, Globe, Square, Terminal } from 'lucide-react';
import { Button, Markdown } from '@peers-touch/ui';
import { archiveCurrent, resultName } from './state';
import { QuestionCard } from './QuestionCard';
import { RecoveryPanel } from './RecoveryPanel';
import { PermissionCard } from './PermissionCard';
import type { Workspace } from './useWorkspace';

export function Conversation({ w, onManage }: { w: Workspace; onManage: () => void }) {
  const { task: t, patch } = w;
  const stream = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  useLayoutEffect(() => { if (stream.current) stream.current.scrollTop = t.scroll; }, [t.id]);
  useLayoutEffect(() => {
    if (stream.current && atEnd.current) stream.current.scrollTop = stream.current.scrollHeight;
  }, [t.messages.length, t.phase, t.steering.length]);
  const unavailable = w.unavailable ? { kind: 'disabled' as const, reason: '助手暂时无法连接，回答和资料已保留。' } : undefined;
  return <div className="na-stream" ref={stream} onScroll={event => {
    const el = event.currentTarget;
    atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    patch({ scroll: el.scrollTop });
  }}>
    {t.phase === 'empty' ? <div className="na-empty">
      <span className="na-eyebrow">一起，把事情做好</span>
      <h1>这次想完成什么？</h1>
      <p>说说目标，放入相关资料。需要补充时，我会问你。</p>
      <div className="na-examples">
        <Button actionId="example.writing" label="一起安排周末读书会" emphasis="quiet" leading={<FileText size={17}/>}
          onActivate={() => w.loadExample('writing')}/>
        <Button actionId="example.code" label="帮我修好一个问题" emphasis="quiet" leading={<GitBranch size={17}/>}
          onActivate={() => w.loadExample('code')}/>
      </div>
      {t.hookReceipts.some(r => r.event === 'input.before' && r.status === 'failed') && <p role="status">
        输入前规则未通过，草稿和资料保留。请在 Settings → AI → Hooks 修复或停用后重新发送。
        <br/>{t.hookReceipts.filter(r => r.event === 'input.before' && r.status === 'failed').slice(-1)[0]?.detail}
      </p>}
    </div> : <div className="na-reading-axis">
      {t.messages.map(m => <article key={m.id} data-message-id={m.id} className={`na-message na-message-${m.role}`}>
        {m.role === 'agent' && <div className="na-speaker">Peers <span>· {t.turns.find(turn => turn.id === m.turnId)?.snapshot.name ?? '历史记录'}
          {m.turnId ? ` · 第 ${t.turns.findIndex(turn => turn.id === m.turnId) + 1} 轮` : ' · 未记录采用项'}</span></div>}
        <Markdown content={m.text}/>
      </article>)}
      {!!t.activities.length && <details className="na-activity">
        <summary><ChevronRight size={13}/>{t.phase === 'running' ? t.activities[t.activities.length - 1] : `查看本轮来源与活动 · ${t.activities.length} 项`}</summary>
        <div>{t.activities.map((text, i) => <p key={`${i}-${text}`}><Check size={13}/>{text}</p>)}
          {t.runSources.map(s => <Button key={s.id} actionId={`source.open.${s.id}`} label={s.name}
            density="compact" emphasis="quiet" leading={<FileText size={14}/>} onActivate={() => w.openObject('source', `snapshot:${t.version}:${s.id}`)}/>)}
          {t.kind === 'code' && <div className="na-actions">
            <Button actionId="terminal.open" label="回归检查" emphasis="quiet" density="compact" leading={<Terminal size={14}/>} onActivate={() => w.openObject('terminal')}/>
            <Button actionId="browser.open" label="登录验证页" emphasis="quiet" density="compact" leading={<Globe size={14}/>} onActivate={() => w.openObject('browser')}/>
          </div>}
        </div>
      </details>}
      {!!t.hookReceipts.length && <details className="na-activity"><summary>查看 Hook 追踪 · {t.hookReceipts.length} 项</summary>
        {t.hookReceipts.map(r => <p key={r.id} data-hook-receipt={r.id}>{r.name} · 修订 {r.revision} · {r.event} · 顺序 {r.order} · {r.status}<br/>{r.detail}</p>)}
      </details>}
      {!!t.plan.length && <details className="na-plan" open={t.phase === 'running'}>
        <summary>这件事的进展 · {t.plan.filter(p => p.status === 'done').length}/{t.plan.length}</summary>
        <ol>{t.plan.map(p => <li key={p.id} data-step={p.id} data-status={p.status}>
          <details><summary>{p.status === 'done' ? '✓' : p.status === 'working' ? '进行中' : '待做'} · {p.title}</summary>
            <p>{p.detail}</p>{p.output && <div className="na-subresult"><small>协作结果，已回到本任务</small><p>{p.output}</p>
              <Button actionId={`plan.result.${p.id}`} label="在成果里核对" emphasis="quiet" density="compact"
                onActivate={() => w.openObject(t.kind === 'code' ? 'diff' : 'document')}/></div>}
          </details></li>)}</ol>
      </details>}
      {t.phase === 'question' && <QuestionCard w={w}/>}
      {t.pendingPermission && (!t.objectOpen || t.pendingPermission.continuation === 'code') && <PermissionCard w={w}/>}
      {t.phase === 'running' && <div className="na-running" role="status"><span className="na-running-dot"/>
        <span>{t.human ? '等你完成页面操作' : t.kind === 'code' ? '正在修改并核查返回路径' : '正在整理，可以随时补充要求'}</span></div>}
      {t.phase === 'stopping' && <p className="na-muted" role="status">正在停止，等待当前操作结束。后续输入已暂停。</p>}
      {t.phase === 'paused' && <section className="na-decision" aria-label="暂停任务"><h2>先停在这里</h2>
        <p>草稿、资料和后续输入都保留。继续时先完成刚才这轮，再处理下一轮。</p>
        {t.hookBlocked ? <><p>成果前规则失败。当前轮采用的规则版本保留；你可以承担跳过规则的风险后继续。</p>
          <Button actionId="hook.skip-failed" label="本轮跳过失败规则并继续" emphasis="secondary" availability={unavailable} onActivate={() => patch({
            hookBypassIds: t.hookReceipts.filter(r => r.turnId === t.currentTurnId && r.event === 'result.before' && r.status === 'failed').map(r => r.hookId),
            hookBlocked: false, phase: 'running', queuePaused: false,
            notes: [...t.notes, '你明确跳过本轮失败规则；配置、失败回执与已有内容均保留（模拟）。'] })}/></>
        : t.budgetExhausted ? <><p>本轮步骤预算已用完。可以只为这轮追加预算，角色默认保持不变。</p>
          <Button actionId="run.budget-extend" label="本轮追加 5 步并继续" emphasis="primary" availability={unavailable} onActivate={w.extendBudget}/></>
        : <Button actionId="run.resume" label={t.outcome === 'unknown' ? '继续核对上次进展' : t.blockedOn === 'approval' ? '重新查看修改请求' : t.blockedOn === 'question' ? '返回待回答的问题' : '继续任务'}
          emphasis="primary" availability={unavailable} onActivate={w.resume}/>}</section>}
      {t.phase === 'offline' && <section className="na-decision" aria-label="连接恢复"><h2>{t.interruption === 'device' ? '执行任务的电脑离线了' : '连接中断，工作还在这里'}</h2>
        <p>我会先核对上次的进展，避免重复修改。草稿和资料已保留。</p>
        <Button actionId="recovery.inspect" label="核对上次进展" emphasis="primary" availability={unavailable}
          onActivate={() => patch({ phase: 'reconcile', outcome: 'unknown', queuePaused: true })}/></section>}
      {t.phase === 'reconcile' && <section className="na-decision" aria-label="执行结果核对"><h2>正在确认上次工作的结果</h2>
        <p>{t.outcome === 'executed' ? '找到了上次完成的结果，可以直接打开。' : t.outcome === 'not-executed'
          ? '已确认上次没有执行，可以继续原任务。' : '还不能确认文件是否已经修改。任务会保持暂停，不会重复操作。'}</p>
        <div className="na-actions">{t.outcome === 'executed' ? <Button actionId="recovery.result" label="读取已有结果" emphasis="primary"
          availability={!t.resultText ? { kind: 'disabled', reason: '结果记录尚未回读，先查看已有变化；不能凭已执行状态伪造成果。' } : undefined}
          onActivate={() => patch({ phase: 'review', progress: 3, checkedVersion: undefined, outcome: undefined, failure: undefined, holdExecution: false })}/>
          : t.outcome === 'not-executed' ? <Button actionId="recovery.continue" label="继续原任务" emphasis="primary"
            onActivate={() => patch({ phase: t.resumePhase === 'question' ? 'question' : 'running', outcome: undefined, failure: undefined, blockedOn: undefined, holdExecution: false })}/>
            : <><Button actionId="recovery.changes" label="查看已有变化" onActivate={() => w.openObject(t.kind === 'code' ? 'diff' : 'context')}/>
              <Button actionId="recovery.pause" label="保持暂停" emphasis="quiet" onActivate={() => patch({ phase: 'paused' })}/></>}</div>
      </section>}
      <RecoveryPanel w={w}/>
      {t.phase === 'failed' && !t.failure && <section className="na-decision" aria-label="检查未通过"><h2>这版结果还需要修改</h2><p>检查没有通过，已有成果和原条件保留。</p>
        <div className="na-actions"><Button actionId="check.output" label="查看失败输出" onActivate={() => w.openObject('terminal')}/>
          <Button actionId="check.repair" label="继续修复并检查" emphasis="primary" availability={unavailable} onActivate={() => patch({
            phase: 'running', progress: 1, holdExecution: false, versions: archiveCurrent(t), version: t.version + 1,
            viewedVersion: undefined, resultText: undefined, checkedVersion: undefined, acceptedVersion: undefined })}/></div></section>}
      {t.progress >= 3 && t.kind !== 'general' && t.agentSnapshot?.mode !== 'plan' && <div className="na-result-link">
        <FileText size={24} strokeWidth={1.4}/><div><strong>{resultName(t)}</strong>
          <small>v{t.version} · {t.acceptedVersion === t.version ? '已采用' : t.checkedVersion === t.version ? '规则检查完成，待阅读确认' : '尚未检查'}</small></div>
        <Button actionId="result.open" label="一起看" emphasis="secondary" density="compact" trailing={<ArrowRight size={14}/>}
          onActivate={() => w.openObject(t.kind === 'code' ? 'diff' : 'document')}/></div>}
      {t.steering.map(s => <div key={s.id} className="na-input-receipt"><strong>{{ pending: '补充待采用', applied: '已在本轮采用', rejected: '补充未采用', stale: '这轮已结束，补充未采用', cancelled: '已撤销未采用的补充' }[s.status]}</strong>
        <p>{s.text}</p>{s.status === 'rejected' && <p>本场景无法执行这条要求。可用“预算改为 300”“人数改为 8”“改成轻松交流”，或引用段落后输入“改成：新正文”；代码任务支持“同时检查刷新”。原文保留。</p>}
        {s.status === 'pending' ? <Button actionId={`steer.cancel.${s.id}`} label="撤销" emphasis="quiet" density="compact"
          onActivate={() => patch({ steering: t.steering.map(i => i.id === s.id ? { ...i, status: 'cancelled' } : i) })}/>
          : s.status === 'applied' ? <small>已采用的要求不能撤回已发生的修改，可以继续补充或停止。</small>
            : <Button actionId={`steer.reuse.${s.id}`} label="带回下一轮草稿" emphasis="quiet" density="compact"
              onActivate={() => patch({ draft: t.draft ? `${t.draft}\n\n${s.text}` : s.text, reference: s.reference, inputMode: 'queue' })}/>}</div>)}
      {t.notes.map((note, i) => <p key={`${i}-${note}`} className="na-receipt">{note}</p>)}
    </div>}
    {w.unavailable && <div className="na-decision na-unavailable" aria-label="助手暂不可用"><h2>助手暂时无法连接</h2>
      <p>文字、资料和结果已保留。任务模型在输入区选择，角色绑定在 Profile，能力配置在 Settings；Provider 连接由 Dashboard 管理者处理。</p>
      <Button actionId="assistant.recheck" label="重新检查" emphasis="quiet"
        onActivate={() => w.notify('助手仍无法连接，文字和资料已保留。')}/></div>}
    {w.capabilityProblem && <section className="na-decision" aria-label="助手配置需要处理"><h2>这位助手暂时不能开始</h2>
      <p>{w.capabilityProblem}</p>{w.modelProblem ? <p>可以在下方“本任务模型”选择支持当前工作的模型，输入与资料保留。</p>
        : <Button actionId="assistant.configure" label="打开 Profile 处理绑定" emphasis="secondary" onActivate={onManage}/>}</section>}
  </div>;
}
