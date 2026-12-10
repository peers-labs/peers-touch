import { IconButton, ReorderableList, ScrollArea } from '@peers-touch/ui';
import type { CompositeTranslate } from '../i18n';
import type { MobileAgentAction, MobileAgentModel, MobileAgentTopic } from './mobile-agent.types';
import { mobileAgentExecutionBlocked, mobileAgentPlacementLabel } from './mobile-agent-continuation';

/** The pending well belongs to this composer's topic, never a separate page. */
export function MobileAgentQueue({ topic, model, mutationReason, dispatch, onEdit, t }: {
  topic: MobileAgentTopic;
  model: MobileAgentModel;
  mutationReason: string;
  dispatch: (action: MobileAgentAction) => void;
  onEdit: (id: string) => void;
  t: CompositeTranslate;
}) {
  if (!topic.queued.length) return null;
  const disable = (reason: string) => reason ? { kind: 'disabled' as const, reason } : undefined;
  const editing = topic.queueEdit;
  const expanded = !!topic.queueExpanded;
  const stopReason = topic.stopRequest ? t('mobile.agent.ui.reason.waitingStopConfirm') : '';
  const editReason = mutationReason || stopReason || (editing ? t('mobile.agent.ui.queue.editInProgress') : '');
  const runReason = (entry: MobileAgentTopic['queued'][number]) => {
    const request = editing?.id === entry.id ? editing.draft : entry;
    return mutationReason || stopReason || (mobileAgentExecutionBlocked(topic) ? t('mobile.agent.ui.queue.waitingReconnect', { device: mobileAgentPlacementLabel(topic) })
      : editing && editing.id !== entry.id ? editReason
      : topic.archived ? t('mobile.agent.ui.reason.restoreTopicFirst')
        : !model.agents.some(agent => agent.id === topic.agentId && agent.ownerId === model.actor.id && agent.enabled) ? t('mobile.agent.ui.reason.agentDisabledShort')
          : !model.modelsAvailable || !model.choices.some(choice => choice.id === (request.modelId || model.defaultModel)) ? t('mobile.agent.ui.queue.modelUnavailableEdit')
            : !request.text.trim() ? t('mobile.agent.ui.queue.emptyRequest')
              : request.attachments.some(file => file.status !== 'ready') ? t('mobile.agent.ui.reason.attachmentsReady')
                : request.attachments.some(file => file.resourceId && !model.resources.some(resource => resource.id === file.resourceId
                  && (resource.ownerId === model.actor.id || resource.grantedActorIds.includes(model.actor.id)))) ? t('mobile.agent.ui.queue.materialMissingEdit') : '');
  };
  return <div className="ptc-mobile-agent-queue" data-mobile-agent-queue
    data-expanded={expanded} data-paused={!!topic.queuePaused} aria-label={t('mobile.agent.ui.queue.aria')}>
    {expanded && <ScrollArea id={`agent-queue-${topic.id}`} className="ptc-mobile-agent-queue-list" scrollbarVisibility="activity">
      <ReorderableList items={topic.queued} itemKey={item => item.id} itemLabel={item => item.text}
        label={t('mobile.agent.ui.queue.orderLabel')} density="compact" appearance="content" activation="long-press" disabledReason={editReason}
        labels={{ handle: t('mobile.agent.ui.queue.reorderHandle'), instructions: t('mobile.agent.ui.queue.reorderInstructions'),
          moveUp: t('mobile.agent.ui.common.moveUp'), moveDown: t('mobile.agent.ui.common.moveDown'), first: t('mobile.agent.ui.queue.reorderFirst'), last: t('mobile.agent.ui.queue.reorderLast'),
          only: t('mobile.agent.ui.queue.reorderOnly'), outside: t('mobile.agent.ui.queue.reorderOutside'),
          position: (position, count) => t('mobile.agent.ui.queue.reorderPosition', { position, count }) }}
        onOrderChange={items => dispatch({ type: 'reorder-queued', ids: items.map(item => item.id) })}
        renderItem={item => <span className="ptc-mobile-agent-queue-text" title={item.text}
          data-queue-request={item.id} data-editing={editing?.id === item.id || undefined}>{item.text}</span>}
        renderActions={item => <>
          <IconButton actionId={`agent.queue.edit.${item.id}`} label={t('mobile.agent.ui.queue.editRequest')} iconId="pencil-line" iconSize={16}
            className="ptc-mobile-agent-queue-action" emphasis="quiet" density="compact"
            availability={disable(editReason)} onActivate={() => onEdit(item.id)} />
          <IconButton actionId={`agent.queue.run-now.${item.id}`} label={t('mobile.agent.ui.queue.runNow')} iconId="arrow-up" iconSize={16}
            className="ptc-mobile-agent-queue-action" emphasis="quiet" density="compact" availability={disable(runReason(item))}
            onActivate={() => dispatch({ type: 'run-queued-now', id: item.id })} />
        </>} />
    </ScrollArea>}
    <div className="ptc-mobile-agent-queue-rail" role="group" aria-label={t('mobile.agent.ui.queue.actionsAria')}>
      <span className="ptc-mobile-agent-queue-state" role="status">
        <span aria-label={t('mobile.agent.ui.queue.countAria', { count: topic.queued.length })}>{t('mobile.agent.ui.queue.countPending', { count: topic.queued.length })}</span>
        {(stopReason || editing || topic.queuePaused) && <span className="ptc-mobile-agent-queue-status">
          {stopReason ? t('mobile.agent.ui.queue.stopping') : editing ? t('mobile.agent.ui.queue.editing') : t('mobile.agent.ui.queue.paused')}
        </span>}
      </span>
      <IconButton actionId="agent.queue.expand" label={expanded ? t('mobile.agent.ui.queue.collapse') : t('mobile.agent.ui.queue.expand', { count: topic.queued.length })}
        aria-expanded={expanded} aria-controls={expanded ? `agent-queue-${topic.id}` : undefined}
        iconId={expanded ? 'chevron-down' : 'chevron-up'} iconSize={16} density="compact" emphasis="quiet"
        className="ptc-mobile-agent-queue-action"
        onActivate={() => dispatch({ type: 'toggle-queue-expanded' })} />
      <IconButton actionId="agent.queue.pause" label={topic.queuePaused ? t('mobile.agent.ui.queue.resume') : t('mobile.agent.ui.queue.pause')}
        iconId={topic.queuePaused ? 'play' : 'pause'} iconSize={16} density="compact" emphasis="quiet"
        className="ptc-mobile-agent-queue-action"
        availability={disable(editReason)} onActivate={() => dispatch({ type: 'toggle-queue' })} />
    </div>
  </div>;
}
