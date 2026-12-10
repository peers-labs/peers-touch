import { describe, expect, it } from 'vitest';
import { createMobileAgentModel } from './agent-model';
import { mobileAgentReducer as reduce } from './agent-state';
import { admitQueued } from './agent-queue';

const current = (model: ReturnType<typeof createMobileAgentModel>) => model.topics.find(item => item.id === model.topicId)!;
const scope = (model: ReturnType<typeof createMobileAgentModel>) => ({ actorId: model.actor.id, generation: model.actor.generation });

describe('Mobile continuation of the original Desktop task', () => {
  it('queues a natural send in the original topic without changing the active Desktop turn', () => {
    const model = createMobileAgentModel('agent-desktop-approval');
    const before = current(model);
    const sent = reduce(model, { type: 'send' });
    const after = current(sent);
    expect(after.id).toBe(before.id);
    expect(after.continuation).toEqual(before.continuation);
    expect(after.turns.map(item => item.id)).toEqual(before.turns.map(item => item.id));
    expect(after.turns[0].phase).toBe('approval');
    expect(after.turns).toBe(before.turns);
    expect(after.queued[0].text).toBe(before.draft);
    expect(after.draft).toBe('');
  });
  it('does not reinterpret an ordinary request as direction when the original batch changes', () => {
    for (const batch of ['batch-desktop-1', 'new-batch']) {
      const model = createMobileAgentModel('agent-desktop-approval');
      const original = current(model);
      original.turns[0].directionBoundary!.toolBatchId = batch;
      const sent = reduce(model, { type: 'send' });
      expect(current(sent).turns).toBe(original.turns);
      expect(current(sent).queued[0].text).toBe(original.draft);
      expect(current(sent).turns[0].directions).toBeUndefined();
    }
  });
  it('captures text and materials together in the queued request', () => {
    let model = createMobileAgentModel('agent-desktop-approval');
    model = reduce(model, { type: 'attach', attachment: { id: 'file', name: '补充.md',
      status: 'ready', size: 20, contentSnapshot: '原材料' } });
    const queued = reduce(model, { type: 'send' });
    expect(current(queued).turns).toBe(current(model).turns);
    expect(current(queued).queued[0].attachments[0].contentSnapshot).toBe('原材料');
  });
  it('accepts a decision while the computer is offline but never executes or falls back', () => {
    let model = createMobileAgentModel('agent-desktop-offline');
    const source = current(model);
    model = reduce(model, { type: 'approval', turnId: source.turns[0].id, allow: true });
    expect(current(model).turns[0].phase).toBe('waiting-device');
    expect(current(model).turns[0].output).not.toContain('正在生成');
    const advance = reduce(model, { type: 'advance', topicId: source.id, turnId: source.turns[0].id, ...scope(model) });
    expect(advance).toBe(model);
    const duplicate = reduce(model, { type: 'approval', turnId: source.turns[0].id, allow: true });
    expect(duplicate).toBe(model);
    const queued = { ...current(model), queued: [{ id: 'queued', text: '下一轮', attachments: [], modelId: model.defaultModel }] };
    expect(admitQueued(model, queued, 'queued', true)).toBe(queued);
  });
  it('readbacks preserve drafts and accept only the same task/conversation, newer revision and actor scope', () => {
    const model = createMobileAgentModel('agent-desktop-reconnect');
    const source = current(model);
    const continuation = { ...source.continuation!, revision: 5,
      placement: { ...source.continuation!.placement, ready: true } };
    const action = { type: 'task-readback' as const, topicId: source.id, continuation,
      turns: source.turns.map(turn => ({ ...turn, phase: 'complete' as const })), ...scope(model) };
    for (const bad of [
      { ...action, actorId: 'other' }, { ...action, generation: model.actor.generation - 1 },
      { ...action, continuation: { ...continuation, taskId: 'another-task' } },
      { ...action, continuation: { ...continuation, conversationId: 'another-conversation' } },
      { ...action, continuation: { ...continuation, revision: 4 } },
    ]) expect(reduce(model, bad)).toBe(model);
    const read = reduce(model, action);
    expect(current(read).draft).toBe(source.draft);
    expect(current(read).attachments).toEqual(source.attachments);
    expect(read.notice).toBe(model.notice);
    expect(current(read).turns[0].phase).toBe('complete');
    expect(reduce(read, { type: 'approval', turnId: source.turns[0].id, allow: true })).toBe(read);
  });
  it('read-only tasks reject send, approval, retry, stop and destructive commands at the state owner', () => {
    const model = createMobileAgentModel('agent-desktop-readonly');
    for (const action of [{ type: 'send' }, { type: 'approval', turnId: 'turn-research', allow: true },
      { type: 'stop', topicId: model.topicId, turnId: current(model).turns[0].id, scope: 'current', ...scope(model) },
      { type: 'retry-turn', id: 'turn-research' }, { type: 'archive-topic' }, { type: 'delete-topic' }] as const)
      expect(reduce(model, action)).toBe(model);
  });
});
