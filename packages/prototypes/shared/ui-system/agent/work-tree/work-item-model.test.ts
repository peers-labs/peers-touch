import { describe, expect, it } from 'vitest';
import type { Task } from '../tasks/task-types';
import type { AgentRecord, TopicRecord } from '../types';
import { buildWorkItems, groupWorkItemsByAgent, latestMessagePreview, toPlainPreview } from './work-item-model';

function agent(id: string, name = id, extra: Partial<AgentRecord> = {}): AgentRecord {
  return {
    id, name, description: '', avatarMode: 'initial', avatarValue: name[0] ?? '?',
    status: 'active', topicCount: 0, ...extra,
  };
}

function task(id: string, title: string, agentId: string, status: Task['status'] = 'active'): Task {
  return {
    id, title, goal: '', acceptance: '', status, depth: 'light', progress: 0, steps: [],
    agentId, updatedLabel: '',
  } as Task;
}

function topic(id: string, title: string, agentId: string, updatedAt = '2026-12-20T08:00:00.000Z'): TopicRecord {
  return { id, title, agentId, updatedAt, messageCount: 3, draft: '' } as TopicRecord;
}

const agents = [agent('peer', '小派', { systemOwned: true, pinned: true }), agent('runner', 'workspace-runner')];
const tasks = [task('t1', '任务甲', 'peer'), task('t2', '任务乙', 'runner', 'done')];
const topics = [topic('c1', '对话甲', 'peer'), topic('c2', '对话乙', 'runner')];

describe('buildWorkItems (conversations ≈ tasks)', () => {
  it('merges both sources with stable kind-prefixed keys', () => {
    const items = buildWorkItems({ agents, tasks, topics });
    const keys = items.map(i => i.key).sort();
    expect(keys).toEqual(['task:t1', 'task:t2', 'topic:c1', 'topic:c2']);
    expect(items.find(i => i.key === 'task:t1')?.kind).toBe('task');
    expect(items.find(i => i.key === 'topic:c1')?.kind).toBe('topic');
  });

  it('sinks done items and filters by title or agent name', () => {
    const all = buildWorkItems({ agents, tasks, topics });
    expect(all[all.length - 1].key).toBe('task:t2');
    expect(buildWorkItems({ agents, tasks, topics, query: 'runner' }).map(i => i.agentId).every(id => id === 'runner')).toBe(true);
    expect(buildWorkItems({ agents, tasks, topics, query: '对话甲' }).map(i => i.key)).toEqual(['topic:c1']);
  });

  it('groups by agent while preserving agent order', () => {
    const groups = groupWorkItemsByAgent(agents, buildWorkItems({ agents, tasks, topics }));
    expect(groups.map(g => g.agent.id)).toEqual(['peer', 'runner']);
    expect(groups[0].items.map(i => i.key)).toContain('topic:c1');
  });
});

describe('latest activity preview', () => {
  it('strips markdown syntax into readable plain text', () => {
    expect(toPlainPreview('已完成 **OAuth** 排查，详见 [文档](https://x.dev/a)。')).toBe('已完成 OAuth 排查，详见 文档。');
    expect(toPlainPreview('核对 client_id 与 refresh_token，路径 auth/oauth-scopes.md')).toBe('核对 client_id 与 refresh_token，路径 auth/oauth-scopes.md');
  });

  it('truncates overly long excerpts with an ellipsis', () => {
    const text = '字'.repeat(200);
    const preview = toPlainPreview(text);
    expect(preview).toHaveLength(161);
    expect(preview.endsWith('…')).toBe(true);
  });

  it('picks the newest non-empty message, including a pending user turn', () => {
    const messages = [
      { role: 'user', content: '第一问' },
      { role: 'assistant', content: '第一答' },
      { role: 'user', content: '   ' },
      { role: 'user', content: '继续排查 scope' },
    ];
    expect(latestMessagePreview(messages)).toBe('继续排查 scope');
  });

  it('returns an empty string when no message has text', () => {
    expect(latestMessagePreview([{ role: 'assistant', content: '' }, { role: 'assistant' }])).toBe('');
  });

  it('attaches session latest preview and running state to topic items', () => {
    const items = buildWorkItems({
      agents, tasks: [], topics,
      latestByKey: { 'topic:c1': { preview: '正在核对 refresh token', running: true } },
    });
    const c1 = items.find(i => i.key === 'topic:c1');
    expect(c1?.latestPreview).toBe('正在核对 refresh token');
    expect(c1?.latestRunning).toBe(true);
    expect(items.find(i => i.key === 'topic:c2')?.latestPreview).toBeUndefined();
  });

  it('uses task nextStep as the task preview', () => {
    const withNextStep = { ...task('t9', '授权排查', 'peer'), nextStep: '等待用户补充 client_id' };
    const items = buildWorkItems({ agents, tasks: [withNextStep], topics: [] });
    expect(items.find(i => i.key === 'task:t9')?.latestPreview).toBe('等待用户补充 client_id');
  });
});
