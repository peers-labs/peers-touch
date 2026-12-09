import { describe, expect, it, vi } from 'vitest';
import type { MobileAgentModel, MobileAgentTurn } from '@peers-touch/ui-composite';
import { createMobileAgentModel } from './agent-model';
import { applyManagementChange, managementUnavailableReason, planManagementRequest } from './agent-management';
import { mobileAgentReducer as reduce } from './agent-state';
import { prototypeAgentId } from './agent-identity';

type MobileAgentChange = NonNullable<MobileAgentTurn['change']>;
const currentTopic = (model: MobileAgentModel) => model.topics.find(topic => topic.id === model.topicId)!;
const lastTurn = (model: MobileAgentModel) => {
  const turns = currentTopic(model).turns;
  return turns[turns.length - 1];
};
function prepare(model: MobileAgentModel, request: string) {
  let state = reduce(reduce(model, { type: 'draft', value: request }), { type: 'send' });
  const turnId = lastTurn(state).id;
  for (let n = 0; n < 3; n++) state = reduce(state, { type: 'advance', topicId: state.topicId, turnId,
    actorId: state.actor.id, generation: state.actor.generation });
  return { state, turnId };
}
const plan = (model: MobileAgentModel, request: string) => planManagementRequest(model, request)!;
const apply = (model: MobileAgentModel, request: string) => applyManagementChange(model, plan(model, request)).model;

describe('Peer management prototype contract', () => {
  it('starts with the built-in Peer even without custom Agents', () => {
    const model = createMobileAgentModel('agent-empty');
    expect(model.page).toBe('home');
    expect(model.agents).toHaveLength(1);
    expect(model.agents[0].name).toBe('小派');
    expect(currentTopic(model).turns).toHaveLength(0);
  });
  it('requires a same-turn decision and applies only once', () => {
    const model = createMobileAgentModel('agent');
    const { state, turnId } = prepare(model, '创建一个翻译助手，使用我的术语表');
    expect(state.agents).toHaveLength(model.agents.length);
    expect(lastTurn(state).phase).toBe('approval');
    const applied = reduce(state, { type: 'apply-change', turnId });
    const created = applied.agents.find(agent => agent.name === '翻译助手')!;
    expect(created.bindings).toEqual(['resource-terms']);
    expect(lastTurn(applied).receipt?.id).toBe(created.id);
    expect(reduce(applied, { type: 'apply-change', turnId })).toBe(applied);
    expect(reduce(state, { type: 'approval', turnId, allow: true })).toBe(state);
  });
  it('rejects without changing the owner projection and replans a later retry', () => {
    const { state, turnId } = prepare(createMobileAgentModel('agent'), '创建一个翻译助手');
    const rejected = reduce(state, { type: 'reject-change', turnId });
    expect(rejected.agents).toBe(state.agents);
    expect(lastTurn(rejected).change?.status).toBe('rejected');
    const retried = reduce(rejected, { type: 'retry-turn', id: turnId });
    expect(lastTurn(retried).change?.status).toBe('pending');
  });
  it('preserves pending work, draft and attachments when leaving an overlay', () => {
    const { state, turnId } = prepare(createMobileAgentModel('agent'), '每天9点提醒我查看进度');
    const drafted = reduce(state, { type: 'draft', value: '稍后补充材料' });
    const open = reduce(drafted, { type: 'overlay', value: { kind: 'approval', turnId } });
    const closed = reduce(open, { type: 'back' });
    expect(currentTopic(closed)).toBe(currentTopic(drafted));
    expect(closed.tasks).toHaveLength(0);
    const redirected = reduce(closed, { type: 'ask-management', request: '创建一个助手' });
    expect(currentTopic(redirected).draft).toBe('创建一个助手');
    expect(redirected.topics.find(topic => topic.id === closed.topicId)?.draft).toBe('稍后补充材料');
  });
  it('uses versions instead of overwriting newer custom Agent changes', () => {
    const model = apply(createMobileAgentModel('agent'), '创建一个翻译助手');
    const { state, turnId } = prepare(model, '把翻译助手改成简短回答');
    const newer = { ...state, agents: state.agents.map(agent => agent.name === '翻译助手'
      ? { ...agent, version: agent.version + 1, instructions: '其他端的改动' } : agent) };
    const conflict = reduce(newer, { type: 'apply-change', turnId });
    expect(conflict.agents).toBe(newer.agents);
    expect(lastTurn(conflict).change?.status).toBe('conflict');
    expect(reduce(conflict, { type: 'retry-turn', id: turnId })).toBe(conflict);
    const refreshed = reduce(conflict, { type: 'refresh-change', turnId });
    expect(refreshed.agents).toBe(newer.agents);
    expect(lastTurn(refreshed).change?.before).toBe('其他端的改动');
    const result = reduce(refreshed, { type: 'apply-change', turnId });
    expect(result.agents.find(agent => agent.name === '翻译助手')?.version).toBe(3);
  });
  it('returns from a result profile to the originating newer Peer topic and retains its draft/materials', () => {
    const initial = reduce(createMobileAgentModel('agent'), { type: 'new-topic' });
    const originId = initial.topicId;
    const { state, turnId } = prepare(initial, '创建一个翻译助手');
    const applied = reduce(state, { type: 'apply-change', turnId });
    const agentId = lastTurn(applied).receipt!.id;
    const profile = reduce(applied, { type: 'open-profile', id: agentId });
    const returned = reduce(profile, { type: 'ask-management', request: '把翻译助手改成简短回答' });
    expect(returned.topicId).toBe(originId);
    expect(currentTopic(returned).turns[0].id).toBe(turnId);
    const material = { id: 'origin-file', name: '本话题材料.md', status: 'ready' as const, size: 10 };
    const draft = reduce(reduce(returned, { type: 'draft', value: '保留本话题的草稿' }), { type: 'attach', attachment: material });
    const reopen = reduce(reduce(draft, { type: 'open-profile', id: agentId }), { type: 'ask-management', request: '新的调整' });
    expect(reopen.topicId).not.toBe(originId);
    expect(currentTopic(reopen).draft).toBe('新的调整');
    expect(reopen.topics.find(topic => topic.id === originId)?.draft).toBe('保留本话题的草稿');
    expect(reopen.topics.find(topic => topic.id === originId)?.attachments).toEqual([material]);
  });
  it('rejects private foreign targets, stale scope and resource revocation', () => {
    const model = createMobileAgentModel('agent');
    const foreign = applyManagementChange(model, plan(model, '修改其他用户的私有助手'));
    expect(foreign.status).toBe('denied');
    expect(foreign.model).toBe(model);
    const pending = plan(model, '创建一个翻译助手，使用我的术语表');
    expect(applyManagementChange({ ...model, actor: { ...model.actor, generation: 2 } }, pending).status).toBe('denied');
    expect(applyManagementChange({ ...model, actor: { ...model.actor, id: 'other' } }, pending).status).toBe('denied');
    expect(applyManagementChange({ ...model, resources: [] }, pending).status).toBe('denied');
  });
  it('allows an explicitly shared resource while retaining current actor ownership', () => {
    const model = apply(createMobileAgentModel('agent'), '创建一个翻译助手');
    const shared = apply(model, '把共享词表绑定给翻译助手');
    const agent = shared.agents.find(item => item.name === '翻译助手')!;
    expect(agent.bindings).toEqual(['resource-shared']);
    expect(agent.ownerId).toBe(shared.actor.id);
  });
  it('keeps built-in core protected and personal preferences separate', () => {
    const model = createMobileAgentModel('agent');
    expect(applyManagementChange(model, plan(model, '删除小派')).status).toBe('denied');
    const result = apply(model, '让小派简短回答');
    expect(result.agents).toBe(model.agents);
    expect(result.preferenceVersion).toBe(2);
  });
  it('blocks deletion while custom Agent work is active', () => {
    const model = createMobileAgentModel('agent');
    const agent = model.agents.find(item => item.id === 'agent-reviewer')!;
    const pending: MobileAgentChange = { actorId: model.actor.id, scopeGeneration: 1, status: 'pending',
      operation: { kind: 'delete-agent', agentId: agent.id, expectedVersion: agent.version } };
    expect(applyManagementChange(model, pending).status).toBe('denied');
  });
  it('updates the same reminder through pause, resume, reschedule and cancel', () => {
    let model = apply(createMobileAgentModel('agent'), '每天9点提醒我查看进度');
    const id = model.tasks[0].id;
    expect(model.tasks[0].nextRunAt).toBeTruthy();
    model = apply(model, '暂停查看进度提醒');
    expect(model.tasks[0].status).toBe('paused');
    expect(model.tasks[0].nextRunAt).toBe('');
    model = apply(model, '恢复查看进度提醒');
    model = apply(model, '把查看进度提醒改成每天10:30');
    expect(model.tasks[0].schedule).toBe('每天 10:30');
    expect(model.tasks[0].id).toBe(id);
    model = apply(model, '取消查看进度提醒');
    expect(model.tasks[0].status).toBe('cancelled');
    expect(model.tasks).toHaveLength(1);
    expect(applyManagementChange(model, plan(model, '恢复查看进度提醒')).status).toBe('denied');
  });
  it('reschedules a paused reminder without implicitly resuming it', () => {
    let model = apply(createMobileAgentModel('agent'), '每天9点提醒我查看进度');
    const id = model.tasks[0].id;
    model = apply(model, '暂停查看进度提醒');
    model = apply(model, '把查看进度提醒改成每天10:30');
    expect(model.tasks).toHaveLength(1);
    expect(model.tasks[0]).toMatchObject({ id, schedule: '每天 10:30', status: 'paused', version: 3, nextRunAt: '' });
    model = apply(model, '恢复查看进度提醒');
    expect(model.tasks[0]).toMatchObject({ id, schedule: '每天 10:30', status: 'active', version: 4 });
    expect(model.tasks[0].nextRunAt).toBeTruthy();
  });
  it.each(['每天99点提醒我', '每天9:99提醒我'])('rejects invalid time: %s', request => {
    const model = createMobileAgentModel('agent');
    expect(planManagementRequest(model, request)).toBeUndefined();
    expect(managementUnavailableReason(request)).toContain('时间无效');
  });
  it('retains unsupported business requests without a fake success', () => {
    const { state } = prepare(createMobileAgentModel('agent'), '发送到群里');
    const turn = lastTurn(state);
    expect(turn.phase).toBe('failed');
    expect(turn.artifacts).toHaveLength(0);
    expect(turn.request).toBe('发送到群里');
  });
  it('does not apply mutations while offline or result is unknown', () => {
    const { state, turnId } = prepare(createMobileAgentModel('agent'), '创建一个翻译助手');
    for (const held of [{ ...state, offline: true }, { ...state, confirming: true }])
      expect(reduce(held, { type: 'apply-change', turnId })).toBe(held);
  });
  it('blocks foreign-topic callbacks and drafts after account switches', () => {
    const model = createMobileAgentModel('agent');
    const other = { ...model, actor: { id: 'actor-other', label: '其他账号', generation: 2 } };
    expect(reduce(other, { type: 'draft', value: '不可写入旧话题' })).toBe(other);
    expect(reduce(other, { type: 'open-topic', id: model.topicId })).toBe(other);
    expect(reduce(other, { type: 'advance', topicId: model.topicId, turnId: 'unknown',
      actorId: model.actor.id, generation: model.actor.generation })).toBe(other);
  });
  it('returns from history, files and a receipt profile to their exact source page', () => {
    let model = reduce(createMobileAgentModel('agent'), { type: 'open-agent', id: 'agent-assistant' });
    const topicId = model.topicId;
    model = reduce(model, { type: 'open-page', page: 'files' });
    model = reduce(model, { type: 'open-profile', id: 'agent-reviewer' });
    model = reduce(model, { type: 'back' });
    expect(model.page).toBe('files');
    model = reduce(model, { type: 'back' });
    expect(model).toMatchObject({ page: 'conversation', topicId });
    model = reduce(reduce(model, { type: 'open-page', page: 'topics' }), { type: 'back' });
    expect(model).toMatchObject({ page: 'conversation', topicId });
  });
  it('creates an isolated cross-Agent management topic and restores the originating draft', () => {
    let model = reduce(createMobileAgentModel('agent'), { type: 'open-agent', id: 'agent-reviewer' });
    model = reduce(model, { type: 'draft', value: '保留审阅工作的草稿' });
    const originId = model.topicId;
    const profile = reduce(model, { type: 'open-profile' });
    const management = reduce(profile, { type: 'ask-management', request: '把review-bot改成简短回答' });
    expect(management.agentId).toBe('agent-assistant');
    expect(management.topicId).not.toBe(originId);
    expect(management.topics.find(topic => topic.id === originId)?.draft).toBe('保留审阅工作的草稿');
    const returned = reduce(management, { type: 'return-to-origin' });
    expect(returned).toMatchObject({ page: 'profile', topicId: originId, agentId: 'agent-reviewer' });
    expect(currentTopic(returned).draft).toBe('保留审阅工作的草稿');
    expect(reduce(returned, { type: 'back' }).page).toBe('conversation');
  });
  it('consumes the explicit target and resolves the next named Agent independently', () => {
    let model = apply(apply(createMobileAgentModel('agent'), '创建一个校对助手'), '创建一个翻译助手');
    const first = model.agents.find(agent => agent.name === '校对助手')!.id;
    const second = model.agents.find(agent => agent.name === '翻译助手')!.id;
    model = reduce(model, { type: 'ask-management', request: '把它改成简短回答', target: first, isolated: true });
    const initial = prepare(model, currentTopic(model).draft);
    model = reduce(initial.state, { type: 'apply-change', turnId: initial.turnId });
    expect(currentTopic(model).managementTarget).toBeUndefined();
    expect(lastTurn(model).managementTarget).toBe(first);
    const next = prepare(model, '把翻译助手改成简短回答');
    expect(lastTurn(next.state).change?.operation).toMatchObject({ kind: 'update-agent', agentId: second });
    const retried = reduce(reduce(next.state, { type: 'reject-change', turnId: next.turnId }), { type: 'retry-turn', id: next.turnId });
    expect(lastTurn(retried).change?.operation).toMatchObject({ agentId: second });
  });
  it('captures queued targets without leaking them to subsequent queue entries or conflict refresh', () => {
    let model = apply(apply(createMobileAgentModel('agent'), '创建一个校对助手'), '创建一个翻译助手');
    const first = model.agents.find(agent => agent.name === '校对助手')!.id;
    const second = model.agents.find(agent => agent.name === '翻译助手')!.id;
    model = reduce(model, { type: 'ask-management', request: '把它改成简短回答', target: first, isolated: true });
    const pending = prepare(model, currentTopic(model).draft);
    model = reduce(reduce(pending.state, { type: 'draft', value: '把翻译助手改成简短回答' }), { type: 'send' });
    expect(currentTopic(model).queued[0].managementTarget).toBeUndefined();
    model = reduce(model, { type: 'reject-change', turnId: pending.turnId });
    model = reduce(model, { type: 'start-queued' });
    expect(lastTurn(model).change?.operation).toMatchObject({ agentId: second });
    for (let n = 0; n < 3; n++) model = reduce(model, { type: 'advance', topicId: model.topicId,
      turnId: lastTurn(model).id, actorId: model.actor.id, generation: model.actor.generation });
    model = { ...model, agents: model.agents.map(agent => agent.id === second ? { ...agent, version: 2, name: '翻译新名称' } : agent) };
    model = reduce(model, { type: 'apply-change', turnId: lastTurn(model).id });
    model = reduce(model, { type: 'refresh-change', turnId: lastTurn(model).id });
    expect(lastTurn(model).change?.operation).toMatchObject({ agentId: second, expectedVersion: 2 });
  });
  it('clarifies unknown or ambiguous reminders even when only one reminder exists', () => {
    const model = apply(createMobileAgentModel('agent'), '每天9点提醒我查看进度');
    expect(planManagementRequest(model, '暂停并不存在的会议提醒')).toBeUndefined();
    expect(planManagementRequest(model, '暂停这个提醒')).toBeUndefined();
    expect(planManagementRequest(model, '暂停', model.tasks[0].id)?.operation).toMatchObject({ taskId: model.tasks[0].id });
    const ambiguous = { ...model, tasks: [...model.tasks, { ...model.tasks[0], id: 'another' }] };
    expect(planManagementRequest(ambiguous, '暂停查看进度提醒')).toBeUndefined();
  });
  it('reopens recent work and respects an explicitly selected older topic', () => {
    let model = reduce(createMobileAgentModel('agent'), { type: 'new-topic' });
    const newer = model.topicId;
    model = reduce(reduce(model, { type: 'back' }), { type: 'open-agent', id: 'agent-assistant' });
    expect(model.topicId).toBe(newer);
    model = reduce(model, { type: 'open-topic', id: 'mobile-writing' });
    expect(reduce(reduce(model, { type: 'back' }), { type: 'open-agent', id: 'agent-assistant' }).topicId).toBe('mobile-writing');
  });
  it('settles stop and file callbacks in the owning topic after changing topics', () => {
    let model = reduce(createMobileAgentModel('agent-approval'), { type: 'attach',
      attachment: { id: 'pending', name: '参考.md', size: 10, status: 'uploading' } });
    const origin = model.topicId;
    const actor = { actorId: model.actor.id, generation: model.actor.generation };
    model = reduce(model, { type: 'stop', topicId: origin, turnId: currentTopic(model).turns[0].id, scope: 'all', ...actor });
    const stop = currentTopic(model).stopRequest!;
    model = reduce(model, { type: 'open-topic', id: 'mobile-writing' });
    model = reduce(model, { type: 'confirm-stop', topicId: origin, ...stop, ...actor });
    model = reduce(model, { type: 'attachment-ready', topicId: origin, id: 'pending', contentSnapshot: '提交字节', ...actor });
    const source = model.topics.find(topic => topic.id === origin)!;
    expect(source.turns[0].phase).toBe('stopped');
    expect(source.attachments[0]).toMatchObject({ status: 'ready', contentSnapshot: '提交字节' });
    expect(currentTopic(model).id).toBe('mobile-writing');
    expect(currentTopic(model).attachments).toHaveLength(0);
    const stale = { ...actor, generation: actor.generation + 1 };
    expect(reduce(model, { type: 'confirm-stop', topicId: origin, ...stop, ...stale })).toBe(model);
    expect(reduce(model, { type: 'attachment-ready', topicId: origin, id: 'pending', ...stale })).toBe(model);
    const switched = { ...model, actor: { ...model.actor, id: 'foreign', generation: 2 } };
    expect(reduce(switched, { type: 'save-queued' })).toBe(switched);
    expect(reduce(switched, { type: 'toggle-queue' })).toBe(switched);
  });
  it('preserves submitted file bytes and returns deleted profile origins to the directory', () => {
    const initial = reduce(createMobileAgentModel('agent'), { type: 'attach', attachment: {
      id: 'picked-file', name: '参考材料.md', size: 12, status: 'ready', contentSnapshot: '本次选取的文件内容',
    } });
    const sent = prepare(initial, '整理材料摘要').state;
    const snapshot = lastTurn(sent).attachments![0].contentSnapshot;
    const changed = reduce(sent, { type: 'attach', attachment: {
      id: 'picked-file-new', name: '参考材料.md', size: 8, status: 'ready', contentSnapshot: '后来选取的内容',
    } });
    expect(lastTurn(changed).attachments![0].contentSnapshot).toBe(snapshot);
    let model = apply(changed, '创建一个校对助手');
    const target = model.agents.find(agent => agent.name === '校对助手')!.id;
    model = reduce(model, { type: 'open-profile', id: target });
    model = reduce(model, { type: 'ask-management', target, request: '删除这个助手', isolated: true });
    const pending = prepare(model, currentTopic(model).draft);
    model = reduce(pending.state, { type: 'apply-change', turnId: pending.turnId });
    expect(reduce(model, { type: 'return-to-origin' })).toMatchObject({ page: 'home', navigation: [] });
  });
  it('creates distinct sample IDs on the LAN origin without crypto.randomUUID', () => {
    vi.stubGlobal('crypto', {});
    try {
      const ids = [prototypeAgentId('topic'), prototypeAgentId('topic')];
      expect(new Set(ids).size).toBe(2);
      expect(ids[0]).toMatch(/^topic-/);
    } finally { vi.unstubAllGlobals(); }
  });
  it('does not turn an unplannable deleted-target retry into generic research success', () => {
    const model = apply(createMobileAgentModel('agent'), '创建一个校对助手');
    const pending = prepare(model, '把校对助手改成简短回答');
    const rejected = reduce(pending.state, { type: 'reject-change', turnId: pending.turnId });
    const deleted = apply(rejected, '删除校对助手');
    let retried = reduce(deleted, { type: 'retry-turn', id: pending.turnId });
    for (let n = 0; n < 3; n++) retried = reduce(retried, { type: 'advance',
      topicId: retried.topicId, turnId: pending.turnId, actorId: retried.actor.id, generation: retried.actor.generation });
    expect(lastTurn(retried)).toMatchObject({ phase: 'failed', request: '把校对助手改成简短回答',
      artifacts: [], change: { status: 'denied' } });
    expect(lastTurn(retried).output).toContain('对象已不可访问');
  });
});
