import { Button, Checkbox, Field, TextArea, TextField } from '@peers-touch/ui';
import { goalLabels, goalProblem } from './goals';
import type { Workspace } from './useWorkspace';

export function GoalWorkbench({ w }: { w: Workspace }) {
  const t = w.task, g = t.goal, draft = t.goalDraft;
  const problem = g && (t.outcome === 'unknown' ? '先核对上次结果，目标和预算保留。'
    : w.active ? '先完成或恢复当前轮，再继续目标。'
      : t.phase === 'failed' ? '先修复并恢复失败轮次，再继续目标。'
        : t.archived ? '先恢复已归档任务。'
          : g.turnIds.length >= g.maxRounds ? '轮数预算已用完，先追加预算。' : w.capabilityProblem);
  return <div className="na-library-editor">
    <p>持续目标留在当前任务，沿用会话、摘要、资料和工作根。回复与预算消耗为模拟；刷新后暂停，不冒充离线后台执行。</p>
    {g && <section aria-label="持续目标状态" data-goal-status={g.status}>
      <h3>{g.title} · {goalLabels[g.status]}</h3><p>{g.criteria}</p>
      <p>已开始 {g.turnIds.length}/{g.maxRounds} 轮 · 剩余 {Math.max(0, g.maxRounds - g.turnIds.length)} 轮 · 连续无变化 {g.stalls}/3</p>
      <p role="status">{g.reason}{g.completedVersion ? ` · 确认成果 v${g.completedVersion}` : ''}</p>
      <div className="na-actions">
        {g.status === 'active' ? <Button actionId="goal.pause" label="暂停持续目标" onActivate={w.pauseGoal}/>
          : g.status !== 'complete' && <Button actionId="goal.resume" label="继续持续目标" emphasis="primary"
            availability={problem ? { kind: 'disabled', reason: problem } : undefined} onActivate={w.resumeGoal}/>}
        <Button actionId="goal.extend" label="追加 3 轮预算" availability={g.maxRounds >= 50
          ? { kind: 'disabled', reason: '总轮数上限为 50，请先检查工作方向。' } : undefined}
          onActivate={() => w.patch({ goal: { ...g, maxRounds: Math.min(50, g.maxRounds + 3) } })}/>
        <Button actionId="goal.result" label="核查当前成果" availability={t.progress < 3 ? { kind: 'disabled', reason: '本轮尚未生成成果。' } : undefined}
          onActivate={() => w.openObject('document')}/>
        <Button actionId="goal.complete" label="确认目标已达成" emphasis="primary" availability={w.active || t.checkedVersion !== t.version
          || t.acceptedVersion !== t.version || t.acceptance !== g.criteria ? { kind: 'disabled', reason: '按目标条件检查当前版、阅读确认并采用后，再确认达成。' } : undefined}
          onActivate={w.completeGoal}/>
        <Button actionId="goal.edit" label="调整目标与条件" emphasis="quiet" availability={w.active || g.status === 'active'
          ? { kind: 'disabled', reason: '先暂停目标并结束当前轮，已有目标保留。' } : undefined}
          onActivate={() => w.patch({ goalDraft: { title: g.title, criteria: g.criteria, maxRounds: g.maxRounds, automatic: g.automatic } })}/>
      </div>
      <details><summary>目标进展与判定历史</summary>{g.history.map((event, i) => <p key={i}>{event.time} · {goalLabels[event.status]} · {event.reason}
        {event.version ? ` · v${event.version}` : ''}{event.turnId ? ` · 轮次 ${t.turns.findIndex(turn => turn.id === event.turnId) + 1}` : ''}</p>)}</details>
    </section>}
    {!g && !draft && <Button actionId="goal.create" label="设置持续目标" onActivate={() => w.patch({
      goalDraft: { title: t.phase === 'empty' ? '' : t.title, criteria: '', maxRounds: 3, automatic: true } })}/>}
    {draft && <section aria-label="持续目标草稿">
      <Field label="持续目标"><TextField aria-label="持续目标" value={draft.title} onValueChange={title => w.patch({ goalDraft: { ...draft, title } })}/></Field>
      <Field label="目标完成条件"><TextArea aria-label="目标完成条件" minimumRows={3} value={draft.criteria}
        onValueChange={criteria => w.patch({ goalDraft: { ...draft, criteria } })}/></Field>
      <Field label="总轮数预算"><TextField aria-label="总轮数预算" type="number" value={String(draft.maxRounds)}
        onValueChange={value => w.patch({ goalDraft: { ...draft, maxRounds: Number(value) } })}/></Field>
      <Checkbox label="每轮回复后自动继续" checked={draft.automatic} onChange={event => w.patch({ goalDraft: { ...draft, automatic: event.target.checked } })}/>
      <p className="na-muted">轮数是整体预算，每轮另受 Profile 步骤预算约束。原型没有真实 token 或费用计量。</p>
      <Button actionId="goal.save" label="保存持续目标" emphasis="primary" availability={goalProblem(draft) || w.active
        ? { kind: 'disabled', reason: goalProblem(draft) ?? '结束当前轮后保存，草稿保留。' } : undefined} onActivate={w.saveGoal}/>
      <Button actionId="goal.cancel" label="放弃目标草稿" emphasis="quiet" onActivate={() => w.patch({ goalDraft: undefined })}/>
    </section>}
  </div>;
}
