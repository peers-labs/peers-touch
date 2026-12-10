import type { MobileAgentModel, MobileAgentTopic, MobileAgentTurn } from '@peers-touch/ui-composite';
import { managementUnavailableReason, planManagementRequest } from './agent-management';
import { prototypeAgentId } from './agent-identity';
import { mobileAgentExecutionBlocked, mobileAgentReadOnlyReason } from '@peers-touch/ui-composite';
import { sampleProcessNote, settleSampleProcess } from './agent-process';

type QueuedRequest = MobileAgentTopic['queued'][number];
export const mobileAgentWorkActive = (turn: MobileAgentTurn) =>
  ['running', 'waiting-device', 'clarification', 'approval', 'stopping'].includes(turn.phase);

export function changeComposerDraft(topic: MobileAgentTopic, patch: Partial<QueuedRequest>): MobileAgentTopic {
  return topic.queueEdit ? { ...topic, queueEdit: {
    ...topic.queueEdit, draft: { ...topic.queueEdit.draft, ...patch },
  } } : { ...topic,
    ...(patch.text !== undefined ? { draft: patch.text } : {}),
    ...(patch.modelId !== undefined ? { modelId: patch.modelId } : {}),
    ...(patch.attachments !== undefined ? { attachments: patch.attachments } : {}),
  };
}

export function beginQueueEdit(topic: MobileAgentTopic, id: string): MobileAgentTopic {
  const entry = topic.queued.find(item => item.id === id);
  return !entry || topic.queueEdit || topic.stopRequest ? topic : { ...topic, queuePaused: true, queueExpanded: true,
    queueEdit: { id, draft: structuredClone(entry), wasPaused: !!topic.queuePaused } };
}

export function finishQueueEdit(topic: MobileAgentTopic, save: boolean): MobileAgentTopic {
  const edit = topic.queueEdit;
  if (!edit || (save && (!edit.draft.text.trim() || edit.draft.attachments.some(file => file.status !== 'ready')))) return topic;
  return { ...topic, queueEdit: undefined, queuePaused: edit.wasPaused,
    queued: save ? topic.queued.map(entry => entry.id === edit.id ? structuredClone({
      ...edit.draft, id: entry.id, text: edit.draft.text.trim(),
      managementTarget: entry.text.trim() === edit.draft.text.trim() ? entry.managementTarget : undefined,
    }) : entry) : topic.queued };
}

export function reorderQueued(topic: MobileAgentTopic, ids: string[]): MobileAgentTopic {
  const entries = new Map(topic.queued.map(item => [item.id, item]));
  if (ids.length !== entries.size || new Set(ids).size !== entries.size
    || ids.some(id => !entries.has(id)) || ids.every((id, index) => topic.queued[index].id === id)) return topic;
  return { ...topic, queued: ids.map(id => entries.get(id)!) };
}

/** Ordinary send and explicit run-now consume the same captured request. */
export function admitQueued(state: MobileAgentModel, topic: MobileAgentTopic, id: string, runNow = false): MobileAgentTopic {
  const agent = state.agents.find(item => item.id === topic.agentId && item.ownerId === state.actor.id);
  if (!agent?.enabled || topic.archived || state.offline || state.confirming || !state.modelsAvailable
    || topic.stopRequest || topic.turns.some(turn => turn.phase === 'stopping')
    || mobileAgentExecutionBlocked(topic) || mobileAgentReadOnlyReason(topic)
    || (!runNow && (topic.queuePaused || topic.queueEdit || topic.turns.some(mobileAgentWorkActive)))
    || (runNow && topic.queueEdit && topic.queueEdit.id !== id)) return topic;
  const current = topic.queueEdit?.id === id ? finishQueueEdit(changeComposerDraft(topic, {
    modelId: topic.queueEdit.draft.modelId || state.defaultModel,
  }), true) : topic;
  if (current.queueEdit?.id === id) return topic;
  const request = current.queued.find(item => item.id === id);
  if (!request?.text.trim() || request.attachments.some(file => file.status !== 'ready')
    || !state.choices.some(choice => choice.id === request.modelId)
    || request.attachments.some(file => file.resourceId && !state.resources.some(resource => resource.id === file.resourceId
      && (resource.ownerId === state.actor.id || resource.grantedActorIds.includes(state.actor.id))))) return topic;
  const change = agent.systemOwned ? planManagementRequest(state, request.text, request.managementTarget) : undefined;
  const remaining = current.queued.filter(item => item.id !== id);
  return { ...current, queued: remaining, queueExpanded: remaining.length ? current.queueExpanded : false,
    title: current.turns.length || current.origin ? current.title : request.text.trim().slice(0, 22),
    updatedAt: Date.now(), time: '刚刚',
    turns: [...current.turns.map(turn => mobileAgentWorkActive(turn) ? {
      ...turn, phase: 'stopped' as const, process: [...settleSampleProcess(turn.process, 'stopped'),
        sampleProcessNote('当前工作被插队请求中断', '用户选择立即执行另一条请求，已有内容保留。', 'stopped')],
      change: turn.change?.status === 'pending' ? { ...turn.change, status: 'rejected' as const } : turn.change,
    } : turn), {
      id: prototypeAgentId('turn'), request: request.text, attachments: structuredClone(request.attachments),
      modelId: request.modelId, phase: 'running', output: '正在核对资料，整理你的请求。',
      process: [sampleProcessNote('收到请求与已就绪的附件', `请求：${request.text}\n材料：${request.attachments.map(file => file.name).join('、') || '无'}`)],
      processOrigin: 'sample', seconds: 0, artifacts: [], change,
      managementTarget: request.managementTarget,
      unavailableReason: agent.systemOwned && !change ? managementUnavailableReason(request.text) : undefined,
    }],
  };
}
