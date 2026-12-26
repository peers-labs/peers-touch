import type { Task, TaskStatus } from '../tasks/task-types';
import type { TopicRecord } from '../types';
import { WORKSPACE_CHOICES } from '../conversation/composer-data';

/**
 * Resolve a task's execution workspace into a chip-ready short name plus the
 * full detail (absolute path or capability description) for the tooltip.
 * Path-backed spaces use the final directory segment; virtual spaces fall
 * back to the label's suffix after the middle-dot separator.
 */
export function resolveWorkspace(workspaceId?: string): { label: string; detail?: string } | undefined {
  const choice = WORKSPACE_CHOICES.find(item => item.id === workspaceId);
  if (!choice) return undefined;
  let label: string;
  if (choice.detail.startsWith('/')) {
    const segments = choice.detail.split('/').filter(Boolean);
    label = segments[segments.length - 1] ?? choice.label;
  } else {
    label = choice.label.split('·').pop()?.trim() || choice.label;
  }
  return { label, detail: choice.detail };
};

/**
 * Unified work-list read model for the stage-A prototype.
 *
 * Tasks and conversations are NOT two user-facing categories: they are both
 * "work items". A light task is a checkable reminder; a heavy task carries
 * progress/steps; a conversation is the execution thread (with fork lineage).
 * The model is a pure projection over real seed entities and every navigable
 * node carries a resolvable source id.
 */

export type WorkItemKind = 'task' | 'topic';

export type WorkTreeTone = 'default' | 'active' | 'done' | 'blocked' | 'waiting';

export interface WorkTreeSource {
  entity: 'task' | 'step' | 'topic';
  id: string;
}

export interface WorkTreeNode {
  /** Globally unique within the tree; kind prefix prevents cross-entity clashes. */
  id: string;
  kind: WorkItemKind;
  label: string;
  /** Optional trailing metric (progress percent). */
  metric?: string;
  tone?: WorkTreeTone;
  /** Light/medium tasks can be checked off inline. */
  checkable?: boolean;
  done?: boolean;
  /** Bound directory display for directory-scoped tasks; absent for conversations. */
  workspaceLabel?: string;
  workspaceDetail?: string;
  /** Step leaves are not navigable. */
  nonNavigable?: boolean;
  source?: WorkTreeSource;
  children?: WorkTreeNode[];
}

export interface BuildWorkTreeInput {
  agentId: string;
  topics: readonly TopicRecord[];
  tasks: readonly Task[];
}

export interface WorkTreeModel {
  /** Flat unified list (nodes may carry step/fork children). */
  nodes: WorkTreeNode[];
  /** topicId -> parent root topicId, used to expand ancestors on selection. */
  topicParentById: Map<string, string>;
  /** All navigable topic node ids keyed by source topic id. */
  topicNodeIdById: Map<string, string>;
  defaultExpandedIds: string[];
}

export function taskNodeId(taskId: string): string {
  return `task:${taskId}`;
}
export function topicNodeId(topicId: string): string {
  return `topic:${topicId}`;
}
export function stepNodeId(taskId: string, stepId: string): string {
  return `step:${taskId}:${stepId}`;
}

export function taskTone(status: TaskStatus): WorkTreeTone {
  switch (status) {
    case 'done':
    case 'cancelled':
      return 'done';
    case 'blocked':
    case 'waiting_user':
    case 'waiting_approval':
      return 'blocked';
    case 'active':
      return 'active';
    default:
      return 'default';
  }
}

/**
 * Stable ordering key shared by every task projection (unified tree, flat
 * Tasks tab, Agents tree): blocked/needs-attention first, then active,
 * planned, and finally done/cancelled. Lower rank sorts first.
 */
export function taskStatusRank(status: TaskStatus): number {
  switch (taskTone(status)) {
    case 'blocked':
      return 1;
    case 'active':
      return 2;
    case 'done':
      return 4;
    default:
      return 3;
  }
}

function isDoneStatus(status: TaskStatus): boolean {
  return status === 'done' || status === 'cancelled';
}

/** Lower rank sorts first: pinned, needs-attention, active, planned, done. */
function rankOf(node: WorkTreeNode, pinned: boolean): number {
  if (node.kind === 'topic') return pinned ? 0 : 2;
  switch (node.tone) {
    case 'blocked':
      return 1;
    case 'active':
      return 2;
    case 'done':
      return 4;
    default:
      return 3;
  }
}

function parentTopicId(topic: TopicRecord): string | null {
  const fork = topic.fork;
  if (!fork) return null;
  // Prefer the root so forks stay one level under the root (shallow tree).
  return fork.rootTopicId || fork.sourceTopicId || null;
}

/**
 * Builds the unified work list for one agent. Topics are already agent-scoped
 * by the caller; tasks are filtered by the prototype-only `agentId` scope.
 */
export function buildWorkTree(input: BuildWorkTreeInput): WorkTreeModel {
  const { topics, tasks } = input;
  const scopedTasks = tasks.filter(task => task.agentId === input.agentId);

  const taskNodes: WorkTreeNode[] = scopedTasks.map(task => {
    const done = isDoneStatus(task.status);
    const steps: WorkTreeNode[] = task.steps.map(step => ({
      id: stepNodeId(task.id, step.id),
      kind: 'task',
      label: step.title,
      tone: step.status === 'done' ? 'done' : step.status === 'active' ? 'active' : 'default',
      nonNavigable: true,
      source: { entity: 'step', id: step.id },
    }));
    const workspace = resolveWorkspace(task.workspaceId);
    return {
      id: taskNodeId(task.id),
      kind: 'task',
      label: task.title,
      tone: taskTone(task.status),
      done,
      checkable: task.depth !== 'heavy',
      metric: task.depth === 'light' ? undefined : `${task.progress}%`,
      workspaceLabel: workspace?.label,
      workspaceDetail: workspace?.detail,
      source: { entity: 'task', id: task.id },
      children: steps.length > 0 ? steps : undefined,
    };
  });

  const topicIds = new Set(topics.map(topic => topic.id));
  const topicParentById = new Map<string, string>();
  const childrenByParent = new Map<string, TopicRecord[]>();
  const roots: TopicRecord[] = [];

  for (const topic of topics) {
    const parent = parentTopicId(topic);
    if (parent && parent !== topic.id && topicIds.has(parent)) {
      topicParentById.set(topic.id, parent);
      const list = childrenByParent.get(parent) ?? [];
      list.push(topic);
      childrenByParent.set(parent, list);
    } else {
      roots.push(topic);
    }
  }

  const topicNodeIdById = new Map<string, string>();
  const toTopicNode = (topic: TopicRecord): WorkTreeNode => {
    const nodeId = topicNodeId(topic.id);
    topicNodeIdById.set(topic.id, nodeId);
    const forks = childrenByParent.get(topic.id) ?? [];
    return {
      id: nodeId,
      kind: 'topic',
      label: topic.title,
      tone: 'default',
      source: { entity: 'topic', id: topic.id },
      children: forks.length > 0 ? forks.map(toTopicNode) : undefined,
    };
  };

  const topicNodes = roots.map(toTopicNode);

  // Merge into one list and apply a stable status/urgency ordering. A pinned
  // flag is carried through a parallel map for topics. Sorting is stable so
  // items sharing a rank keep their deterministic seed/placement order rather
  // than interleaving by per-kind indices.
  const pinnedTopicIds = new Set(topics.filter(t => t.pinned).map(t => t.id));
  type Entry = { node: WorkTreeNode; pinned: boolean; seq: number };
  const entries: Entry[] = [
    ...taskNodes.map((node, i) => ({ node, pinned: false, seq: i })),
    ...topicNodes.map((node, i) => ({
      node,
      pinned: pinnedTopicIds.has(node.source?.id ?? ''),
      seq: taskNodes.length + i,
    })),
  ];
  entries.sort((a, b) => {
    const rankDiff = rankOf(a.node, a.pinned) - rankOf(b.node, b.pinned);
    if (rankDiff !== 0) return rankDiff;
    return a.seq - b.seq;
  });

  return {
    nodes: entries.map(entry => entry.node),
    topicParentById,
    topicNodeIdById,
    defaultExpandedIds: [],
  };
}

/** Returns the ancestor topic ids (root chain) that must be expanded for a topic. */
export function ancestorTopicIds(topicId: string, topicParentById: Map<string, string>): string[] {
  const chain: string[] = [];
  let current = topicParentById.get(topicId);
  const guard = new Set<string>();
  while (current && !guard.has(current)) {
    guard.add(current);
    chain.push(topicNodeId(current));
    current = topicParentById.get(current);
  }
  return chain;
}

/**
 * Prunes a tree to nodes whose title matches the query, retaining ancestors.
 * A matching node keeps its whole subtree; a non-matching parent keeps only
 * matching descendants.
 */
export function filterWorkTreeModel(model: WorkTreeModel, rawQuery: string): WorkTreeModel {
  const query = rawQuery.trim().toLocaleLowerCase();
  if (!query) return model;

  const prune = (nodes: readonly WorkTreeNode[]): WorkTreeNode[] => {
    const result: WorkTreeNode[] = [];
    for (const node of nodes) {
      const children = node.children ? prune(node.children) : undefined;
      const selfMatches = node.label.toLocaleLowerCase().includes(query);
      if (selfMatches) {
        result.push(node);
      } else if (children && children.length > 0) {
        result.push({ ...node, children });
      }
    }
    return result;
  };

  return { ...model, nodes: prune(model.nodes) };
}
