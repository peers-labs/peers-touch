import type { AgentRecord } from '../types';
import type { Task } from '../tasks/task-types';
import { resolveWorkspace, taskNodeId, taskStatusRank, taskTone, type WorkTreeTone } from './buildWorkTree';

/**
 * Cross-agent task read models for 小派's two rail perspectives:
 *
 * - Tasks perspective: one flat, status-sorted list of EVERY agent's tasks,
 *   with an agent chip (Matter is owned by the user; agent is the assignee).
 * - Agents perspective: ranked agents as level-1 roots and their own tasks as
 *   level-2 leaves (same compact row model as the flat list).
 *
 * Pure projections over the task ledger.
 */

export interface TaskRailAgentRef {
  id: string;
  name: string;
  avatarMode: AgentRecord['avatarMode'];
  avatarValue: string;
  status: AgentRecord['status'];
}

export interface TaskRailRow {
  nodeId: string;
  taskId: string;
  title: string;
  status: Task['status'];
  tone: WorkTreeTone;
  done: boolean;
  checkable: boolean;
  progress?: number;
  agent: TaskRailAgentRef;
  workspaceId?: string;
  workspaceLabel?: string;
  workspaceDetail?: string;
  updatedLabel?: string;
  /** Curated latest action / status line; drives the hover card preview. */
  nextStep?: string;
}

function toAgentRef(agent: AgentRecord | undefined, fallbackId: string): TaskRailAgentRef {
  if (agent) {
    return {
      id: agent.id,
      name: agent.name,
      avatarMode: agent.avatarMode,
      avatarValue: agent.avatarValue,
      status: agent.status,
    };
  }
  return { id: fallbackId, name: fallbackId, avatarMode: 'initial', avatarValue: '?', status: 'active' };
}

function toRow(task: Task, agentById: Map<string, AgentRecord>): TaskRailRow {
  const agent = agentById.get(task.agentId ?? '');
  const workspace = resolveWorkspace(task.workspaceId);
  const done = task.status === 'done' || task.status === 'cancelled';
  return {
    nodeId: taskNodeId(task.id),
    taskId: task.id,
    title: task.title,
    status: task.status,
    tone: taskTone(task.status),
    done,
    checkable: !done,
    progress: task.progress,
    agent: toAgentRef(agent, task.agentId ?? 'unknown-agent'),
    workspaceId: task.workspaceId,
    workspaceLabel: workspace?.label,
    workspaceDetail: workspace?.detail,
    updatedLabel: task.updatedLabel,
    nextStep: task.nextStep,
  };
}

function matchesQuery(row: TaskRailRow, query: string): boolean {
  const q = query.trim().toLocaleLowerCase();
  if (!q) return true;
  return row.title.toLocaleLowerCase().includes(q) || row.agent.name.toLocaleLowerCase().includes(q);
}

/** Stable sort: status rank first, then ledger order (seed/new insertion). */
function sortRows(rows: TaskRailRow[]): TaskRailRow[] {
  return rows
    .map((row, index) => ({ row, index, rank: taskStatusRank(row.status) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map(entry => entry.row);
}

export interface BuildTaskListInput {
  agents: readonly AgentRecord[];
  tasks: readonly Task[];
  query?: string;
}

/** Flat aggregated task list across all agents. */
export function buildTaskList({ agents, tasks, query = '' }: BuildTaskListInput): TaskRailRow[] {
  const agentById = new Map(agents.map(agent => [agent.id, agent]));
  const rows = tasks.map(task => toRow(task, agentById));
  return sortRows(rows.filter(row => matchesQuery(row, query)));
}

