import type {
  MobileAgentMessageIntent, MobileAgentMessageSelection, MobileAgentModel, MobileAgentTurn,
} from './mobile-agent.types';
import { mobileAgentReadOnlyReason } from './mobile-agent-continuation';
import { mobileAgentProcessMarkdown } from './mobile-agent-process';
import { mobileAgentVisible, mobileAgentTopicVisible } from './mobile-agent-access';

export function mobileAgentMessageSelection(model: MobileAgentModel, selection: MobileAgentMessageSelection) {
  if (model.actor.id !== selection.actorId || model.actor.generation !== selection.generation
    || model.topicId !== selection.topicId) return undefined;
  const topic = model.topics.find(item => item.id === selection.topicId && item.agentId === model.agentId);
  const agent = model.agents.find(item => item.id === topic?.agentId && mobileAgentVisible(item, model.actor.id));
  const turn = topic?.turns.find(item => item.id === selection.turnId);
  return topic && mobileAgentTopicVisible(topic, model) && agent && turn ? { topic, agent, turn } : undefined;
}

export function mobileAgentMessageReason(
  model: MobileAgentModel, selection: MobileAgentMessageSelection, intent: MobileAgentMessageIntent,
) {
  const source = mobileAgentMessageSelection(model, selection);
  if (!source) return '这条回答已不可访问。请关闭后重新选择。';
  const { topic, agent, turn } = source;
  if (turn.answerDeleted) return '这条回答已删除，请重新选择。';
  if (['running', 'waiting-device', 'clarification', 'approval', 'stopping'].includes(turn.phase)) return '这次工作尚未结束，请先处理或停止。';
  if (mobileAgentReadOnlyReason(topic)) return mobileAgentReadOnlyReason(topic);
  if (model.offline) return '当前离线。恢复连接后再操作。';
  if (model.confirming) return '先确认原请求是否已提交。';
  if (topic.archived) return '先恢复这个话题，再继续操作。';
  if (topic.turns.some(item => ['running', 'waiting-device', 'clarification', 'approval', 'stopping'].includes(item.phase)))
    return '先处理或停止当前工作。';
  if (intent === 'delete') return '';
  if (!agent.enabled) return '该 Agent 已停用。请先启用。';
  if (intent === 'fork' || intent === 'forward') return '';
  if (turn.change) return '这轮包含对象改动，不能自动重放。请向小派重新提出要求。';
  if (!model.modelsAvailable) return '账号还没有可用模型。请先打开 AI 设置。';
  if (!model.choices.some(item => item.id === turn.modelId)) return '原请求的模型已不可用，请选择模型后重新提出请求。';
  if (turn.attachments?.some(file => file.status !== 'ready' || (file.resourceId
    && !model.resources.some(resource => resource.id === file.resourceId
      && (resource.ownerId === model.actor.id || resource.grantedActorIds.includes(model.actor.id))))))
    return '原请求的材料已不可用。请重新选择材料后提出请求。';
  return '';
}

/** Ordered full-turn export; copying the answer continues to use output alone. */
export function mobileAgentTurnMarkdown(turn: MobileAgentTurn) {
  return [
    `## 请求\n\n${turn.request}`,
    ...(turn.attachments?.length ? [`## 提交材料\n\n${turn.attachments.map(file => `- ${file.name}`).join('\n')}`] : []),
    ...(turn.process.length ? [`## 工作过程${turn.processOrigin === 'sample' ? '（原型样例）' : ''}\n\n${mobileAgentProcessMarkdown(turn.process)}`] : []),
    `## 回答\n\n${turn.answerDeleted ? '回答已删除。' : turn.output}`,
    ...(turn.receipt ? [`## 操作回执\n\n${turn.receipt.label} (${turn.receipt.kind}: ${turn.receipt.id})`] : []),
    ...turn.artifacts.map(artifact => `## 成果：${artifact.name} · v${artifact.version}\n\n${artifact.localOnly
      ? '文件仅在原电脑，手机尚未取得内容。' : artifact.content}`),
  ].join('\n\n');
}
