import { toPlainPreview, latestMessagePreview } from '@peers-touch/ui-composite';
import type { AgentRecord, TopicRecord } from '../types';
import type { Task, TaskStatus } from '../tasks/task-types';
import { buildTaskList, type TaskRailAgentRef } from './task-rail-model';
import { taskStatusRank, type WorkTreeTone } from './buildWorkTree';

export { toPlainPreview, latestMessagePreview };
export type { LatestMessageLike } from '@peers-touch/ui-composite';

/**
 * Unified work-item read model.
 *
 * Product decision (v1.9): a conversation and a task are the SAME kind of
 * work item — both are an agent-scoped thread of work with a title and a
 * status. The two source stores (topic ledger vs task ledger) stay separate,
 * but the rail presents one homogeneous row and routes the click to the right
 * surface. Every action uses the stable `key` (`kind:id`), never an index.
 */

export type WorkItemKind = 'task' | 'topic';

export interface WorkItem {
  /** Stable cross-source identity, e.g. `task:t-1` / `topic:abc`. */
  key: string;
  kind: WorkItemKind;
  id: string;
  title: string;
  agentId: string;
  agent: TaskRailAgentRef;
  done: boolean;
  tone: WorkTreeTone;
  /** Raw task status for precise labels (tasks only). */
  taskStatus?: TaskStatus;
  /** Lower sorts first; mirrors taskStatusRank for tasks. */
  rank: number;
  /** Recency sort key (epoch ms when available; 0 for label-only seeds). */
  time: number;
  progress?: number;
  workspaceId?: string;
  workspaceLabel?: string;
  workspaceDetail?: string;
  updatedLabel?: string;
  messageCount?: number;
  /** Plain-text excerpt of the newest substantive activity (hover card). */
  latestPreview?: string;
  /** True while the underlying conversation/task is actively running. */
  latestRunning?: boolean;
}

/**
 * Latest-activity preview is sourced from the shared composite package; the
 * value/type re-exports live at the top of this module.
 */
export interface WorkItemLatest {
  preview: string;
  running?: boolean;
}

function agentRefOf(agent: AgentRecord | undefined, fallbackId: string): TaskRailAgentRef {
  if (agent) {
    return {
      id: agent.id, name: agent.name, avatarMode: agent.avatarMode,
      avatarValue: agent.avatarValue, status: agent.status,
    };
  }
  return { id: fallbackId, name: fallbackId, avatarMode: 'initial', avatarValue: '?', status: 'active' };
}

export interface BuildWorkItemsInput {
  agents: readonly AgentRecord[];
  tasks: readonly Task[];
  topics?: readonly TopicRecord[];
  query?: string;
  /** Latest activity keyed by stable work-item key (`topic:<id>`). */
  latestByKey?: Readonly<Record<string, WorkItemLatest>>;
}

/** Merge tasks + conversations into one sorted, filtered work-item list. */
export function buildWorkItems({ agents, tasks, topics = [], query = '', latestByKey = {} }: BuildWorkItemsInput): WorkItem[] {
  const agentById = new Map(agents.map(agent => [agent.id, agent]));
  const q = query.trim().toLocaleLowerCase();

  // Tasks keep their curated status ordering from buildTaskList.
  const taskItems: WorkItem[] = buildTaskList({ agents, tasks }).map((row, index) => ({
    key: `task:${row.taskId}`,
    kind: 'task' as const,
    id: row.taskId,
    title: row.title,
    agentId: row.agent.id,
    agent: row.agent,
    done: row.done,
    tone: row.tone,
    taskStatus: row.status,
    rank: taskStatusRank(row.status),
    // Label-only seeds have no timestamp; keep their curated index as tiebreak.
    time: -index,
    progress: row.progress,
    workspaceId: row.workspaceId,
    workspaceLabel: row.workspaceLabel,
    workspaceDetail: row.workspaceDetail,
    updatedLabel: row.updatedLabel,
    latestPreview: row.nextStep ? toPlainPreview(row.nextStep) : undefined,
  }));

  const topicItems: WorkItem[] = topics.map(topic => {
    const agent = agentById.get(topic.agentId);
    const latest = latestByKey[`topic:${topic.id}`];
    return {
      key: `topic:${topic.id}`,
      kind: 'topic' as const,
      id: topic.id,
      title: topic.title,
      agentId: topic.agentId,
      agent: agentRefOf(agent, topic.agentId),
      done: false,
      tone: 'active' as WorkTreeTone,
      // Conversations are active work; recent threads float within the rank.
      rank: 2,
      time: Date.parse(topic.updatedAt || '') || 0,
      messageCount: topic.messageCount,
      latestPreview: latest?.preview || undefined,
      latestRunning: latest?.running,
    };
  });

  const all = [...taskItems, ...topicItems];
  const filtered = q
    ? all.filter(item => item.title.toLocaleLowerCase().includes(q) || item.agent.name.toLocaleLowerCase().includes(q))
    : all;

  // Status/attention rank first (blocked → active → waiting/planned → done),
  // then recency (newer first). Stable sort preserves seed order on ties.
  return filtered
    .map((item, index) => ({ item, index }))
    .sort((a, b) =>
      a.item.rank - b.item.rank
      || b.item.time - a.item.time
      || a.index - b.index)
    .map(entry => entry.item);
}

/** Group work items by agent while preserving the agent ranking order. */
export function groupWorkItemsByAgent(
  agents: readonly AgentRecord[],
  items: readonly WorkItem[],
): { agent: AgentRecord; items: WorkItem[] }[] {
  const byAgent = new Map<string, WorkItem[]>();
  for (const item of items) {
    const list = byAgent.get(item.agentId) ?? [];
    list.push(item);
    byAgent.set(item.agentId, list);
  }
  return agents.map(agent => ({ agent, items: byAgent.get(agent.id) ?? [] }));
}
