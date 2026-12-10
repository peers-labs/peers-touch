import {
  mobileAgentMessageReason, mobileAgentMessageSelection,
  type MobileAgentAction, type MobileAgentModel,
} from '@peers-touch/ui-composite';
import { prototypeAgentId as identity } from './agent-identity';

/** Sample intents use the existing topic, queue and send owners. No provider calls. */
export function applyMessageAction(
  state: MobileAgentModel,
  action: Extract<MobileAgentAction, { type: 'message-action' }>,
  createTopic: (state: MobileAgentModel, agentId?: string) => MobileAgentModel,
  dispatch: (state: MobileAgentModel, action: MobileAgentAction) => MobileAgentModel,
): MobileAgentModel {
  if (!['message-actions', 'forward-message', 'delete-message'].includes(state.overlay.kind)
    || !('actorId' in state.overlay) || state.overlay.turnId !== action.turnId
    || state.overlay.topicId !== action.topicId || state.overlay.actorId !== action.actorId
    || state.overlay.generation !== action.generation) return state;
  if (mobileAgentMessageReason(state, action, action.intent)) return state;
  const { topic, turn } = mobileAgentMessageSelection(state, action)!;
  if (action.intent === 'delete') {
    if (state.overlay.kind !== 'delete-message') return state;
    return { ...state, overlay: { kind: 'none' }, notice: '回答已删除，请求、工作过程与成果保留。',
      topics: state.topics.map(item => item.id === topic.id ? { ...item,
        turns: item.turns.map(answer => answer.id === turn.id ? { ...answer, output: '', answerDeleted: true } : answer) } : item) };
  }
  if (action.intent === 'fork' || action.intent === 'forward') {
    const intent = action.intent;
    const target = action.intent === 'forward'
      ? state.agents.find(item => item.id === action.targetAgentId && item.id !== topic.agentId && item.enabled
        && item.ownerId === state.actor.id) : state.agents.find(item => item.id === topic.agentId);
    if (!target || (action.intent === 'forward' && (state.overlay.kind !== 'forward-message' || !state.modelsAvailable
      || !state.choices.some(item => item.id === state.defaultModel)))) return state;
    let next = createTopic(state, target.id);
    const index = topic.turns.findIndex(item => item.id === turn.id);
    const history = action.intent === 'fork' ? structuredClone(topic.turns.slice(0, index + 1)).map(item => ({
      ...item, id: identity('turn'),
    })) : [];
    next = { ...next, navigation: [...state.navigation, {
      page: state.page, agentId: state.agentId, topicId: state.topicId, profileAgentId: state.profileAgentId,
    }], managementOrigin: undefined, error: '', notice: '',
    topics: next.topics.map(item => item.id === next.topicId ? { ...item,
      title: action.intent === 'fork' ? `${topic.title} · 分支` : `来自${topic.title}`,
      origin: { kind: intent, topicId: topic.id, turnId: turn.id },
      modelId: action.intent === 'fork' ? turn.modelId || '' : '',
      turns: history,
      draft: action.intent === 'forward' ? `请基于以下转发内容继续处理。\n\n## 原请求\n\n${turn.request}\n\n## 回答\n\n${turn.output}` : '',
    } : item) };
    return action.intent === 'forward' ? dispatch(next, { type: 'send' }) : next;
  }
  const text = action.intent === 'regenerate' ? turn.request
    : `请继续补充以下回答，避免重复已有内容。\n\n## 原请求\n\n${turn.request}\n\n## 已有回答\n\n${turn.output}`;
  const next = { ...state, overlay: { kind: 'none' as const }, notice: '', error: '',
    topics: state.topics.map(item => item.id === topic.id ? { ...item, queued: [...item.queued, {
      id: identity('queued'), text, modelId: turn.modelId!, attachments: structuredClone(turn.attachments ?? []),
    }] } : item) };
  // Append after existing work; a paused queue stays paused. Never consume the composer.
  return !topic.queuePaused && !topic.queued.length ? dispatch(next, { type: 'start-queued' })
    : { ...next, notice: '已排入下一轮，原回答与输入草稿保留。' };
}
