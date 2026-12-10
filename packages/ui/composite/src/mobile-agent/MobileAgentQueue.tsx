import { IconButton, ReorderableList, ScrollArea } from '@peers-touch/ui';
import type { MobileAgentAction, MobileAgentModel, MobileAgentTopic } from './mobile-agent.types';
import { mobileAgentExecutionBlocked, mobileAgentPlacementLabel } from './mobile-agent-continuation';

/** The pending well belongs to this composer's topic, never a separate page. */
export function MobileAgentQueue({ topic, model, mutationReason, dispatch, onEdit }: {
  topic: MobileAgentTopic;
  model: MobileAgentModel;
  mutationReason: string;
  dispatch: (action: MobileAgentAction) => void;
  onEdit: (id: string) => void;
}) {
  if (!topic.queued.length) return null;
  const disable = (reason: string) => reason ? { kind: 'disabled' as const, reason } : undefined;
  const editing = topic.queueEdit;
  const expanded = !!topic.queueExpanded;
  const stopReason = topic.stopRequest ? '等待执行端确认停止。' : '';
  const editReason = mutationReason || stopReason || (editing ? '先保存或取消正在编辑的请求。' : '');
  const runReason = (entry: MobileAgentTopic['queued'][number]) => {
    const request = editing?.id === entry.id ? editing.draft : entry;
    return mutationReason || stopReason || (mobileAgentExecutionBlocked(topic) ? `等待${mobileAgentPlacementLabel(topic)}重新连接。`
      : editing && editing.id !== entry.id ? editReason
      : topic.archived ? '先恢复话题。'
        : !model.agents.some(agent => agent.id === topic.agentId && agent.ownerId === model.actor.id && agent.enabled) ? '该 Agent 已停用。'
          : !model.modelsAvailable || !model.choices.some(choice => choice.id === (request.modelId || model.defaultModel)) ? '所选模型已不可用，请编辑请求重新选择。'
            : !request.text.trim() ? '请求不能为空。'
              : request.attachments.some(file => file.status !== 'ready') ? '附件还未就绪，请等待、重试或移除。'
                : request.attachments.some(file => file.resourceId && !model.resources.some(resource => resource.id === file.resourceId
                  && (resource.ownerId === model.actor.id || resource.grantedActorIds.includes(model.actor.id)))) ? '材料已不可访问，请编辑请求移除。' : '');
  };
  return <div className="ptc-mobile-agent-queue" data-mobile-agent-queue
    data-expanded={expanded} data-paused={!!topic.queuePaused} aria-label="排队请求">
    {expanded && <ScrollArea id={`agent-queue-${topic.id}`} className="ptc-mobile-agent-queue-list" scrollbarVisibility="activity">
      <ReorderableList items={topic.queued} itemKey={item => item.id} itemLabel={item => item.text}
        label="排队请求顺序" density="compact" appearance="content" activation="long-press" disabledReason={editReason}
        labels={{ handle: '调整顺序', instructions: '长按请求拖动；键盘空格选中，方向键移动，空格确认，Escape 取消。',
          moveUp: '上移', moveDown: '下移', first: '已在第一条', last: '已在最后一条', only: '只有一条请求',
          outside: '松开后保留原顺序', position: (position, count) => `第 ${position} 条，共 ${count} 条` }}
        onOrderChange={items => dispatch({ type: 'reorder-queued', ids: items.map(item => item.id) })}
        renderItem={item => <span className="ptc-mobile-agent-queue-text" title={item.text}
          data-queue-request={item.id} data-editing={editing?.id === item.id || undefined}>{item.text}</span>}
        renderActions={item => <>
          <IconButton actionId={`agent.queue.edit.${item.id}`} label="编辑这条请求" iconId="pencil-line" iconSize={16}
            className="ptc-mobile-agent-queue-action" emphasis="quiet" density="compact"
            availability={disable(editReason)} onActivate={() => onEdit(item.id)} />
          <IconButton actionId={`agent.queue.run-now.${item.id}`} label="插队" iconId="arrow-up" iconSize={16}
            className="ptc-mobile-agent-queue-action" emphasis="quiet" density="compact" availability={disable(runReason(item))}
            onActivate={() => dispatch({ type: 'run-queued-now', id: item.id })} />
        </>} />
    </ScrollArea>}
    <div className="ptc-mobile-agent-queue-rail" role="group" aria-label="队列操作">
      <span className="ptc-mobile-agent-queue-state" role="status">
        <span aria-label={`${topic.queued.length} 条排队请求`}>{topic.queued.length} 条待发送</span>
        {(stopReason || editing || topic.queuePaused) && <span className="ptc-mobile-agent-queue-status">
          {stopReason ? '确认停止中' : editing ? '编辑中' : '已暂停'}
        </span>}
      </span>
      <IconButton actionId="agent.queue.expand" label={expanded ? '收起排队请求' : `展开 ${topic.queued.length} 条排队请求`}
        aria-expanded={expanded} aria-controls={expanded ? `agent-queue-${topic.id}` : undefined}
        iconId={expanded ? 'chevron-down' : 'chevron-up'} iconSize={16} density="compact" emphasis="quiet"
        className="ptc-mobile-agent-queue-action"
        onActivate={() => dispatch({ type: 'toggle-queue-expanded' })} />
      <IconButton actionId="agent.queue.pause" label={topic.queuePaused ? '恢复队列' : '暂停队列'}
        iconId={topic.queuePaused ? 'play' : 'pause'} iconSize={16} density="compact" emphasis="quiet"
        className="ptc-mobile-agent-queue-action"
        availability={disable(editReason)} onActivate={() => dispatch({ type: 'toggle-queue' })} />
    </div>
  </div>;
}
