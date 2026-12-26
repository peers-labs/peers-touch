import { describe, expect, it } from 'vitest';
import {
  buildAgentNameById,
  mapAgentDirectoryToNodes,
  mapFeedRowToWorkItem,
  mapTaskToWorkItem,
} from './unifiedWorkMapper';
import type { AgentTask } from '../../../store/tasks';
import type { UnifiedWorkRow } from '../../../services/desktop_api';

describe('mapFeedRowToWorkItem', () => {
  it('maps a topic row and enriches the agent name', () => {
    const row: UnifiedWorkRow = {
      key: 'topic:c1', kind: 'topic', id: 'c1', agent_id: 'a1',
      title: 'Design review', status: 'active', tone: 'active', rank: 2,
      updated_at: 1700000000000, message_count: 12,
    };
    const names = new Map([['a1', '小派']]);
    const item = mapFeedRowToWorkItem(row, names);
    expect(item).toMatchObject({
      key: 'topic:c1', kind: 'topic', id: 'c1', agentId: 'a1',
      title: 'Design review', agent: { id: 'a1', name: '小派' },
      time: 1700000000000, messageCount: 12, done: false,
    });
  });

  it('marks completed/cancelled tasks done and falls back to agent id', () => {
    const row: UnifiedWorkRow = {
      key: 'task:t1', kind: 'task', id: 't1', agent_id: 'a9',
      title: 'Ship', status: 'completed', tone: 'done', rank: 3, updated_at: 1, progress: 100,
    };
    const item = mapFeedRowToWorkItem(row);
    expect(item.done).toBe(true);
    expect(item.tone).toBe('done');
    expect(item.agent.name).toBe('a9');
  });

  it('maps delegation lineage and derived execution state', () => {
    const row: UnifiedWorkRow = {
      key: 'topic:child', kind: 'topic', id: 'child', agent_id: 'a1',
      title: 'Sub-agent', status: 'active', tone: 'active', rank: 2,
      updated_at: 1, parent_id: 'parent', child_count: 0,
      step_count: 2, completed_steps: 1, running_steps: 1,
      progress: 50, execution_state: 'running',
    };
    const item = mapFeedRowToWorkItem(row);
    expect(item.parentId).toBe('parent');
    expect(item.stepCount).toBe(2);
    expect(item.completedSteps).toBe(1);
    expect(item.runningSteps).toBe(1);
    expect(item.progress).toBe(50);
    expect(item.executionState).toBe('running');
    expect(item.latestRunning).toBe(true);
  });

  it('marks completed execution as not running', () => {
    const row: UnifiedWorkRow = {
      key: 'topic:p', kind: 'topic', id: 'p', agent_id: 'a1',
      title: 'Done', status: 'active', tone: 'active', rank: 2,
      updated_at: 1, step_count: 3, completed_steps: 3, progress: 100,
      execution_state: 'completed',
    };
    const item = mapFeedRowToWorkItem(row);
    expect(item.latestRunning).toBe(false);
    expect(item.executionState).toBe('completed');
  });
});

describe('mapTaskToWorkItem', () => {
  it('maps the S1 archived task store record', () => {
    const task: AgentTask = {
      id: 't9', title: 'Water', description: '', agentId: 'a1',
      status: 'pending', priority: 'medium', progress: 0, subtasks: [],
      createdAt: 10, updatedAt: 20, archivedAt: 30,
    };
    const item = mapTaskToWorkItem(task, 'Peer');
    expect(item).toMatchObject({
      key: 'task:t9', agentId: 'a1', agent: { id: 'a1', name: 'Peer' },
      time: 20, rank: 2, tone: 'active',
    });
  });
});

describe('mapAgentDirectoryToNodes', () => {
  it('marks only builtin peer as system-owned', () => {
    const nodes = mapAgentDirectoryToNodes([
      { id: 'p', name: '小派', builtinKey: 'peer' },
      { id: 'r', name: 'reviewer', builtinKey: 'custom' },
    ]);
    expect(nodes[0].systemOwned).toBe(true);
    expect(nodes[1].systemOwned).toBe(false);
  });

  it('buildAgentNameById indexes names', () => {
    expect(buildAgentNameById([{ id: 'a', name: 'A' }]).get('a')).toBe('A');
  });
});
