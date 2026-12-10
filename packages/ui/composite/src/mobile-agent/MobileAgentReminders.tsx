import { Button, Icon } from '@peers-touch/ui';
import type { CompositeTranslate } from '../i18n';
import type { MobileAgentAction, MobileAgentModel, MobileAgentTaskProjection } from './mobile-agent.types';

export const reminderStatus = (status: MobileAgentTaskProjection['status'], t: CompositeTranslate) =>
  status === 'active' ? t('mobile.agent.ui.reminders.statusActive')
    : status === 'paused' ? t('mobile.agent.ui.reminders.statusPaused')
      : status === 'triggered' ? t('mobile.agent.ui.reminders.statusTriggered')
        : t('mobile.agent.ui.reminders.statusCancelled');
const runStatus = (status: 'pending' | 'running' | 'success' | 'failed', t: CompositeTranslate) =>
  ({
    pending: t('mobile.agent.ui.reminders.runPending'),
    running: t('mobile.agent.ui.reminders.runRunning'),
    success: t('mobile.agent.ui.reminders.runSuccess'),
    failed: t('mobile.agent.ui.reminders.runFailed'),
  })[status];

export function MobileAgentReminders({ model, dispatch, t }: {
  model: MobileAgentModel; dispatch(action: MobileAgentAction): void; t: CompositeTranslate;
}) {
  const tasks = model.tasks.filter(item => item.ownerId === model.actor.id);
  const state = model.reminderReadback;
  return <>
    <p className="ptc-mobile-agent-secondary">{t('mobile.agent.ui.reminders.intro')}</p>
    <Button actionId="agent.reminder.create" label={t('mobile.agent.ui.reminders.schedule')}
      onActivate={() => dispatch({ type: 'prepare-management', purpose: 'task' })} />
    {state?.phase === 'loading' && <p role="status">{t('mobile.agent.ui.reminders.loading')}</p>}
    {state?.phase === 'failed' && <div role="alert"><p>{state.error}</p>
      <Button actionId="agent.reminder.retry" label={t('mobile.agent.ui.reminders.retryRead')} leading={<Icon iconId="refresh-cw" />}
        onActivate={() => dispatch({ type: 'retry-reminders' })} /></div>}
    {tasks.map(task => <Button key={task.id} actionId={`agent.reminder.${task.id}`} emphasis="quiet"
      fullWidth contentAlign="start" trailing={<Icon iconId="chevron-right" />}
      onActivate={() => dispatch({ type: 'overlay', value: { kind: 'task', taskId: task.id } })}>
      <span className="ptc-mobile-agent-record-copy"><strong>{task.title}</strong>
        <span>{task.schedule} · {reminderStatus(task.status, t)}</span></span>
    </Button>)}
    {!tasks.length && (!state || state.phase === 'ready') && <p>{t('mobile.agent.ui.reminders.empty')}</p>}
    {state?.hasMore && state.phase === 'ready' && <Button actionId="agent.reminder.next" label={t('mobile.agent.ui.common.nextPage')} leading={<Icon iconId="chevron-right" />}
      onActivate={() => dispatch({ type: 'next-reminder-page' })} />}
  </>;
}

export function MobileAgentReminderDetail({ model, task, dispatch, t }: {
  model: MobileAgentModel; task: MobileAgentTaskProjection | undefined; dispatch(action: MobileAgentAction): void; t: CompositeTranslate;
}) {
  const detail = model.reminderReadback?.detail;
  const ready = !model.reminderReadback || (detail?.jobId === task?.id && detail?.phase === 'ready');
  return <>
    {task && <section className="ptc-mobile-agent-layer-section"><h3>{task.title}</h3>
      <dl><dt>{t('mobile.agent.ui.reminders.scheduleLabel')}</dt><dd>{task.schedule}</dd><dt>{t('mobile.agent.ui.common.status')}</dt><dd>{reminderStatus(task.status, t)}</dd>
        <dt>{t('mobile.agent.ui.reminders.nextRun')}</dt><dd>{task.nextRunAt ? new Date(task.nextRunAt).toLocaleString('zh-CN') : t('mobile.agent.ui.reminders.wontRun')}</dd>
        <dt>{t('mobile.agent.ui.common.scope')}</dt><dd>{model.actor.label}</dd><dt>{t('mobile.agent.ui.common.version')}</dt><dd>v{task.version}</dd></dl>
      {task.source?.prompt && <p>{task.source.prompt}</p>}
      {task.source?.lastError && <p role="status">{task.source.lastError}</p>}
    </section>}
    {detail?.phase === 'loading' && <p role="status">{t('mobile.agent.ui.reminders.detailLoading')}</p>}
    {detail?.phase === 'failed' && <div role="alert"><p>{detail.error}</p>
      <Button actionId="agent.reminder.detail.retry" label={t('mobile.agent.ui.reminders.retryRead')} leading={<Icon iconId="refresh-cw" />}
        onActivate={() => dispatch({ type: 'retry-reminder-detail' })} /></div>}
    {!task && detail?.phase !== 'loading' && <p>{t('mobile.agent.ui.reminders.unavailable')}</p>}
    {task?.source && ready && <>
      <Button actionId="agent.reminder.origin" label={t('mobile.agent.ui.reminders.openOriginTask')} emphasis="quiet"
        onActivate={() => dispatch({ type: 'open-reminder-origin', jobId: task.id })} />
      <section className="ptc-mobile-agent-layer-section"><h3>{t('mobile.agent.ui.reminders.runHistory')}</h3>
        {detail?.runs.length ? detail.runs.map(run => <div key={run.id}>
          <p>{run.time} · {runStatus(run.status, t)}</p>
          {run.error && <p role="status">{run.error}</p>}
          {run.turnId && <Button actionId={`agent.reminder.run.${run.id}`} label={t('mobile.agent.ui.reminders.viewRun')} emphasis="quiet"
            onActivate={() => dispatch({ type: 'open-reminder-origin', jobId: task.id, runId: run.id })} />}
        </div>) : <p className="ptc-mobile-agent-secondary">{t('mobile.agent.ui.reminders.noRuns')}</p>}
        {detail?.hasMore && <Button actionId="agent.reminder.runs.next" label={t('mobile.agent.ui.reminders.earlierRuns')} leading={<Icon iconId="chevron-down" />}
          onActivate={() => dispatch({ type: 'next-reminder-run-page' })} />}
      </section>
    </>}
    {task && <p>{t('mobile.agent.ui.reminders.adjustHint')}</p>}
  </>;
}
