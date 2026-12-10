import { describe, expect, it } from 'vitest';
import { mobileAgentTaskGroups } from '@peers-touch/ui-composite';
import { createMobileAgentModel } from './agent-model';
import { mobileAgentReducer as reduce } from './agent-state';

const ids = (model: ReturnType<typeof createMobileAgentModel>) => {
  const groups = mobileAgentTaskGroups(model);
  return { pinned: groups.pinned.map(item => item.id), unpinned: groups.unpinned.map(item => item.id) };
};

describe('Mobile Tasks reader placement', () => {
  it('pins and unpins explicitly without changing conversations, reminders or other row order', () => {
    const initial = createMobileAgentModel('agent-directory');
    let model = reduce(initial, { type: 'pin-task', id: 'mobile-writing', pinned: true });
    model = reduce(model, { type: 'pin-task', id: 'mobile-clarify', pinned: true });
    expect(ids(model)).toEqual({ pinned: ['mobile-clarify', 'mobile-writing'], unpinned: ['mobile-research'] });
    expect(model.topics).toBe(initial.topics);
    expect(model.tasks).toBe(initial.tasks);
    expect(reduce(model, { type: 'pin-task', id: 'mobile-writing', pinned: true })).toBe(model);
    model = reduce(model, { type: 'pin-task', id: 'mobile-writing', pinned: false });
    expect(ids(model)).toEqual({ pinned: ['mobile-clarify'], unpinned: ['mobile-writing', 'mobile-research'] });
    expect(model.topics).toBe(initial.topics);
  });

  it('accepts only a complete unique permutation within the current section', () => {
    let model = reduce(createMobileAgentModel('agent-directory'), { type: 'pin-task', id: 'mobile-writing', pinned: true });
    for (const next of [[], ['mobile-research'], ['mobile-research', 'mobile-research'],
      ['mobile-writing', 'mobile-clarify'], ['missing', 'mobile-clarify']]) {
      expect(reduce(model, { type: 'reorder-tasks', region: 'unpinned', ids: next })).toBe(model);
    }
    expect(reduce(model, { type: 'reorder-tasks', region: 'pinned', ids: ['mobile-research'] })).toBe(model);
    model = reduce(model, { type: 'reorder-tasks', region: 'unpinned', ids: ['mobile-clarify', 'mobile-research'] });
    expect(ids(model)).toEqual({ pinned: ['mobile-writing'], unpinned: ['mobile-clarify', 'mobile-research'] });
    expect(reduce(model, { type: 'reorder-tasks', region: 'unpinned', ids: ids(model).unpinned })).toBe(model);
  });

  it('retains reader order through turn progression, navigation and global search', () => {
    let model = createMobileAgentModel('agent-directory');
    model = reduce(model, { type: 'reorder-tasks', region: 'unpinned',
      ids: ['mobile-clarify', 'mobile-writing', 'mobile-research'] });
    const placement = model.taskOrder;
    model = reduce(model, { type: 'open-topic', id: 'mobile-writing' });
    model = reduce(model, { type: 'draft', value: '整理这次研究的要点' });
    model = reduce(model, { type: 'send' });
    const topic = model.topics.find(item => item.id === 'mobile-writing')!;
    const turn = topic.turns[topic.turns.length - 1];
    model = reduce(model, { type: 'advance', topicId: topic.id, turnId: turn.id,
      actorId: model.actor.id, generation: model.actor.generation });
    model = reduce(model, { type: 'back' });
    model = reduce(model, { type: 'home-pane', value: 'agents' });
    model = reduce(model, { type: 'toggle-search' });
    model = reduce(model, { type: 'search', value: '要点' });
    model = reduce(model, { type: 'open-topic', id: topic.id, turnId: turn.id });
    model = reduce(model, { type: 'back' });
    expect(model.taskOrder).toBe(placement);
    expect(ids(model).unpinned).toEqual(['mobile-clarify', 'mobile-writing', 'mobile-research']);
  });

  it('starts new Tasks at the unpinned top and preserves old drafts, files and pinned order', () => {
    let model = createMobileAgentModel('agent-directory');
    model.topics[1].draft = '尚未发送';
    model.topics[1].attachments = [{ id: 'file', name: '原材料.md', size: 10, status: 'ready' }];
    model = reduce(model, { type: 'pin-task', id: 'mobile-writing', pinned: true });
    const topics = model.topics;
    model = reduce(model, { type: 'overlay', value: { kind: 'new-task' } });
    model = reduce(model, { type: 'start-task', agentId: 'agent-reviewer' });
    expect(ids(model).pinned).toEqual(['mobile-writing']);
    expect(ids(model).unpinned[0]).toBe(model.topicId);
    expect(model.topics.slice(0, -1)).toEqual(topics);
  });

  it('retains archive placement and removes deleted IDs without reviving missing or foreign topics', () => {
    let model = createMobileAgentModel('agent-directory');
    model = reduce(model, { type: 'pin-task', id: 'mobile-writing', pinned: true });
    model = reduce(model, { type: 'open-topic', id: 'mobile-writing' });
    model = reduce(model, { type: 'archive-topic' });
    expect(ids(model).pinned).toEqual([]);
    expect(reduce(model, { type: 'pin-task', id: 'mobile-writing', pinned: false })).toBe(model);
    model = reduce(model, { type: 'reorder-tasks', region: 'unpinned', ids: ['mobile-clarify', 'mobile-research'] });
    model = reduce(model, { type: 'archive-topic' });
    expect(ids(model).pinned).toEqual(['mobile-writing']);
    model = reduce(model, { type: 'delete-topic' });
    expect(model.taskOrder.pinned).toEqual([]);
    expect(ids(model).unpinned).toEqual(['mobile-clarify', 'mobile-research']);
    expect(reduce(model, { type: 'pin-task', id: 'mobile-writing', pinned: true })).toBe(model);
    model.agents.push({ ...model.agents[0], id: 'foreign-agent', ownerId: 'other' });
    model.topics.push({ ...model.topics[0], id: 'foreign-topic', agentId: 'foreign-agent' });
    expect(reduce(model, { type: 'pin-task', id: 'foreign-topic', pinned: true })).toBe(model);
    expect(ids(model).unpinned).not.toContain('foreign-topic');
  });

  it('rejects a stale drag after pinning, creation, archiving or deletion changes the section', () => {
    const model = createMobileAgentModel('agent-directory');
    const stale = [...ids(model).unpinned].reverse();
    const pinned = reduce(model, { type: 'pin-task', id: 'mobile-writing', pinned: true });
    const created = reduce(reduce(model, { type: 'overlay', value: { kind: 'new-task' } }),
      { type: 'start-task', agentId: 'agent-reviewer' });
    const opened = reduce(model, { type: 'open-topic', id: 'mobile-writing' });
    const archived = reduce(opened, { type: 'archive-topic' });
    const deleted = reduce(opened, { type: 'delete-topic' });
    for (const changed of [pinned, created, archived, deleted]) {
      expect(reduce(changed, { type: 'reorder-tasks', region: 'unpinned', ids: stale })).toBe(changed);
    }
  });
});
