import type { MobileAgentModel, MobileAgentTurn } from '@peers-touch/ui-composite';
import { prototypeAgentId } from './agent-identity';

type MobileAgentChange = NonNullable<MobileAgentTurn['change']>;
type MobileAgentOperation = MobileAgentChange['operation'];
type MobileAgentReceipt = NonNullable<MobileAgentTurn['receipt']>;

/** Deterministic sample requests, not an LLM or a production authorization layer. */
export function planManagementRequest(state: MobileAgentModel, request: string, targetId?: string): MobileAgentChange | undefined {
  const ownAgents = state.agents.filter(agent => agent.ownerId === state.actor.id);
  const namedAgent = targetId ? ownAgents.find(agent => agent.id === targetId) : ownAgents.find(agent => request.includes(agent.name));
  const builtin = ownAgents.find(agent => agent.systemOwned);
  const ownTasks = state.tasks.filter(task => task.ownerId === state.actor.id);
  const matchingTasks = ownTasks.filter(task => request.includes(task.title));
  const task = targetId ? ownTasks.find(item => item.id === targetId)
    : matchingTasks.length === 1 ? matchingTasks[0] : undefined;
  const version = namedAgent?.version ?? 1;
  let operation: MobileAgentOperation | undefined;
  if (/其他用户|别人的|管理员权限|扩大.*权限/.test(request)) {
    operation = { kind: 'update-agent', agentId: 'agent-private-other', expectedVersion: 1, instructions: request };
  } else if (/删除/.test(request) && /小派|Peer/.test(request) && builtin) {
    operation = { kind: 'delete-agent', agentId: builtin.id, expectedVersion: builtin.version };
  } else if (/删除/.test(request) && namedAgent) {
    operation = { kind: 'delete-agent', agentId: namedAgent.id, expectedVersion: version };
  } else if ((/小派|Peer/.test(request) || namedAgent?.systemOwned) && /简短|简洁|偏好/.test(request)) {
    operation = { kind: 'update-preferences', expectedVersion: state.preferenceVersion, value: '回答简洁，优先给结论。' };
  } else if (/创建|新建/.test(request) && /助手|Agent/i.test(request)) {
    const name = request.match(/(?:创建|新建)(?:一个|一名|个)?(.{1,20}?助手)/)?.[1]?.trim();
    if (!name || name === '助手') return undefined;
    const resource = request.includes('术语表') ? state.resources.find(item => item.label === '我的术语表') : undefined;
    operation = { kind: 'create-agent', name, description: request.trim().slice(0, 120),
      instructions: request.includes('简短') ? '使用已绑定资料，回答简洁；不扩大原有权限。' : request.trim(),
      resourceId: resource?.id };
  } else if (/绑定|关联/.test(request) && /术语表|共享词表/.test(request)) {
    const resource = state.resources.find(item => item.label === (request.includes('共享词表') ? '共享词表' : '我的术语表'));
    if (namedAgent && resource) operation = { kind: 'bind-resource', agentId: namedAgent.id, expectedVersion: version, resourceId: resource.id };
  } else if (/修改|调整|改成/.test(request) && namedAgent && !/提醒|任务/.test(request)) {
    operation = { kind: 'update-agent', agentId: namedAgent.id, expectedVersion: version,
      instructions: request.includes('简短') ? '使用已绑定资料，回答简洁；不扩大原有权限。' : request.trim() };
  } else if (/提醒|任务/.test(request) || (targetId && task)) {
    const time = request.match(/(\d{1,2})(?:点|:)(\d{1,2})?/);
    const hour = Number(time?.[1]);
    const minute = Number(time?.[2] ?? 0);
    if (time && (hour > 23 || minute > 59)) return undefined;
    const schedule = `每天 ${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
    if (task && /暂停/.test(request)) operation = { kind: 'pause-task', taskId: task.id, expectedVersion: task.version };
    else if (task && /恢复|继续/.test(request)) operation = { kind: 'resume-task', taskId: task.id, expectedVersion: task.version };
    else if (task && /取消|删除/.test(request)) operation = { kind: 'cancel-task', taskId: task.id, expectedVersion: task.version };
    else if (task && time && /修改|调整|改为|改成/.test(request)) operation = { kind: 'update-task', taskId: task.id, expectedVersion: task.version, schedule };
    else if (time && /每天|每日/.test(request) && !/修改|调整|改为|改成/.test(request))
      operation = { kind: 'create-task', title: request.match(/提醒我(.+)/)?.[1]?.trim().concat('提醒') || '查看进度提醒', schedule };
  }
  const before = operation?.kind === 'update-preferences' ? state.personalPreferences
    : operation && 'agentId' in operation ? ownAgents.find(agent => agent.id === operation.agentId)?.instructions
      : operation && 'taskId' in operation ? `${task?.schedule} · ${task?.status === 'active' ? '已启用' : task?.status === 'paused' ? '已暂停' : '已取消'}` : undefined;
  return operation ? { actorId: state.actor.id, scopeGeneration: state.actor.generation, status: 'pending', operation, before } : undefined;
}

export function managementUnavailableReason(request: string): string | undefined {
  if (/提醒|任务/.test(request) && /(\d{1,2})(?:点|:)/.test(request)) {
    const time = request.match(/(\d{1,2})(?:点|:)(\d{1,2})?/);
    if (Number(time?.[1]) > 23 || Number(time?.[2] ?? 0) > 59)
      return '这个时间无效，请使用 00:00 到 23:59 之间的时间。请求已保留。';
  }
  if (/发送.*群|发到.*群|发布动态|管理联系人|导入MCP|配置.*密钥/.test(request))
    return '当前原型尚未接入这项业务操作。请求已保留，不会假称完成。';
  if (/绑定|修改|调整|暂停|恢复|取消/.test(request) && /助手|提醒|任务/.test(request))
    return '还没有找到当前账号下对应的对象。请先创建，或补充对象名称。';
  if (!/调研|交互方案|摘要/.test(request))
    return '这项请求尚未接入当前原型的业务操作。请求已保留；可体验创建助手、绑定资料和安排提醒。';
  return undefined;
}

function nextRun(schedule: string): string {
  const date = new Date();
  const [hour, minute] = schedule.split(' ').slice(-1)[0].split(':').map(Number);
  date.setHours(hour, minute, 0, 0);
  if (date.getTime() <= Date.now()) date.setDate(date.getDate() + 1);
  return date.toISOString();
}

type ApplicationResult = {
  model: MobileAgentModel;
  status: 'applied' | 'conflict' | 'denied';
  receipt?: MobileAgentReceipt;
  reason?: string;
};
export function applyManagementChange(state: MobileAgentModel, change: MobileAgentChange): ApplicationResult {
  const denied = (reason: string): ApplicationResult => ({ model: state, status: 'denied', reason });
  const conflict = (): ApplicationResult => ({ model: state, status: 'conflict',
    reason: '这个对象已在其他端更新。你的请求已保留，请查看最新改动后再确认。' });
  if (change.actorId !== state.actor.id || change.scopeGeneration !== state.actor.generation)
    return denied('当前账号或授权范围已变化，请回到当前账号重新提出请求。');
  if (change.status !== 'pending') return denied('这份改动已经处理，不能重复应用。');
  if (state.offline || state.confirming) return denied('先恢复连接并确认原请求结果，再应用改动。');
  const op = change.operation;
  if ((op.kind === 'create-task' || op.kind === 'update-task')
    && !/^每天 (?:[01]\d|2[0-3]):[0-5]\d$/.test(op.schedule))
    return denied('提醒时间无效，请重新指定时间。');
  const canUseResource = (id: string) => state.resources.some(resource => resource.id === id
    && (resource.ownerId === state.actor.id || resource.grantedActorIds.includes(state.actor.id)));

  if (op.kind === 'create-agent') {
    if (!op.name.trim()) return denied('需要一个明确的助手名称。');
    if (state.agents.some(agent => agent.ownerId === state.actor.id && agent.name === op.name)) return conflict();
    if (op.resourceId && !canUseResource(op.resourceId)) return denied('这份资料不在当前账号可使用的范围内。');
    const id = prototypeAgentId('agent');
    return { status: 'applied', model: { ...state, agents: [...state.agents, {
      id, name: op.name, description: op.description, initial: op.name[0], enabled: true,
      systemOwned: false, soul: '清楚、诚实地处理用户请求。', instructions: op.instructions,
      ownerId: state.actor.id, version: 1, bindings: op.resourceId ? [op.resourceId] : [],
    }] }, receipt: { kind: 'agent', id, label: `查看${op.name}` } };
  }
  if (op.kind === 'update-preferences') {
    if (op.expectedVersion !== state.preferenceVersion) return conflict();
    const builtin = state.agents.find(agent => agent.ownerId === state.actor.id && agent.systemOwned);
    return { status: 'applied', model: { ...state, personalPreferences: op.value, preferenceVersion: state.preferenceVersion + 1 },
      receipt: builtin ? { kind: 'agent', id: builtin.id, label: '查看我的小派偏好' } : undefined };
  }
  if (op.kind === 'update-agent' || op.kind === 'delete-agent' || op.kind === 'bind-resource') {
    const agent = state.agents.find(item => item.id === op.agentId);
    if (!agent || agent.ownerId !== state.actor.id) return denied('这个对象不在当前账号可管理的范围内。');
    if (agent.version !== op.expectedVersion) return conflict();
    if (op.kind !== 'bind-resource' && agent.systemOwned)
      return denied('小派的核心身份和规则由系统维护。你可以调整自己的表达偏好。');
    if (op.kind === 'delete-agent') {
      if (state.topics.some(topic => topic.agentId === agent.id && topic.turns.some(turn =>
        ['running', 'waiting-device', 'clarification', 'approval', 'stopping'].includes(turn.phase))))
        return denied('该助手还有活动工作，请先处理或停止。');
      return { status: 'applied', model: { ...state,
        retainedArtifacts: [...state.retainedArtifacts, ...state.topics.filter(topic => topic.agentId === agent.id)
          .flatMap(topic => topic.turns.flatMap(turn => turn.artifacts.map(artifact => ({ ownerId: state.actor.id, topicTitle: topic.title, artifact }))))],
        agents: state.agents.filter(item => item.id !== agent.id), topics: state.topics.filter(topic => topic.agentId !== agent.id) } };
    }
    if (op.kind === 'bind-resource' && !canUseResource(op.resourceId)) return denied('这份资料不在当前账号可使用的范围内。');
    return { status: 'applied', model: { ...state, agents: state.agents.map(item => item.id === agent.id
      ? { ...item, version: item.version + 1, ...(op.kind === 'update-agent' ? { instructions: op.instructions }
        : { bindings: [...new Set([...item.bindings, op.resourceId])] }) } : item) },
      receipt: { kind: 'agent', id: agent.id, label: `查看${agent.name}` } };
  }
  if (op.kind === 'create-task') {
    const id = prototypeAgentId('task');
    return { status: 'applied', model: { ...state, tasks: [...state.tasks, {
      id, title: op.title, ownerId: state.actor.id, schedule: op.schedule,
      nextRunAt: nextRun(op.schedule), status: 'active', version: 1,
    }] }, receipt: { kind: 'task', id, label: '查看提醒安排' } };
  }
  const task = state.tasks.find(item => item.id === op.taskId);
  if (!task || task.ownerId !== state.actor.id) return denied('这个任务不在当前账号可管理的范围内。');
  if (task.version !== op.expectedVersion) return conflict();
  if (task.status === 'cancelled') return denied('这个提醒已取消。需要继续时，请新建提醒。');
  const schedule = op.kind === 'update-task' ? op.schedule : task.schedule;
  const status = op.kind === 'update-task' ? task.status
    : op.kind === 'pause-task' ? 'paused' : op.kind === 'cancel-task' ? 'cancelled' : 'active';
  return { status: 'applied', model: { ...state, tasks: state.tasks.map(item => item.id === task.id
    ? { ...item, version: item.version + 1, schedule, status, nextRunAt: status === 'active' ? nextRun(schedule) : '' } : item) },
    receipt: { kind: 'task', id: task.id, label: '查看提醒安排' } };
}
