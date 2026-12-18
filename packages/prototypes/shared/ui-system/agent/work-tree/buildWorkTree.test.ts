import { describe, expect, it } from 'vitest';
import type { Task } from '../tasks/task-types';
import type { TopicRecord } from '../types';
import {
  ancestorTopicIds,
  buildWorkTree,
  filterWorkTreeModel,
} from './buildWorkTree';

function topic(partial: Partial<TopicRecord> & Pick<TopicRecord, 'id' | 'agentId' | 'title'>): TopicRecord {
  return {
    updatedAt: '2026-12-17T00:00:00.000Z',
    messageCount: 1,
    draft: '',
    ...partial,
  } as TopicRecord;
}

function task(partial: Partial<Task> & Pick<Task, 'id' | 'title'>): Task {
  return {
    goal: '', acceptance: '', status: 'active', depth: 'medium', progress: 0,
    steps: [], artifactIds: [], createdAtLabel: '', updatedLabel: '', ...partial,
  } as Task;
}

describe('buildWorkTree unified list', () => {
  it('scopes tasks by agentId and keeps them in one merged list with topics', () => {
    const model = buildWorkTree({
      agentId: 'agent-assistant',
      topics: [topic({ id: 't1', agentId: 'agent-assistant', title: '聊天话题' })],
      tasks: [
        task({ id: 't-life', title: '给妈回电话', agentId: 'agent-assistant', depth: 'light' }),
        task({ id: 't-work', title: '发布说明', agentId: 'agent-dogfood' }),
      ],
    });
    const ids = model.nodes.map(n => n.id);
    expect(ids).toContain('task:t-life');
    expect(ids).toContain('topic:t1');
    expect(ids).not.toContain('task:t-work');
    // No type groups: the root nodes are the work items themselves.
    expect(model.nodes.every(n => n.kind === 'task' || n.kind === 'topic')).toBe(true);
  });

  it('marks light tasks checkable and heavy tasks with progress', () => {
    const model = buildWorkTree({
      agentId: 'a', topics: [],
      tasks: [
        task({ id: 'light', title: '浇水', agentId: 'a', depth: 'light' }),
        task({ id: 'heavy', title: '收尾', agentId: 'a', depth: 'heavy', progress: 62,
          steps: [{ id: 's1', title: '定位', status: 'done' }] }),
      ],
    });
    const light = model.nodes.find(n => n.id === 'task:light')!;
    const heavy = model.nodes.find(n => n.id === 'task:heavy')!;
    expect(light.checkable).toBe(true);
    expect(heavy.checkable).toBe(false);
    expect(heavy.metric).toBe('62%');
    expect(heavy.children?.[0].nonNavigable).toBe(true);
  });

  it('sorts done items after active ones and blocked items first', () => {
    const model = buildWorkTree({
      agentId: 'a', topics: [],
      tasks: [
        task({ id: 'done', title: '已完成', agentId: 'a', status: 'done' }),
        task({ id: 'blocked', title: '被阻塞', agentId: 'a', status: 'blocked' }),
        task({ id: 'active', title: '进行中', agentId: 'a', status: 'active' }),
      ],
    });
    expect(model.nodes.map(n => n.id)).toEqual(['task:blocked', 'task:active', 'task:done']);
  });

  it('nests fork topics under rootTopicId one level deep', () => {
    const root = topic({ id: 'root', agentId: 'a', title: '根话题' });
    const fork = topic({
      id: 'fork1', agentId: 'a', title: '支线',
      fork: { sourceTopicId: 'root', sourceTitle: '根话题', rootTopicId: 'root', prompt: 'x' },
    });
    const model = buildWorkTree({ agentId: 'a', topics: [root, fork], tasks: [] });
    const rootNode = model.nodes.find(n => n.id === 'topic:root')!;
    expect(rootNode.children?.map(n => n.id)).toEqual(['topic:fork1']);
    expect(model.topicParentById.get('fork1')).toBe('root');
    expect(ancestorTopicIds('fork1', model.topicParentById)).toEqual(['topic:root']);
  });

  it('treats a fork whose root is missing as a root and never loops', () => {
    const orphan = topic({
      id: 'orphan', agentId: 'a', title: '孤儿支线',
      fork: { sourceTopicId: 'ghost', sourceTitle: 'ghost', rootTopicId: 'ghost', prompt: 'x' },
    });
    const model = buildWorkTree({ agentId: 'a', topics: [orphan], tasks: [] });
    expect(model.nodes.map(n => n.id)).toEqual(['topic:orphan']);
    expect(ancestorTopicIds('orphan', model.topicParentById)).toEqual([]);
  });

  it('emits unique ids and resolvable sources for navigable nodes', () => {
    const model = buildWorkTree({
      agentId: 'a',
      topics: [topic({ id: 't1', agentId: 'a', title: 'T1' })],
      tasks: [task({ id: 'task1', title: 'Task1', agentId: 'a',
        steps: [{ id: 's1', title: 'S1', status: 'done' }] })],
    });
    const ids: string[] = [];
    const sources: string[] = [];
    const walk = (nodes: typeof model.nodes) => nodes.forEach(n => {
      ids.push(n.id);
      if (!n.nonNavigable && n.source) sources.push(`${n.source.entity}:${n.source.id}`);
      if (n.children) walk(n.children);
    });
    walk(model.nodes);
    expect(new Set(ids).size).toBe(ids.length);
    expect(sources).toContain('task:task1');
    expect(sources).toContain('topic:t1');
  });

  it('filters by title while retaining matching branches', () => {
    const model = buildWorkTree({
      agentId: 'a',
      topics: [
        topic({ id: 'root', agentId: 'a', title: '发布项目' }),
        topic({ id: 'other', agentId: 'a', title: '周末聚餐' }),
      ],
      tasks: [task({ id: 't1', title: '写发布说明', agentId: 'a' })],
    });
    const filtered = filterWorkTreeModel(model, '发布');
    expect(filtered.nodes.map(n => n.id).sort()).toEqual(['task:t1', 'topic:root']);
    expect(filterWorkTreeModel(model, '不存在').nodes).toHaveLength(0);
  });

  it('resolves a task workspace id to a short label plus path detail', () => {
    const model = buildWorkTree({
      agentId: 'a', topics: [],
      tasks: [task({ id: 't1', title: '写说明', agentId: 'a', workspaceId: 'workspace-local' })],
    });
    const node = model.nodes[0];
    expect(node.workspaceLabel).toBe('agent-task-workbench-20261102');
    expect(node.workspaceDetail).toContain('worktrees/agent-task-workbench-20261102');
  });

  it('never attaches a workspace badge to conversations (shared public dir is implicit)', () => {
    const model = buildWorkTree({ agentId: 'a', topics: [topic({ id: 'c1', agentId: 'a', title: '随便聊聊' })], tasks: [] });
    const node = model.nodes[0];
    expect(node.kind).toBe('topic');
    expect(node.workspaceLabel).toBeUndefined();
    expect(node.workspaceDetail).toBeUndefined();
  });

  it('omits the workspace badge when the task workspace id is unknown', () => {
    const model = buildWorkTree({
      agentId: 'a', topics: [],
      tasks: [task({ id: 't1', title: '未知目录', agentId: 'a', workspaceId: 'missing' })],
    });
    expect(model.nodes[0].workspaceLabel).toBeUndefined();
  });
});
