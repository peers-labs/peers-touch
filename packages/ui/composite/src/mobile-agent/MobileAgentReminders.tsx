import { Button, Icon } from '@peers-touch/ui';
import type { MobileAgentAction, MobileAgentModel, MobileAgentTaskProjection } from './mobile-agent.types';

export const reminderStatus = (status: MobileAgentTaskProjection['status']) =>
  status === 'active' ? '已启用' : status === 'paused' ? '已暂停' : status === 'triggered' ? '已触发' : '已取消';
const runStatus = (status: 'pending' | 'running' | 'success' | 'failed') =>
  ({ pending: '等待执行', running: '执行中', success: '已完成', failed: '执行失败' })[status];

export function MobileAgentReminders({ model, dispatch }: {
  model: MobileAgentModel; dispatch(action: MobileAgentAction): void;
}) {
  const tasks = model.tasks.filter(item => item.ownerId === model.actor.id);
  const state = model.reminderReadback;
  return <>
    <p className="ptc-mobile-agent-secondary">由小派协助安排，改动前会先请你核对。</p>
    <Button actionId="agent.reminder.create" label="安排提醒"
      onActivate={() => dispatch({ type: 'prepare-management', purpose: 'task' })} />
    {state?.phase === 'loading' && <p role="status">正在读取提醒…</p>}
    {state?.phase === 'failed' && <div role="alert"><p>{state.error}</p>
      <Button actionId="agent.reminder.retry" label="重新读取" leading={<Icon iconId="refresh-cw" />}
        onActivate={() => dispatch({ type: 'retry-reminders' })} /></div>}
    {tasks.map(task => <Button key={task.id} actionId={`agent.reminder.${task.id}`} emphasis="quiet"
      fullWidth contentAlign="start" trailing={<Icon iconId="chevron-right" />}
      onActivate={() => dispatch({ type: 'overlay', value: { kind: 'task', taskId: task.id } })}>
      <span className="ptc-mobile-agent-record-copy"><strong>{task.title}</strong>
        <span>{task.schedule} · {reminderStatus(task.status)}</span></span>
    </Button>)}
    {!tasks.length && (!state || state.phase === 'ready') && <p>没有可显示的提醒。可以告诉小派时间和要提醒的事情。</p>}
    {state?.hasMore && state.phase === 'ready' && <Button actionId="agent.reminder.next" label="下一页" leading={<Icon iconId="chevron-right" />}
      onActivate={() => dispatch({ type: 'next-reminder-page' })} />}
  </>;
}

export function MobileAgentReminderDetail({ model, task, dispatch }: {
  model: MobileAgentModel; task: MobileAgentTaskProjection | undefined; dispatch(action: MobileAgentAction): void;
}) {
  const detail = model.reminderReadback?.detail;
  const ready = !model.reminderReadback || (detail?.jobId === task?.id && detail?.phase === 'ready');
  return <>
    {task && <section className="ptc-mobile-agent-layer-section"><h3>{task.title}</h3>
      <dl><dt>安排</dt><dd>{task.schedule}</dd><dt>状态</dt><dd>{reminderStatus(task.status)}</dd>
        <dt>下次执行</dt><dd>{task.nextRunAt ? new Date(task.nextRunAt).toLocaleString('zh-CN') : '不会触发'}</dd>
        <dt>范围</dt><dd>{model.actor.label}</dd><dt>版本</dt><dd>v{task.version}</dd></dl>
      {task.source?.prompt && <p>{task.source.prompt}</p>}
      {task.source?.lastError && <p role="status">{task.source.lastError}</p>}
    </section>}
    {detail?.phase === 'loading' && <p role="status">正在读取提醒与执行记录…</p>}
    {detail?.phase === 'failed' && <div role="alert"><p>{detail.error}</p>
      <Button actionId="agent.reminder.detail.retry" label="重新读取" leading={<Icon iconId="refresh-cw" />}
        onActivate={() => dispatch({ type: 'retry-reminder-detail' })} /></div>}
    {!task && detail?.phase !== 'loading' && <p>这个提醒已不可访问。关闭后可继续原任务。</p>}
    {task?.source && ready && <>
      <Button actionId="agent.reminder.origin" label="打开原任务" emphasis="quiet"
        onActivate={() => dispatch({ type: 'open-reminder-origin', jobId: task.id })} />
      <section className="ptc-mobile-agent-layer-section"><h3>执行记录</h3>
        {detail?.runs.length ? detail.runs.map(run => <div key={run.id}>
          <p>{run.time} · {runStatus(run.status)}</p>
          {run.error && <p role="status">{run.error}</p>}
          {run.turnId && <Button actionId={`agent.reminder.run.${run.id}`} label="查看这次执行" emphasis="quiet"
            onActivate={() => dispatch({ type: 'open-reminder-origin', jobId: task.id, runId: run.id })} />}
        </div>) : <p className="ptc-mobile-agent-secondary">没有可显示的执行记录。</p>}
        {detail?.hasMore && <Button actionId="agent.reminder.runs.next" label="更早的执行" leading={<Icon iconId="chevron-down" />}
          onActivate={() => dispatch({ type: 'next-reminder-run-page' })} />}
      </section>
    </>}
    {task && <p>调整、暂停、恢复和取消都先交给小派预览，再按当前权限应用。</p>}
  </>;
}
