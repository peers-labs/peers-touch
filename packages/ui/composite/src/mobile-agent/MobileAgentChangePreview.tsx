import { Button, Icon } from '@peers-touch/ui';
import type { CompositeTranslate } from '../i18n';
import type { MobileAgentAction, MobileAgentModel, MobileAgentTurn } from './mobile-agent.types';
import { mobileAgentReadOnlyReason } from './mobile-agent-continuation';

const titleKeys = {
  'create-agent': 'mobile.agent.ui.change.titleCreateAgent',
  'update-agent': 'mobile.agent.ui.change.titleUpdateAgent',
  'delete-agent': 'mobile.agent.ui.change.titleDeleteAgent',
  'bind-resource': 'mobile.agent.ui.change.titleBindResource',
  'update-preferences': 'mobile.agent.ui.change.titleUpdatePreferences',
  'create-task': 'mobile.agent.ui.change.titleCreateTask',
  'update-task': 'mobile.agent.ui.change.titleUpdateTask',
  'pause-task': 'mobile.agent.ui.change.titlePauseTask',
  'resume-task': 'mobile.agent.ui.change.titleResumeTask',
  'cancel-task': 'mobile.agent.ui.change.titleCancelTask',
} as const;
export function MobileAgentChangePreview({ model, turn, dispatch, t }: {
  model: MobileAgentModel; turn: MobileAgentTurn; dispatch: (action: MobileAgentAction) => void;
  t: CompositeTranslate;
}) {
  const change = turn.change;
  if (!change) return null;
  const op = change.operation;
  const agent = 'agentId' in op ? model.agents.find(item => item.id === op.agentId && item.ownerId === model.actor.id) : undefined;
  const task = 'taskId' in op ? model.tasks.find(item => item.id === op.taskId && item.ownerId === model.actor.id) : undefined;
  const resource = 'resourceId' in op ? model.resources.find(item => item.id === op.resourceId
    && (item.ownerId === model.actor.id || item.grantedActorIds.includes(model.actor.id))) : undefined;
  const target = op.kind === 'create-agent' ? op.name : op.kind === 'create-task' ? op.title
    : op.kind === 'update-preferences' ? t('mobile.agent.ui.change.myPeer') : agent?.name || task?.title || t('mobile.agent.ui.change.targetFallback');
  const detail = op.kind === 'create-agent' || op.kind === 'update-agent' ? op.instructions
    : op.kind === 'update-preferences' ? op.value
      : op.kind === 'create-task' || op.kind === 'update-task' ? op.schedule
        : op.kind === 'bind-resource' ? resource?.label || t('mobile.agent.ui.change.resourceFallback')
          : op.kind === 'delete-agent' ? t('mobile.agent.ui.change.deleteAgentDetail')
            : op.kind === 'pause-task' ? t('mobile.agent.ui.change.pauseTaskDetail')
              : op.kind === 'resume-task' ? t('mobile.agent.ui.change.resumeTaskDetail')
                : t('mobile.agent.ui.change.cancelTaskDetail');
  const reason = mobileAgentReadOnlyReason(model.topics.find(topic => topic.id === model.topicId))
    || (model.offline ? t('mobile.agent.ui.change.reasonOffline') : model.confirming ? t('mobile.agent.ui.change.reasonConfirming')
    : change.actorId !== model.actor.id || change.scopeGeneration !== model.actor.generation ? t('mobile.agent.ui.change.reasonChanged') : '');
  const disabled = reason ? { kind: 'disabled' as const, reason } : undefined;
  const destructive = op.kind === 'delete-agent' || op.kind === 'cancel-task';
  return <section className="ptc-mobile-agent-change" aria-label={t('mobile.agent.ui.change.ariaPreview')} data-change-status={change.status}>
    <h3><Icon iconId="shield-check" size={16} />{t(titleKeys[op.kind])}</h3>
    <dl><dt>{t('mobile.agent.ui.change.fieldTarget')}</dt><dd>{target}</dd>
      {'expectedVersion' in op && <><dt>{t('mobile.agent.ui.change.fieldExpectedVersion')}</dt><dd>v{op.expectedVersion}</dd></>}
      {change.before && <><dt>{t('mobile.agent.ui.change.fieldBefore')}</dt><dd>{change.before}</dd></>}
      <dt>{t('mobile.agent.ui.change.fieldChange')}</dt><dd>{detail}</dd>
      {op.kind === 'create-agent' && resource && <><dt>{t('mobile.agent.ui.change.fieldBoundResource')}</dt><dd>{resource.label}</dd></>}
      <dt>{t('mobile.agent.ui.common.scope')}</dt><dd>{t('mobile.agent.ui.change.scopeValue', { actor: model.actor.label })}</dd>
    </dl>
    {change.status === 'conflict' && agent && <dl><dt>{t('mobile.agent.ui.change.fieldLatestVersion')}</dt><dd>v{agent.version}</dd><dt>{t('mobile.agent.ui.change.fieldLatestContent')}</dt><dd>{agent.instructions}</dd></dl>}
    {change.status === 'conflict' && task && <dl><dt>{t('mobile.agent.ui.change.fieldLatestVersion')}</dt><dd>v{task.version}</dd><dt>{t('mobile.agent.ui.change.fieldLatestSchedule')}</dt><dd>{task.schedule}</dd></dl>}
    {reason && <p role="status">{reason}</p>}
    {change.status === 'pending' && turn.phase === 'approval' && <div className="ptc-mobile-agent-inline-actions">
      <Button actionId={`agent.change.reject.${turn.id}`} label={t('mobile.agent.ui.change.reject')} availability={disabled}
        onActivate={() => dispatch({ type: 'reject-change', turnId: turn.id })} />
      <Button actionId={`agent.change.apply.${turn.id}`} label={destructive ? t('mobile.agent.ui.change.confirmDestructive') : t('mobile.agent.ui.common.confirmApply')}
        emphasis="primary" tone={destructive ? 'danger' : 'neutral'}
        availability={disabled} onActivate={() => dispatch({ type: 'apply-change', turnId: turn.id })} />
    </div>}
    {change.status === 'conflict' && <Button actionId={`agent.change.refresh.${turn.id}`} label={t('mobile.agent.ui.change.refresh')}
      availability={disabled} onActivate={() => dispatch({ type: 'refresh-change', turnId: turn.id })} />}
    {change.status !== 'pending' && <p className="ptc-mobile-agent-secondary" role="status">
      {change.status === 'applied' ? t('mobile.agent.ui.change.statusApplied') : change.status === 'rejected' ? t('mobile.agent.ui.change.statusRejected')
        : change.status === 'conflict' ? t('mobile.agent.ui.change.statusConflict')
          : t('mobile.agent.ui.change.statusOutOfScope')}
    </p>}
  </section>;
}
