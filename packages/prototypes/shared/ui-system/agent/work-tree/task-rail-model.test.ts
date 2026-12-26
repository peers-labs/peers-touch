import { describe, expect, it } from 'vitest';
import type { Task } from '../tasks/task-types';
import type { AgentRecord } from '../types';
import { buildTaskList } from './task-rail-model';

function agent(id: string, name = id, extra: Partial<AgentRecord> = {}): AgentRecord {
  return {
    id, name, description: '', avatarMode: 'initial', avatarValue: name[0] ?? '?',
    status: 'active', topicCount: 0, ...extra,
  };
}

function task(partial: Partial<Task> & Pick<Task, 'id' | 'title'>): Task {
  return {
    goal: '', acceptance: '', status: 'active', depth: 'medium', progress: 0,
    steps: [], artifactIds: [], createdAtLabel: '', updatedLabel: '', ...partial,
  } as Task;
}

const agents = [
  agent('peer', '小派', { systemOwned: true, pinned: true }),
  agent('runner', 'workspace-runner', { pinned: true }),
  agent('reviewer', 'review-bot'),
];

const tasks = [
  task({ id: 't-done', title: '已完成', agentId: 'peer', status: 'done' }),
  task({ id: 't-blocked', title: '被阻塞', agentId: 'runner', status: 'blocked' }),
  task({ id: 't-active-peer', title: '小派进行中', agentId: 'peer', status: 'active', progress: 40 }),
  task({ id: 't-review', title: '评审', agentId: 'reviewer', status: 'planned' }),
];

describe('buildTaskList (Tasks tab)', () => {
  it('aggregates tasks across every agent and attaches agent refs', () => {
    const rows = buildTaskList({ agents, tasks });
    expect(rows.map(r => r.taskId).sort()).toEqual(['t-active-peer', 't-blocked', 't-done', 't-review']);
    const blocked = rows.find(r => r.taskId === 't-blocked');
    expect(blocked?.agent.id).toBe('runner');
    expect(blocked?.agent.name).toBe('workspace-runner');
  });

  it('sorts needs-attention before active before planned before done', () => {
    const rows = buildTaskList({ agents, tasks });
    expect(rows.map(r => r.taskId)).toEqual(['t-blocked', 't-active-peer', 't-review', 't-done']);
  });

  it('filters by title or agent name', () => {
    expect(buildTaskList({ agents, tasks, query: '评审' }).map(r => r.taskId)).toEqual(['t-review']);
    expect(buildTaskList({ agents, tasks, query: 'runner' }).map(r => r.taskId)).toEqual(['t-blocked']);
  });
});
