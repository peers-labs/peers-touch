import { describe, expect, it } from 'vitest';
import type { MobileAgentAction, MobileAgentModel } from '@peers-touch/ui-composite';
import { createMobileAgentModel } from './agent-model';
import { mobileAgentReducer as reduce } from './agent-state';
import { mobileAgentWorkActive } from './agent-queue';

const topic = (state: MobileAgentModel) => state.topics.find(item => item.id === state.topicId)!;
const lastTurn = (state: MobileAgentModel) => topic(state).turns[topic(state).turns.length - 1];
const send = (state: MobileAgentModel, text: string) => reduce(reduce(state, { type: 'draft', value: text }), { type: 'send' });
const advance = (state: MobileAgentModel, id = lastTurn(state).id) => reduce(state, {
  type: 'advance', topicId: state.topicId, turnId: id, actorId: state.actor.id, generation: state.actor.generation,
});
function fixture() {
  const state = createMobileAgentModel('agent-approval');
  state.agents.find(agent => agent.id === state.agentId)!.systemOwned = false;
  return state;
}

describe('mobile composer queue', () => {
  it('keeps new busy requests folded, immutable and captured with their materials and model', () => {
    let state = fixture();
    const material = { id: 'file', name: '词表.md', size: 4, status: 'ready' as const, contentSnapshot: '原词表' };
    state = reduce(state, { type: 'attach', attachment: material });
    state = send(state, '甲');
    material.contentSnapshot = '后来更新';
    expect(topic(state).queued[0].attachments[0].contentSnapshot).toBe('原词表');
    expect(topic(state).queued[0].modelId).toBe(state.defaultModel);
    expect(topic(state).queueExpanded).toBeFalsy();
    expect(topic(state).draft).toBe('');
    expect(topic(state).attachments).toEqual([]);
    expect(topic(state).turns.filter(mobileAgentWorkActive)).toHaveLength(1);
  });
  it('appends while idle but paused instead of bypassing existing requests', () => {
    let state = send(fixture(), '甲');
    topic(state).turns[0].phase = 'complete';
    topic(state).queuePaused = true;
    state = send(state, '乙');
    expect(topic(state).queued.map(item => item.text)).toEqual(['甲', '乙']);
    expect(topic(state).turns.filter(mobileAgentWorkActive)).toHaveLength(0);
    expect(reduce(state, { type: 'start-queued' })).toBe(state);
  });
  it('automatically admits FIFO exactly once, preserving the unrelated composer draft', () => {
    let state = send(send(fixture(), '甲'), '乙');
    topic(state).turns[0].phase = 'complete';
    state = reduce(state, { type: 'draft', value: '没有提交的草稿' });
    state = reduce(state, { type: 'start-queued' });
    expect(lastTurn(state).request).toBe('甲');
    expect(topic(state).draft).toBe('没有提交的草稿');
    expect(reduce(state, { type: 'start-queued' })).toBe(state);
    for (let n = 0; n < 3; n++) state = advance(state);
    state = reduce(state, { type: 'start-queued' });
    expect(lastTurn(state).request).toBe('乙');
    expect(topic(state).queued).toEqual([]);
  });
  it('edits in a separate snapshot, pauses admission and cancels back to the original draft', () => {
    let state = send(fixture(), '甲');
    const entry = topic(state).queued[0];
    state = reduce(state, { type: 'draft', value: '原草稿' });
    state = reduce(state, { type: 'edit-queued', id: entry.id });
    expect(topic(state).queuePaused).toBe(true);
    expect(topic(state).queueEdit!.draft).not.toBe(entry);
    state = reduce(state, { type: 'draft', value: '改动甲' });
    state = reduce(state, { type: 'model', value: state.choices[1].id });
    expect(topic(state).draft).toBe('原草稿');
    expect(topic(state).queued[0]).toBe(entry);
    expect(reduce(state, { type: 'start-queued' })).toBe(state);
    state = reduce(state, { type: 'cancel-queue-edit' });
    expect(topic(state).queuePaused).toBe(false);
    expect(topic(state).queueEdit).toBeUndefined();
    expect(topic(state).queued[0]).toBe(entry);
    expect(topic(state).draft).toBe('原草稿');
  });
  it('saves the edited text, model and files at the same ID and position without sending the ordinary draft', () => {
    let state = send(send(fixture(), '甲'), '乙');
    const entry = topic(state).queued[1];
    topic(state).queuePaused = true;
    state = reduce(state, { type: 'draft', value: '原草稿' });
    state = reduce(state, { type: 'edit-queued', id: entry.id });
    state = reduce(state, { type: 'draft', value: '编辑乙' });
    state = reduce(state, { type: 'model', value: state.choices[1].id });
    state = reduce(state, { type: 'attach', attachment: { id: 'edit-file', name: '材料.txt', size: 5, status: 'uploading' } });
    state = reduce(state, { type: 'send' });
    expect(topic(state).queueEdit).toBeDefined();
    state = reduce(state, { type: 'attachment-ready', topicId: state.topicId, id: 'edit-file',
      actorId: state.actor.id, generation: state.actor.generation, contentSnapshot: '材料快照' });
    state = reduce(state, { type: 'send' });
    expect(topic(state).queued[1]).toMatchObject({ id: entry.id, text: '编辑乙', modelId: state.choices[1].id,
      attachments: [{ contentSnapshot: '材料快照' }] });
    expect(topic(state).queuePaused).toBe(true);
    expect(topic(state).draft).toBe('原草稿');
    expect(topic(state).attachments).toEqual([]);
  });
  it('will not save or run an empty edit', () => {
    let state = send(fixture(), '甲');
    const id = topic(state).queued[0].id;
    state = reduce(state, { type: 'edit-queued', id });
    state = reduce(state, { type: 'draft', value: '   ' });
    const original = topic(state).queued;
    state = reduce(state, { type: 'send' });
    state = reduce(state, { type: 'run-queued-now', id });
    expect(topic(state).queueEdit).toBeDefined();
    expect(topic(state).queued).toBe(original);
    expect(topic(state).turns).toHaveLength(1);
  });
  it('runs the selected snapshot now, retains interrupted output, order and the unsubmitted draft', () => {
    let state = send(send(send(fixture(), '甲'), '乙'), '丙');
    const before = topic(state);
    const output = before.turns[0].output;
    const id = before.queued[1].id;
    state = reduce(state, { type: 'draft', value: '原草稿' });
    state = reduce(state, { type: 'run-queued-now', id });
    expect(topic(state).turns[0]).toMatchObject({ phase: 'stopped', output });
    expect(lastTurn(state)).toMatchObject({ phase: 'running', request: '乙' });
    expect(topic(state).queued.map(item => item.text)).toEqual(['甲', '丙']);
    expect(topic(state).draft).toBe('原草稿');
    expect(topic(state).turns.filter(mobileAgentWorkActive)).toHaveLength(1);
    expect(reduce(state, { type: 'run-queued-now', id })).toBe(state);
    expect(advance(state, before.turns[0].id).topics.find(item => item.id === state.topicId)!.turns[0].phase).toBe('stopped');
  });
  it('saves and admits a selected edit atomically and never runs a different item during editing', () => {
    let state = send(send(fixture(), '甲'), '乙');
    const [first, second] = topic(state).queued;
    state = reduce(state, { type: 'edit-queued', id: second.id });
    state = reduce(state, { type: 'draft', value: '编辑乙' });
    state = reduce(state, { type: 'model', value: '' });
    expect(reduce(state, { type: 'run-queued-now', id: first.id })).toBe(state);
    state = reduce(state, { type: 'run-queued-now', id: second.id });
    expect(topic(state).queueEdit).toBeUndefined();
    expect(topic(state).queuePaused).toBe(false);
    expect(lastTurn(state).request).toBe('编辑乙');
    expect(lastTurn(state).modelId).toBe(state.defaultModel);
    expect(topic(state).queued[0]).toBe(first);
  });
  it('accepts only a full stable-ID permutation and retains payload identities', () => {
    let state = send(send(send(fixture(), '甲'), '乙'), '丙');
    const original = topic(state).queued;
    for (const ids of [[original[0].id], ['unknown', original[1].id, original[2].id],
      [original[0].id, original[0].id, original[2].id]]) {
      const result = reduce(state, { type: 'reorder-queued', ids });
      expect(topic(result)).toBe(topic(state));
    }
    state = reduce(state, { type: 'reorder-queued', ids: original.map(item => item.id).reverse() });
    expect(topic(state).queued).toEqual([...original].reverse());
    expect(topic(state).queued[0]).toBe(original[2]);
    state = reduce(state, { type: 'remove-queued', id: original[1].id });
    expect(topic(state).queued.map(item => item.text)).toEqual(['丙', '甲']);
  });
  it('stops without auto-admitting and resumes only after an explicit queue resume', () => {
    let state = send(fixture(), '甲');
    state = reduce(state, { type: 'stop', topicId: state.topicId, turnId: topic(state).turns[0].id, scope: 'all',
      actorId: state.actor.id, generation: state.actor.generation });
    state = reduce(state, { type: 'confirm-stop', topicId: state.topicId, ...topic(state).stopRequest!,
      actorId: state.actor.id, generation: state.actor.generation });
    expect(topic(state).queuePaused).toBe(true);
    expect(reduce(state, { type: 'start-queued' })).toBe(state);
    state = reduce(state, { type: 'toggle-queue' });
    state = reduce(state, { type: 'start-queued' });
    expect(lastTurn(state).request).toBe('甲');
  });
  it('removes the selected editing request and restores pause state and original draft', () => {
    let state = send(send(fixture(), '甲'), '乙');
    const [first, second] = topic(state).queued;
    state = reduce(state, { type: 'draft', value: '原草稿' });
    state = reduce(state, { type: 'edit-queued', id: second.id });
    state = reduce(state, { type: 'draft', value: '不保存的编辑' });
    expect(reduce(state, { type: 'remove-queued', id: first.id })).toBe(state);
    state = reduce(state, { type: 'remove-queued', id: second.id });
    expect(topic(state).queueEdit).toBeUndefined();
    expect(topic(state).queuePaused).toBe(false);
    expect(topic(state).queued).toEqual([first]);
    expect(topic(state).draft).toBe('原草稿');
  });
  it('starts the next queue folded after the previous queue empties', () => {
    let state = send(fixture(), '甲');
    const id = topic(state).queued[0].id;
    state = reduce(state, { type: 'toggle-queue-expanded' });
    state = reduce(state, { type: 'run-queued-now', id });
    expect(topic(state).queued).toHaveLength(0);
    state = send(state, '乙');
    expect(topic(state).queueExpanded).toBe(false);
    expect(topic(state).queued).toHaveLength(1);
  });
  it('rejects offline, unknown, stale-account, unavailable-model and revoked-material admissions', () => {
    const initial = send(fixture(), '甲');
    const id = topic(initial).queued[0].id;
    for (const patch of [{ offline: true }, { confirming: true }, { modelsAvailable: false }]) {
      const state = { ...initial, ...patch };
      expect(reduce(state, { type: 'run-queued-now', id })).toBe(state);
    }
    expect(reduce(initial, { type: 'start-queued', topicId: initial.topicId, actorId: 'other', generation: 1 })).toBe(initial);
    const unavailable = structuredClone(initial);
    topic(unavailable).queued[0].modelId = 'missing-model';
    expect(reduce(unavailable, { type: 'run-queued-now', id })).toBe(unavailable);
    const revoked = structuredClone(initial);
    topic(revoked).queued[0].attachments = [{ id: 'secret', name: '私有资料', size: 1, status: 'ready', resourceId: 'resource-private-other' }];
    expect(reduce(revoked, { type: 'run-queued-now', id })).toBe(revoked);
  });
  it('scopes hidden-topic admission and edits to the original topic and actor', () => {
    let state = send(fixture(), '甲');
    const source = state.topicId;
    const id = topic(state).queued[0].id;
    state = reduce(state, { type: 'edit-queued', id });
    state = reduce(state, { type: 'draft', value: '甲的编辑' });
    state = reduce(state, { type: 'open-topic', id: 'mobile-writing' });
    expect(topic(state).queueEdit).toBeUndefined();
    state = reduce(state, { type: 'open-topic', id: source });
    expect(topic(state).queueEdit!.draft.text).toBe('甲的编辑');
    state = reduce(state, { type: 'cancel-queue-edit' });
    topic(state).turns[0].phase = 'complete';
    state = reduce(state, { type: 'open-topic', id: 'mobile-writing' });
    state = reduce(state, { type: 'start-queued', topicId: source, actorId: state.actor.id, generation: state.actor.generation });
    expect(topic(state).id).toBe('mobile-writing');
    const sourceTurns = state.topics.find(item => item.id === source)!.turns;
    expect(sourceTurns[sourceTurns.length - 1].request).toBe('甲');
    const switched = { ...state, actor: { id: 'other', label: 'Other', generation: 2 } };
    for (const action of [{ type: 'edit-queued', id }, { type: 'run-queued-now', id },
      { type: 'reorder-queued', ids: [id] }] satisfies MobileAgentAction[]) expect(reduce(switched, action)).toBe(switched);
  });
});
