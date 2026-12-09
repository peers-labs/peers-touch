import type {
  MobileAgentAction, MobileAgentModel, MobileAgentTopic, MobileAgentTurn,
} from '@peers-touch/ui-composite';
import { reportArtifacts, sampleAgentHistoryPage } from './agent-model';
import { sampleProcessNote, settleSampleProcess } from './agent-process';
import { applyManagementChange, managementUnavailableReason, planManagementRequest } from './agent-management';
import { prototypeAgentId as identity } from './agent-identity';
import { mobileAgentTaskGroups, mobileAgentExecutionBlocked, mobileAgentReadOnlyReason } from '@peers-touch/ui-composite';
import { applyMessageAction } from './agent-message-actions';
import { admitQueued, beginQueueEdit, changeComposerDraft, finishQueueEdit,
  mobileAgentWorkActive as busy, reorderQueued } from './agent-queue';

const updateTopic = (state: MobileAgentModel, update: (topic: MobileAgentTopic) => MobileAgentTopic, id = state.topicId) =>
  ({ ...state, topics: state.topics.map(topic => topic.id === id ? update(topic) : topic) });
const updateTurn = (state: MobileAgentModel, id: string, update: (turn: MobileAgentTurn) => MobileAgentTurn, topicId = state.topicId) =>
  updateTopic(state, topic => ({ ...topic, updatedAt: Date.now(), time: '刚刚',
    turns: topic.turns.map(turn => turn.id === id ? update(turn) : turn) }), topicId);
const location = (state: MobileAgentModel) => ({
  page: state.page, agentId: state.agentId, topicId: state.topicId, profileAgentId: state.profileAgentId,
});
const accessibleLocation = (state: MobileAgentModel, target: ReturnType<typeof location>) => {
  if (['home', 'reminders', 'outcomes'].includes(target.page)) return true;
  const agentId = target.page === 'profile' ? target.profileAgentId : target.agentId;
  if (!state.agents.some(agent => agent.id === agentId && agent.ownerId === state.actor.id)) return false;
  return target.page === 'profile' || state.topics.some(topic => topic.id === target.topicId && topic.agentId === target.agentId);
};
const openedAt = (state: MobileAgentModel) => Math.max(Date.now(), ...state.topics.map(item => (item.lastOpenedAt ?? 0) + 1));
const topicActions = new Set([
  'draft', 'model', 'rename-topic', 'archive-topic', 'delete-topic', 'send', 'start-queued',
  'apply-change', 'reject-change', 'refresh-change', 'stop', 'confirm-stop', 'retry-turn',
  'submit-answer', 'approval', 'renew-approval', 'attach', 'attachment-ready', 'retry-attachment',
  'remove-attachment', 'remove-queued', 'edit-queued', 'select-message',
  'save-queued', 'cancel-queue-edit', 'toggle-queue', 'toggle-queue-expanded', 'reorder-queued', 'run-queued-now',
]);
const pendingStopActions = new Set([
  'toggle-queue', 'edit-queued', 'save-queued', 'cancel-queue-edit', 'remove-queued',
  'reorder-queued', 'run-queued-now',
]);
function newTopic(state: MobileAgentModel, agentId = state.agentId): MobileAgentModel {
  if (!state.agents.some(agent => agent.id === agentId && agent.ownerId === state.actor.id)) return state;
  const id = identity('topic');
  return { ...state, page: 'conversation', navigation: [], agentId, topicId: id, searchTurnId: '', overlay: { kind: 'none' },
    taskOrder: { ...state.taskOrder, unpinned: [id, ...state.taskOrder.unpinned] },
    topics: [...state.topics, { id, agentId, title: '新话题', time: '刚刚', archived: false,
      updatedAt: Date.now(), lastOpenedAt: openedAt(state),
      draft: '', modelId: '', attachments: [], turns: [], queued: [] }] };
}
export function mobileAgentReducer(state: MobileAgentModel, action: MobileAgentAction): MobileAgentModel {
  const topicId = 'topicId' in action ? action.topicId : state.topicId;
  const topic = state.topics.find(item => item.id === topicId);
  if ('actorId' in action && (action.actorId !== state.actor.id || action.generation !== state.actor.generation)) return state;
  if (topicActions.has(action.type) && (!topic
    || !state.agents.some(agent => agent.id === topic.agentId && agent.ownerId === state.actor.id))) return state;
  if (topic && mobileAgentReadOnlyReason(topic) && topicActions.has(action.type)
    && !['attachment-ready', 'confirm-stop', 'select-message', 'cancel-queue-edit', 'toggle-queue-expanded'].includes(action.type)) return state;
  if (topic?.stopRequest && pendingStopActions.has(action.type)) return state;
  switch (action.type) {
    case 'retry-reminders': return state.reminderReadback ? { ...state,
      reminderReadback: { ...state.reminderReadback, phase: 'ready', error: '' } } : state;
    case 'next-reminder-page': return state.reminderReadback ? { ...state, tasks: [],
      reminderReadback: { ...state.reminderReadback, phase: 'ready', error: '', hasMore: false } } : state;
    case 'retry-reminder-detail':
    case 'next-reminder-run-page':
      return state.reminderReadback?.detail ? { ...state, reminderReadback: { ...state.reminderReadback,
        detail: { ...state.reminderReadback.detail, phase: 'ready', error: '',
          ...(action.type === 'next-reminder-run-page' ? { runs: [], hasMore: false } : {}) } } } : state;
    case 'open-reminder-origin': {
      const task = state.tasks.find(item => item.id === action.jobId && item.ownerId === state.actor.id);
      const run = action.runId && state.reminderReadback?.detail?.runs.find(item => item.id === action.runId);
      if (!task?.source || (action.runId && !run)) return state;
      const next = mobileAgentReducer(state, { type: 'open-topic', id: task.source.conversationId,
        turnId: run ? run.turnId : undefined });
      return { ...next, navigation: [...state.navigation, location(state)] };
    }
    case 'artifact-output':
      return { ...state, notice: `原型系统操作示例：${action.operation === 'download' ? '下载' : '分享'}第 ${action.version} 版。` };
    case 'reading-state':
      if (!topic || action.topicId !== state.topicId || !topic.turns.some(turn => turn.id === action.turnId)) return state;
      return updateTopic(state, item => ({ ...item, readingState: {
        turnId: action.turnId, messageId: action.messageId, expandedProcessIds: [...action.expandedProcessIds],
      } }), action.topicId);
    case 'answer-draft':
      if (action.topicId !== state.topicId || action.actorId !== state.actor.id || action.generation !== state.actor.generation) return state;
      return { ...state, answerDraft: action.value, error: '' };
    case 'history-page':
      if (!topic?.history || state.offline) return state;
      return updateTopic(state, item => ({
        ...item, turns: sampleAgentHistoryPage(action.direction === 'older'),
        history: { hasOlder: action.direction !== 'older', hasNewer: action.direction === 'older',
          loading: false, revision: (item.history?.revision ?? 0) + 1 },
        readingState: { turnId: '', expandedProcessIds: [] },
      }));
    case 'message-action': return applyMessageAction(state, action, newTopic, mobileAgentReducer);
    case 'open-agent': {
      if (!state.agents.some(agent => agent.id === action.id && agent.ownerId === state.actor.id))
        return { ...state, error: '这个助手不在当前账号可访问的范围内。' };
      const recent = state.topics.filter(item => item.agentId === action.id && !item.archived)
        .sort((a, b) => (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0) || b.updatedAt - a.updatedAt)[0];
      return recent ? updateTopic({ ...state, page: 'conversation', navigation: [], agentId: action.id, topicId: recent.id, searchTurnId: '', overlay: { kind: 'none' } },
        item => ({ ...item, lastOpenedAt: openedAt(state) }))
        : newTopic(state, action.id);
    }
    case 'open-topic': {
      const target = state.topics.find(item => item.id === action.id);
      return target && state.agents.some(agent => agent.id === target.agentId && agent.ownerId === state.actor.id)
        ? updateTopic({ ...state, page: 'conversation', navigation: [], agentId: target.agentId, topicId: target.id,
          searchTurnId: target.turns.some(turn => turn.id === action.turnId) ? action.turnId! : '', overlay: { kind: 'none' } },
          item => ({ ...item, lastOpenedAt: openedAt(state) })) : state;
    }
    case 'home-pane': return { ...state, homePane: action.value };
    case 'toggle-attention': return { ...state, attentionOnly: !state.attentionOnly };
    case 'task-readback': {
      if (!topic?.continuation || action.continuation.taskId !== topic.continuation.taskId
        || action.continuation.conversationId !== topic.id || action.continuation.revision <= topic.continuation.revision
        || !state.agents.some(agent => agent.id === topic.agentId && agent.ownerId === state.actor.id)) return state;
      return updateTopic(state, item => ({
        ...item, continuation: structuredClone(action.continuation), turns: structuredClone(action.turns),
      }), topic.id);
    }
    case 'pin-task': {
      const groups = mobileAgentTaskGroups(state);
      const target = [...groups.pinned, ...groups.unpinned].find(item => item.id === action.id);
      if (!target || groups.pinned.some(item => item.id === action.id) === action.pinned) return state;
      const region = action.pinned ? 'pinned' : 'unpinned';
      const taskOrder = {
        pinned: state.taskOrder.pinned.filter(id => id !== action.id),
        unpinned: state.taskOrder.unpinned.filter(id => id !== action.id),
      };
      taskOrder[region] = [action.id, ...taskOrder[region]];
      return { ...state, taskOrder };
    }
    case 'reorder-tasks': {
      const current = mobileAgentTaskGroups(state)[action.region].map(item => item.id);
      const requested = new Set(action.ids);
      if (action.ids.length !== current.length || requested.size !== current.length
        || current.some(id => !requested.has(id))) return state;
      if (current.every((id, index) => id === action.ids[index])) return state;
      // Retain archived IDs in their slots; a visible permutation cannot erase their placement.
      const stored = state.taskOrder[action.region];
      const full = [...stored, ...current.filter(id => !stored.includes(id))];
      let index = 0;
      return { ...state, taskOrder: { ...state.taskOrder,
        [action.region]: full.map(id => requested.has(id) ? action.ids[index++] : id) } };
    }
    case 'start-task': {
      if (state.overlay.kind !== 'new-task' || state.offline || state.confirming
        || !state.agents.some(agent => agent.id === action.agentId && agent.ownerId === state.actor.id && agent.enabled)) return state;
      return { ...newTopic(state, action.agentId), searchOpen: false, search: '', managementOrigin: undefined,
        notice: '', error: '' };
    }
    case 'create-agent': {
      if (state.overlay.kind !== 'new-agent') return state;
      const name = state.newAgentName.trim();
      const description = state.newAgentDescription.trim();
      const instructions = state.newAgentInstructions.trim();
      if (!name || !description) return { ...state, error: '请填写 Agent 名称和用途。' };
      const applied = applyManagementChange(state, {
        actorId: state.actor.id, scopeGeneration: state.actor.generation, status: 'pending',
        operation: { kind: 'create-agent', name, description, instructions: instructions || description },
      });
      if (applied.status !== 'applied') return { ...state, error: applied.status === 'conflict'
        ? '已有同名 Agent，请换一个名称。' : applied.reason || '未创建 Agent。' };
      return { ...applied.model, page: 'home', homePane: 'agents', navigation: [], overlay: { kind: 'none' },
        searchOpen: false, search: '', newAgentName: '', newAgentDescription: '', newAgentInstructions: '',
        notice: `已创建 ${name}`, error: '' };
    }
    case 'back': {
      const navigation = state.navigation.filter(target => accessibleLocation(state, target));
      return state.overlay.kind !== 'none' ? { ...state, overlay: { kind: 'none' }, error: '' }
        : navigation.length ? { ...state, ...navigation[navigation.length - 1],
          navigation: navigation.slice(0, -1), notice: '', error: '' }
          : { ...state, page: 'home', notice: '', error: '' };
    }
    case 'open-page':
      return { ...state, page: action.page, navigation: [...state.navigation, location(state)],
        overlay: { kind: 'none' }, error: '' };
    case 'open-profile': {
      const agent = state.agents.find(item => item.id === (action.id || state.agentId) && item.ownerId === state.actor.id);
      return agent ? { ...state, page: 'profile', navigation: [...state.navigation, location(state)],
        profileAgentId: agent.id, overlay: { kind: 'none' }, error: '' }
        : { ...state, error: '这个助手不在当前账号可访问的范围内。' };
    }
    case 'prepare-management':
      return { ...state, overlay: { kind: 'management', purpose: action.purpose, target: action.target },
        managementDraft: '', error: '' };
    case 'submit-management':
      if (!state.managementDraft.trim()) return state;
      return mobileAgentReducer(state, { type: 'ask-management', request: state.managementDraft.trim(),
        target: state.overlay.kind === 'management' ? state.overlay.target : undefined, isolated: true });
    case 'return-to-origin': {
      const origin = state.managementOrigin;
      if (!origin) return state;
      const accessible = accessibleLocation(state, origin.location);
      return { ...state, ...(accessible ? origin.location : { page: 'home' as const }),
        navigation: accessible ? origin.navigation.filter(target => accessibleLocation(state, target)) : [], managementOrigin: undefined,
        overlay: { kind: 'none' }, notice: '', error: '' };
    }
    case 'overlay': {
      const selected = action.value;
      const entry = selected.kind === 'process-details'
        ? topic?.turns.find(turn => turn.id === selected.turnId)?.process.find(item => item.id === selected.processId) : undefined;
      const readback = entry?.source && (entry.kind === 'browser' || entry.kind === 'terminal') ? {
        ...entry.source, phase: state.toolReadback?.phase === 'loading' ? 'loading' as const
          : entry.kind === 'terminal' ? 'failed' as const : 'ready' as const,
        error: entry.kind === 'terminal' ? '原执行端暂时无法读取，请恢复连接后重试。' : '',
        facts: entry.kind === 'browser' ? ['控制权按原执行端授权处理，手机只查看记录。'] : [],
      } : undefined;
      return { ...state, overlay: action.value, error: '',
        toolReadback: readback,
        ...(action.value.kind === 'rename' ? { formName: topic?.title ?? '' } : {}),
      };
    }
    case 'tool-view-read':
      if (!state.toolReadback) return state;
      return { ...state, toolReadback: { ...state.toolReadback, phase: 'ready', error: '',
        facts: ['原型沙箱输出样例，手机只读取有界内容。'],
        output: { text: action.mode === 'next' ? '后续输出片段' : '当前输出片段', truncated: action.mode === 'next',
          status: 'running' },
      } };
    case 'field': return { ...state, [action.field]: action.value, error: '' };
    case 'ask-management': {
      const peer = state.agents.find(agent => agent.ownerId === state.actor.id && agent.systemOwned);
      if (!peer) return { ...state, error: '当前账号的内置助手尚未就绪。' };
      const original = state.topics.find(item => item.id === state.topicId && item.agentId === peer.id && !item.archived);
      const sameWork = original && !action.isolated && !original.draft.trim() && !original.attachments.length
        && state.page !== 'home' && state.page !== 'reminders';
      const next = sameWork ? { ...state, page: 'conversation' as const, navigation: [],
        agentId: peer.id, topicId: original.id, overlay: { kind: 'none' as const } }
        : { ...newTopic(state, peer.id), managementOrigin: state.managementOrigin
          ?? { location: location(state), navigation: state.navigation } };
      return updateTopic({ ...next, notice: '' }, item => ({ ...item, draft: action.request, managementTarget: action.target }));
    }
    case 'toggle-search': return { ...state, searchOpen: !state.searchOpen, search: '' };
    case 'search': return { ...state, search: action.value };
    case 'next-search-page': return state.searchResults ? { ...state,
      searchResults: { ...state.searchResults, items: [], hasMore: false, phase: 'ready' } } : state;
    case 'retry-search': return state.searchResults ? { ...state,
      searchResults: { ...state.searchResults, phase: 'ready', error: '' } } : state;
    case 'open-search-hit': {
      const hit = state.searchResults?.items.find(item => item.id === action.id);
      const next = hit ? mobileAgentReducer(state, hit.kind === 'agent'
        ? { type: 'open-agent', id: hit.agentId }
        : { type: 'open-topic', id: hit.topicId, turnId: hit.turnId }) : state;
      return hit ? { ...next, searchMessageId: hit.messageId } : state;
    }
    case 'toggle-archived': return { ...state, showArchived: !state.showArchived };
    case 'draft': return updateTopic(state, item => changeComposerDraft(item, { text: action.value }));
    case 'model': return updateTopic(state, item => changeComposerDraft(item, { modelId: action.value }));
    case 'default-model': return { ...state, defaultModel: action.value || state.choices[0]?.id || '' };
    case 'new-topic': return newTopic(state);
    case 'rename-topic':
      if (!state.formName.trim()) return { ...state, error: '话题名称不能为空。' };
      return { ...updateTopic(state, item => ({ ...item, title: state.formName.trim() })), overlay: { kind: 'none' } };
    case 'archive-topic':
      if (topic?.turns.some(busy)) return { ...state, error: '先处理或停止当前工作，再归档话题。' };
      return { ...updateTopic(state, item => ({ ...item, archived: !item.archived })), overlay: { kind: 'none' },
        notice: topic?.archived ? '话题已恢复，可以继续工作。' : '话题已归档，可从话题列表恢复。' };
    case 'delete-topic':
      if (topic?.turns.some(busy)) return { ...state, error: '当前工作还未结束，不能删除话题。' };
      return { ...state, retainedArtifacts: [...state.retainedArtifacts, ...(topic?.turns.flatMap(turn => turn.artifacts.map(artifact =>
        ({ ownerId: state.actor.id, topicTitle: topic.title, artifact }))) ?? [])],
        topics: state.topics.filter(item => item.id !== state.topicId),
        taskOrder: { pinned: state.taskOrder.pinned.filter(id => id !== state.topicId),
          unpinned: state.taskOrder.unpinned.filter(id => id !== state.topicId) },
        page: 'home', navigation: [], overlay: { kind: 'none' },
        notice: '话题已删除，成果保留在目录的「我的成果」。' };
    case 'send': {
      if (topic?.queueEdit) return mobileAgentReducer(state, { type: 'save-queued' });
      const agent = state.agents.find(item => item.id === state.agentId && item.ownerId === state.actor.id);
      if (!topic || topic.archived || topic.agentId !== agent?.id || state.offline || state.confirming || !state.modelsAvailable || !agent?.enabled
        || !topic.draft.trim() || topic.attachments.some(item => item.status !== 'ready')) return state;
      if (!state.choices.some(choice => choice.id === (topic.modelId || state.defaultModel)))
        return { ...state, error: '所选模型已不可用。请选择可用模型，文字与材料已保留。' };
      return updateTopic({ ...state, notice: '', error: '' }, item => {
        const queued = { ...item, draft: '', attachments: [], managementTarget: undefined,
          queued: [...item.queued, structuredClone({ id: identity('queued'), text: item.draft.trim(),
            attachments: item.attachments, modelId: item.modelId || state.defaultModel, managementTarget: item.managementTarget })] };
        return admitQueued(state, queued, queued.queued[0].id);
      });
    }
    case 'start-queued': {
      if (!topic?.queued.length) return state;
      const next = admitQueued(state, topic, topic.queued[0].id);
      return next === topic ? state : updateTopic(state, () => next, topic.id);
    }
    case 'run-queued-now': {
      if (!topic) return state;
      const next = admitQueued(state, topic, action.id, true);
      return next === topic ? state : { ...updateTopic(state, () => next), notice: '', error: '', overlay: { kind: 'none' } };
    }
    case 'advance':
      if (state.offline || state.confirming || topic?.stopRequest || (topic && mobileAgentExecutionBlocked(topic)) || !state.topics.some(item => item.id === action.topicId
        && state.agents.some(agent => agent.id === item.agentId && agent.ownerId === state.actor.id))) return state;
      return updateTurn(state, action.turnId, current => {
        if (current.phase !== 'running') return current;
        if (current.change && (current.change.actorId !== state.actor.id || current.change.scopeGeneration !== state.actor.generation))
          return { ...current, phase: 'failed', change: { ...current.change, status: 'denied' },
            output: '账号或授权范围已变化，请重新提出请求。' };
        if (current.seconds < 2) return { ...current, seconds: current.seconds + 1,
          process: [...current.process, { id: identity('process'), kind: 'tool', name: 'read_context',
            title: current.seconds === 0 ? '读取请求与材料' : '核对来源与已有交互合同', status: 'complete',
            arguments: JSON.stringify({ request: current.request, materials: current.attachments?.map(file => file.name) ?? [] }, null, 2),
            result: current.seconds === 0 ? '已读取本轮提交的文字与材料快照。' : '已核对对话、审批、停止与成果的衔接。' }],
          output: '已核对主要交互路径，正在整理结论与成果。' };
        if (current.change) return { ...current, phase: 'approval', seconds: current.seconds + 1,
          process: [...current.process, { id: identity('process'), kind: 'tool', name: 'request_approval',
            title: '等待确认本次对象改动', status: 'waiting', arguments: JSON.stringify(current.change.operation, null, 2) }],
          output: '已整理本次改动。请核对对象、内容与当前账号范围，再决定是否应用。' };
        if (current.unavailableReason) return { ...current, phase: 'failed', output: current.unavailableReason,
          process: [...settleSampleProcess(current.process, 'failed'), sampleProcessNote('当前请求无法执行', current.unavailableReason, 'failed')] };
        return { ...current, phase: 'complete', seconds: current.seconds + 1,
          directionBoundary: current.directionBoundary ? { ...current.directionBoundary, state: 'settled' } : undefined,
          output: '已完成整理。\n\n核心建议是保留同一条工作线，减少页面切换。附件、审批和成果沿原话题组织，失败时保留已有内容。\n\n调研摘要已生成，可从成果区打开或下载。',
          process: [...settleSampleProcess(current.process, 'complete'), ...reportArtifacts(current.id).map((artifact, index, versions) => ({
            id: identity('process'), kind: 'file-write' as const, title: `写入调研摘要 · 第 ${artifact.version} 版`,
            status: 'complete' as const, path: artifact.name, before: index ? versions[index - 1].content : '', after: artifact.content,
          }))],
          artifacts: reportArtifacts(current.id) };
      }, action.topicId);
    case 'apply-change': {
      const current = topic?.turns.find(turn => turn.id === action.turnId);
      if (!current?.change || current.phase !== 'approval' || current.change.status !== 'pending' || state.offline || state.confirming) return state;
      const operation = current.change.operation;
      const applied = applyManagementChange(state, current.change);
      return updateTurn(applied.model, current.id, turn => ({ ...turn,
        phase: applied.status === 'applied' ? 'complete' : 'failed',
        change: { ...current.change!, status: applied.status, reason: applied.reason },
        receipt: applied.receipt,
        process: [...settleSampleProcess(turn.process, applied.status === 'applied' ? 'complete' : 'failed'),
          { id: identity('process'), kind: 'tool', name: operation.kind,
            title: applied.status === 'applied' ? '对象改动已应用' : '对象改动未应用',
            status: applied.status === 'applied' ? 'complete' : 'failed',
            arguments: JSON.stringify(operation, null, 2),
            result: JSON.stringify(applied.receipt ?? { reason: applied.reason }, null, 2) }],
        output: applied.status === 'applied' ? '改动已应用到原对象。你可以从下方打开并核对。' : applied.reason || '未应用本次改动。',
      }));
    }
    case 'reject-change': {
      const current = topic?.turns.find(turn => turn.id === action.turnId);
      if (!current?.change || current.phase !== 'approval' || current.change.status !== 'pending' || state.offline || state.confirming
        || current.change.actorId !== state.actor.id || current.change.scopeGeneration !== state.actor.generation) return state;
      return updateTurn(state, current.id, turn => ({ ...turn, phase: 'stopped',
        process: [...settleSampleProcess(turn.process, 'stopped'), sampleProcessNote('用户取消本次改动', '原对象没有变化。', 'stopped')],
        change: { ...current.change!, status: 'rejected' }, output: '这次改动已取消，原对象没有变化。' }));
    }
    case 'refresh-change': {
      const current = topic?.turns.find(turn => turn.id === action.turnId);
      if (!current?.change || current.change.status !== 'conflict' || state.offline || state.confirming
        || current.change.actorId !== state.actor.id || current.change.scopeGeneration !== state.actor.generation) return state;
      const op = current.change.operation;
      const target = current.managementTarget ?? ('agentId' in op ? op.agentId : 'taskId' in op ? op.taskId : undefined);
      const change = planManagementRequest(state, current.request, target);
      return change ? updateTurn(state, current.id, turn => ({ ...turn, phase: 'approval', change,
        output: '已读取当前对象版本，请重新核对这份改动。' })) : state;
    }
    case 'stop': {
      const current = topic?.turns.find(busy);
      if (!topic || topic.stopRequest || topic.queueEdit || topic.archived || state.offline || state.confirming
        || !current || current.id !== action.turnId || current.phase === 'stopping') return state;
      return { ...updateTopic(state, item => ({ ...item,
        stopRequest: { commandId: identity('stop'), turnId: action.turnId, scope: action.scope,
          actorId: action.actorId, generation: action.generation },
        turns: item.turns.map(turn => turn.id === action.turnId ? { ...turn, phase: 'stopping' } : turn),
      }), topic.id), error: '', notice: action.topicId === state.topicId
        ? '正在确认停止，已产生的内容会保留。' : state.notice };
    }
    case 'confirm-stop': {
      const pending = topic?.stopRequest;
      if (!topic || !pending || pending.commandId !== action.commandId || pending.turnId !== action.turnId
        || pending.actorId !== action.actorId || pending.generation !== action.generation) return state;
      const settled: MobileAgentTopic = { ...topic, stopRequest: undefined, queuePaused: pending.scope === 'all',
        turns: topic.turns.map(turn => turn.id === action.turnId ? { ...turn,
          phase: turn.phase === 'complete' || turn.phase === 'failed' ? turn.phase : 'stopped',
          process: turn.phase === 'complete' || turn.phase === 'failed' ? turn.process
            : [...settleSampleProcess(turn.process, 'stopped'), sampleProcessNote('已确认停止',
              pending.scope === 'all' ? '已停止当前轮次并暂停本话题队列；已有内容与草稿保留。' : '已停止当前轮次；下一条排队请求可以继续。', 'stopped')],
          change: turn.change?.status === 'pending' ? { ...turn.change, status: 'rejected' } : turn.change,
        } : turn) };
      const next = pending.scope === 'current' && settled.queued.length
        ? admitQueued(state, settled, settled.queued[0].id) : settled;
      return { ...updateTopic(state, () => next, topic.id), notice: topic.id !== state.topicId ? state.notice
        : pending.scope === 'all' ? '已停止全部。排队请求已保留，可恢复队列。'
          : next !== settled ? '本轮已停止，已开始下一条请求。'
            : settled.queued.length ? '本轮已停止，下一条请求暂不可执行，请检查队列。' : '本轮已停止。' };
    }
    case 'retry-turn': {
      if (state.offline || state.confirming || !state.modelsAvailable) return state;
      if (topic?.archived || topic?.turns.some(busy)) return state;
      const last = topic?.turns.find(turn => turn.id === action.id);
      if (last?.change && ['denied', 'conflict', 'applied'].includes(last.change.status)) return state;
      if (last && !state.choices.some(choice => choice.id === last.modelId)) return { ...state, error: '原请求的模型已不可用，请选择模型后重新提出请求。' };
      const op = last?.change?.operation;
      const target = last?.managementTarget ?? (op && 'agentId' in op ? op.agentId : op && 'taskId' in op ? op.taskId : undefined);
      const change = last?.change ? planManagementRequest(state, last.request, target) : undefined;
      if (last?.change && !change) return updateTurn(state, last.id, current => ({ ...current,
        phase: 'failed', change: { ...last.change!, status: 'denied', reason: '原请求的对象已不可访问。请重新提出请求。' },
        output: '原请求的对象已不可访问。请求与材料已保留，请重新提出请求。', receipt: undefined }));
      return last && ['failed', 'stopped'].includes(last.phase)
        && state.agents.some(agent => agent.id === topic?.agentId && agent.ownerId === state.actor.id && agent.enabled)
        ? updateTurn({ ...state, notice: '' }, last.id, current => ({ ...current,
          phase: mobileAgentExecutionBlocked(topic!) ? 'waiting-device' : 'running', seconds: 0,
          change, receipt: undefined })) : state;
    }
    case 'submit-answer': {
      const current = topic?.turns.find(item => item.phase === 'clarification');
      if (!current || !state.answerDraft.trim() || state.offline || state.confirming) return state;
      return { ...updateTurn(state, current.id, item => ({ ...item, phase: 'approval', answer: state.answerDraft,
        process: [...settleSampleProcess(item.process, 'complete'), sampleProcessNote('收到用户回答', `读者确认：${state.answerDraft}`),
          { id: identity('process'), kind: 'tool', name: 'request_approval', title: '请求允许写入调研摘要', status: 'waiting',
            arguments: JSON.stringify({ action: 'write_file', path: '移动端 Agent 调研摘要.md' }, null, 2) }],
        output: '已按你选择的读者整理摘要，写入文件前需要你确认。' })), answerDraft: '' };
    }
    case 'approval': {
      const current = topic?.turns.find(item => item.id === action.turnId);
      if (!current || current.change || current.phase !== 'approval' || current.approvalExpired || state.offline || state.confirming) return state;
      return { ...updateTurn(state, current.id, item => ({ ...item,
        phase: action.allow ? mobileAgentExecutionBlocked(topic!) ? 'waiting-device' : 'running' : 'stopped',
        seconds: 1, process: [...settleSampleProcess(item.process, action.allow ? 'complete' : 'stopped'),
          sampleProcessNote(action.allow ? '用户允许本次文件写入' : '用户拒绝本次文件写入',
            action.allow ? '按本次确认的参数继续执行。' : '文件未写入，已有内容保留。', action.allow ? 'complete' : 'stopped')],
        output: action.allow ? mobileAgentExecutionBlocked(topic!)
          ? '已允许本次操作，等待原电脑连接后继续。' : '已允许本次操作，正在生成摘要。'
          : '本次文件写入已拒绝。已整理的内容保留，没有生成新文件。' })),
        overlay: { kind: 'none' } };
    }
    case 'renew-approval': {
      const expired = topic?.turns.find(item => item.phase === 'approval' && item.approvalExpired);
      if (!expired || state.offline || state.confirming) return state;
      return { ...state, notice: '最新状态：这次确认已过期，原工作和材料保留。' };
    }
    case 'attach': return { ...updateTopic(state, item => changeComposerDraft(item, {
      attachments: [...(item.queueEdit?.draft.attachments ?? item.attachments), action.attachment],
    })), overlay: { kind: 'none' } };
    case 'attachment-ready': return updateTopic(state, item => {
      const ready = (file: MobileAgentTopic['attachments'][number]) => file.id === action.id && file.status === 'uploading'
        ? { ...file, status: 'ready' as const, reading: false, contentSnapshot: action.contentSnapshot ?? file.contentSnapshot } : file;
      return { ...item, attachments: item.attachments.map(ready),
        queueEdit: item.queueEdit ? { ...item.queueEdit, draft: { ...item.queueEdit.draft,
          attachments: item.queueEdit.draft.attachments.map(ready) } } : undefined };
    }, action.topicId);
    case 'retry-attachment': return updateTopic(state, item => changeComposerDraft(item, {
      attachments: (item.queueEdit?.draft.attachments ?? item.attachments).map(file =>
        file.id === action.id && file.size <= 10 * 1024 * 1024 ? { ...file, status: 'uploading' } : file),
    }));
    case 'remove-attachment': return updateTopic(state, item => changeComposerDraft(item, {
      attachments: (item.queueEdit?.draft.attachments ?? item.attachments).filter(file => file.id !== action.id),
    }));
    case 'remove-queued':
      if (state.offline || state.confirming || (topic?.queueEdit && topic.queueEdit.id !== action.id)) return state;
      return updateTopic(state, item => {
        const current = item.queueEdit ? finishQueueEdit(item, false) : item;
        const remaining = current.queued.filter(entry => entry.id !== action.id);
        return { ...current, queued: remaining, queueExpanded: remaining.length ? current.queueExpanded : false };
      });
    case 'edit-queued':
      if (state.offline || state.confirming) return state;
      return updateTopic(state, item => beginQueueEdit(item, action.id));
    case 'save-queued': {
      if (!topic?.queueEdit || topic.archived || state.offline || state.confirming || !state.modelsAvailable
        || !state.agents.some(agent => agent.id === topic.agentId && agent.enabled && agent.ownerId === state.actor.id)) return state;
      const modelId = topic.queueEdit.draft.modelId || state.defaultModel;
      if (!state.choices.some(choice => choice.id === modelId)) return { ...state, error: '所选模型已不可用，请重新选择。' };
      return updateTopic({ ...state, error: '' }, item => finishQueueEdit(changeComposerDraft(item, { modelId }), true));
    }
    case 'cancel-queue-edit': return updateTopic(state, item => finishQueueEdit(item, false));
    case 'reorder-queued':
      if (state.offline || state.confirming || topic?.queueEdit) return state;
      return updateTopic(state, item => reorderQueued(item, action.ids));
    case 'toggle-queue':
      if (state.offline || state.confirming || topic?.queueEdit) return state;
      return updateTopic(state, item => ({ ...item, queuePaused: !item.queuePaused }));
    case 'toggle-queue-expanded': return updateTopic(state, item => ({ ...item, queueExpanded: !item.queueExpanded }));
    case 'restore-models': return { ...state, modelsAvailable: true, overlay: { kind: 'none' }, notice: '模型目录已就绪，草稿保留。' };
    case 'recover': return { ...state, offline: false, notice: '已恢复原话题，正文与草稿保留。' };
    case 'confirm-command': return { ...state, confirming: false, notice: '原请求已提交，已读回同一轮结果。未重复发送。' };
    case 'select-message': {
      const source = state.topics.find(item => item.id === state.topicId && item.agentId === state.agentId);
      const turn = source?.turns.find(item => item.id === action.id);
      if (!turn || turn.answerDeleted || busy(turn)) return state;
      return { ...state, selectedTurnId: turn.id, overlay: { kind: 'message-actions', turnId: turn.id,
        topicId: source!.id, actorId: state.actor.id, generation: state.actor.generation } };
    }
    case 'notice': return { ...state, notice: action.value, error: '' };
  }
  const unhandled: never = action;
  return unhandled;
}
