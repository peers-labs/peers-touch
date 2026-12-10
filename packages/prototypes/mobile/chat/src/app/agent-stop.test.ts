import { describe, expect, it } from 'vitest';
import type { MobileAgentAction, MobileAgentModel } from '@peers-touch/ui-composite';
import { createMobileAgentModel } from './agent-model';
import { mobileAgentReducer as reduce } from './agent-state';
import { admitQueued, mobileAgentWorkActive } from './agent-queue';

const topic = (model: MobileAgentModel, id = model.topicId) => model.topics.find(item => item.id === id)!;
const actor = (model: MobileAgentModel) => ({ actorId: model.actor.id, generation: model.actor.generation });
const send = (model: MobileAgentModel, text: string) => reduce(reduce(model, { type: 'draft', value: text }), { type: 'send' });
const stop = (model: MobileAgentModel, scope: 'current' | 'all') => ({
  type: 'stop' as const, scope, topicId: model.topicId, turnId: topic(model).turns.find(mobileAgentWorkActive)!.id, ...actor(model),
});
const ack = (model: MobileAgentModel, id = model.topicId) => {
  const pending = topic(model, id).stopRequest!;
  return { type: 'confirm-stop' as const, topicId: id, turnId: pending.turnId, commandId: pending.commandId, ...actor(model) };
};
function fixture() {
  const model = createMobileAgentModel('agent-approval');
  model.agents.find(item => item.id === model.agentId)!.systemOwned = false;
  return model;
}

describe('Mobile stop scope and acknowledgement ownership', () => {
  it('stops only the captured turn and starts FIFO once after its matching acknowledgement', () => {
    let model = send(send(fixture(), '第一条'), '第二条');
    const before = topic(model);
    model = reduce(model, { type: 'draft', value: '未发送草稿' });
    model = reduce(model, { type: 'attach', attachment: { id: 'draft-file', name: '草稿.md', size: 4, status: 'ready' } });
    model = reduce(model, { type: 'model', value: model.choices[1].id });
    model = reduce(model, stop(model, 'current'));
    expect(topic(model).turns).toHaveLength(1);
    expect(topic(model).turns[0].phase).toBe('stopping');
    expect(reduce(model, { type: 'start-queued' })).toBe(model);
    const confirmation = ack(model);
    model = reduce(model, confirmation);
    expect(topic(model).turns[0]).toMatchObject({ phase: 'stopped', output: before.turns[0].output });
    expect(topic(model).turns[1]).toMatchObject({ request: '第一条', phase: 'running' });
    expect(topic(model).queued.map(item => item.text)).toEqual(['第二条']);
    expect(topic(model)).toMatchObject({ draft: '未发送草稿', modelId: model.choices[1].id,
      attachments: [{ id: 'draft-file' }], queuePaused: false });
    expect(topic(model).stopRequest).toBeUndefined();
    expect(reduce(model, confirmation)).toBe(model);
    expect(reduce(model, { type: 'start-queued' })).toBe(model);
  });
  it('stops all in this topic and retains every request until explicit resume', () => {
    let model = send(send(fixture(), '第一条'), '第二条');
    const queued = topic(model).queued;
    model = reduce(model, stop(model, 'all'));
    model = reduce(model, ack(model));
    expect(topic(model).queuePaused).toBe(true);
    expect(topic(model).queued).toBe(queued);
    expect(topic(model).turns.filter(mobileAgentWorkActive)).toHaveLength(0);
    expect(reduce(model, { type: 'start-queued' })).toBe(model);
    model = reduce(reduce(model, { type: 'toggle-queue' }), { type: 'start-queued' });
    expect(topic(model).turns[1].request).toBe('第一条');
  });
  it('allows new requests to queue but blocks queue mutation and run-now during either pending stop', () => {
    for (const scope of ['current', 'all'] as const) {
      let model = send(fixture(), '第一条');
      const id = topic(model).queued[0].id;
      model = reduce(model, stop(model, scope));
      const mutations: MobileAgentAction[] = [
        { type: 'toggle-queue' }, { type: 'edit-queued', id }, { type: 'remove-queued', id },
        { type: 'reorder-queued', ids: [id] }, { type: 'run-queued-now', id },
      ];
      for (const action of mutations) expect(reduce(model, action)).toBe(model);
      expect(admitQueued(model, topic(model), id, true)).toBe(topic(model));
      model = send(model, '确认期间追加');
      expect(topic(model).queued.map(item => item.text)).toEqual(['第一条', '确认期间追加']);
      expect(topic(model).turns).toHaveLength(1);
      expect(topic(model).stopRequest?.scope).toBe(scope);
    }
  });
  it('rejects stale turn selections and foreign actor or generation before issuing a stop', () => {
    const model = send(fixture(), '第一条');
    const action = stop(model, 'current');
    for (const bad of [
      { ...action, turnId: 'old-turn' }, { ...action, actorId: 'foreign' },
      { ...action, generation: action.generation + 1 }, { ...action, topicId: 'unknown' },
    ]) expect(reduce(model, bad)).toBe(model);
    const running = reduce(model, { type: 'run-queued-now', id: topic(model).queued[0].id });
    expect(reduce(running, action)).toBe(running);
  });
  it('rejects unmatched, duplicate and old acknowledgements without stopping the next turn', () => {
    let model = send(send(fixture(), '第一条'), '第二条');
    model = reduce(model, stop(model, 'current'));
    const first = ack(model);
    for (const bad of [
      { ...first, commandId: 'different-command' }, { ...first, turnId: 'different-turn' },
      { ...first, actorId: 'foreign' }, { ...first, generation: first.generation + 1 },
      { ...first, topicId: 'mobile-writing' },
    ]) expect(reduce(model, bad)).toBe(model);
    model = reduce(model, first);
    model = reduce(model, stop(model, 'all'));
    expect(reduce(model, first)).toBe(model);
    expect(topic(model).turns[1].phase).toBe('stopping');
    expect(topic(model).queued[0].text).toBe('第二条');
  });
  it('settles the original topic after navigation and leaves the visible topic unchanged', () => {
    let model = send(fixture(), '第一条');
    const id = model.topicId;
    model = reduce(model, stop(model, 'current'));
    const confirmation = ack(model);
    model = reduce(model, { type: 'open-topic', id: 'mobile-writing' });
    const visible = topic(model);
    model = reduce(model, confirmation);
    expect(topic(model)).toBe(visible);
    expect(topic(model, id).turns[1].request).toBe('第一条');
  });
  it('settles without inventing a next turn for an empty queue', () => {
    for (const scope of ['current', 'all'] as const) {
      let model = fixture();
      model = reduce(model, stop(model, scope));
      model = reduce(model, ack(model));
      expect(topic(model).turns).toHaveLength(1);
      expect(topic(model).turns[0].phase).toBe('stopped');
      expect(topic(model).queued).toEqual([]);
      expect(topic(model).stopRequest).toBeUndefined();
    }
  });
  it('retains a blocked next request and exposes a recovery notice after current stop', () => {
    for (const block of ['model', 'material', 'offline'] as const) {
      let model = send(fixture(), '第一条');
      model = reduce(model, stop(model, 'current'));
      if (block === 'model') topic(model).queued[0].modelId = 'missing';
      if (block === 'material') topic(model).queued[0].attachments = [
        { id: 'private', name: '材料', status: 'ready', size: 1, resourceId: 'resource-private-other' },
      ];
      if (block === 'offline') model = { ...model, offline: true };
      const original = topic(model).queued;
      model = reduce(model, ack(model));
      expect(topic(model).queued).toBe(original);
      expect(topic(model).turns.filter(mobileAgentWorkActive)).toHaveLength(0);
      expect(model.notice).toContain('暂不可执行');
    }
  });
  it('rejects stop while a queue edit is active without changing either draft', () => {
    let model = send(fixture(), '第一条');
    model = reduce(model, { type: 'edit-queued', id: topic(model).queued[0].id });
    expect(reduce(model, stop(model, 'current'))).toBe(model);
  });
  it('settles either scope after a newer readback changes the original phase, retaining the new output', () => {
    for (const scope of ['current', 'all'] as const) {
      for (const phase of ['running', 'complete', 'failed'] as const) {
        let model = send(createMobileAgentModel('agent-desktop-approval'), '排队请求');
        model = reduce(model, { type: 'draft', value: '未提交草稿' });
        model = reduce(model, stop(model, scope));
        const confirmation = ack(model);
        const source = topic(model);
        model = reduce(model, { type: 'task-readback', topicId: model.topicId, ...actor(model),
          continuation: { ...source.continuation!, revision: source.continuation!.revision + 1 },
          turns: source.turns.map(turn => ({ ...turn, phase, output: '更新后的原执行内容' })) });
        expect(topic(model).turns[0].output).toBe('更新后的原执行内容');
        expect(reduce(model, { type: 'advance', topicId: model.topicId, turnId: confirmation.turnId, ...actor(model) })).toBe(model);
        expect(reduce(model, { type: 'start-queued' })).toBe(model);
        model = reduce(model, confirmation);
        expect(topic(model).stopRequest).toBeUndefined();
        expect(topic(model).turns[0]).toMatchObject({
          output: '更新后的原执行内容', phase: phase === 'running' ? 'stopped' : phase,
        });
        expect(topic(model).draft).toBe('未提交草稿');
        expect(topic(model).queuePaused).toBe(scope === 'all');
        if (scope === 'current') expect(topic(model).turns[1].request).toBe('排队请求');
        else {
          expect(topic(model).queued[0].text).toBe('排队请求');
          model = reduce(reduce(model, { type: 'toggle-queue' }), { type: 'start-queued' });
          expect(topic(model).turns[1].request).toBe('排队请求');
        }
        expect(reduce(model, confirmation)).toBe(model);
      }
    }
  });
  it('settles an authorized pending confirmation after readback becomes read-only without admitting new work', () => {
    let model = send(createMobileAgentModel('agent-desktop-approval'), '排队请求');
    model = reduce(model, stop(model, 'current'));
    const confirmation = ack(model);
    const source = topic(model);
    model = reduce(model, { type: 'task-readback', topicId: model.topicId, ...actor(model),
      continuation: { ...source.continuation!, access: 'read', revision: source.continuation!.revision + 1 },
      turns: source.turns.map(turn => ({ ...turn, phase: 'complete' })) });
    model = reduce(model, confirmation);
    expect(topic(model).stopRequest).toBeUndefined();
    expect(topic(model).queued[0].text).toBe('排队请求');
    expect(topic(model).turns).toHaveLength(1);
    expect(reduce(model, { type: 'send' })).toBe(model);
  });
});
