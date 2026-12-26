import type {
  UnifiedAgentNode,
  UnifiedWorkItem,
} from '@peers-touch/ui-composite';
import type { AgentTask } from '../../../store/tasks';
import type { UnifiedWorkRow } from '../../../services/desktop_api';

/**
 * Production mapping from the D2-B `ListUnifiedWorkItems` wire rows and the
 * Station-backed task store into the composite neutral view model. Keeping
 * this pure makes the cross-source merge testable without Tauri or stores.
 */

const DONE_STATUSES = new Set(['completed', 'cancelled']);

/** Map a D2-B feed row (epoch-ms timestamps) to a composite work item. */
export function mapFeedRowToWorkItem(
  row: UnifiedWorkRow,
  agentNameById?: ReadonlyMap<string, string>,
): UnifiedWorkItem {
  const name = agentNameById?.get(row.agent_id) ?? row.agent_id;
  const done = row.kind === 'task' ? DONE_STATUSES.has(row.status) : false;
  const executionState = typeof row.execution_state === 'string' ? row.execution_state : undefined;
  return {
    key: row.key,
    kind: row.kind === 'topic' ? 'topic' : 'task',
    id: row.id,
    title: row.title,
    agentId: row.agent_id,
    agent: { id: row.agent_id, name },
    done,
    tone: row.tone || (done ? 'done' : 'active'),
    taskStatus: row.kind === 'task' ? row.status : undefined,
    rank: typeof row.rank === 'number' ? row.rank : 2,
    time: typeof row.updated_at === 'number' ? row.updated_at : 0,
    progress: typeof row.progress === 'number' ? row.progress : undefined,
    messageCount: typeof row.message_count === 'number' ? row.message_count : undefined,
    // Derived execution state auto-advances topic nodes from durable steps.
    latestRunning: executionState === 'running' || (typeof row.running_steps === 'number' && row.running_steps > 0),
    executionState,
    parentId: row.parent_id || undefined,
    childCount: typeof row.child_count === 'number' ? row.child_count : undefined,
    stepCount: typeof row.step_count === 'number' ? row.step_count : undefined,
    completedSteps: typeof row.completed_steps === 'number' ? row.completed_steps : undefined,
    runningSteps: typeof row.running_steps === 'number' ? row.running_steps : undefined,
  };
}

/** Map a Station task-store record (S1 archivedAt) to a composite item. */
export function mapTaskToWorkItem(task: AgentTask, agentName?: string): UnifiedWorkItem {
  const done = task.status === 'completed' || task.status === 'cancelled';
  const tone = done ? 'done' : task.status === 'failed' ? 'blocked' : task.status === 'paused' ? 'waiting' : 'active';
  return {
    key: `task:${task.id}`,
    kind: 'task',
    id: task.id,
    title: task.title,
    agentId: task.agentId,
    agent: { id: task.agentId, name: agentName ?? task.agentId },
    done,
    tone,
    taskStatus: task.status,
    rank: done ? 3 : task.status === 'failed' ? 0 : task.status === 'paused' ? 1 : 2,
    time: task.updatedAt ?? task.createdAt ?? 0,
    progress: task.progress,
  };
}

export interface UnifiedAgentDirectoryEntry {
  id: string;
  name: string;
  builtinKey?: string;
  pinned?: boolean;
  avatar?: string;
}

/** Build composite agent roots, marking the system Peer via builtinKey. */
export function mapAgentDirectoryToNodes(agents: readonly UnifiedAgentDirectoryEntry[]): UnifiedAgentNode[] {
  return agents.map(agent => ({
    id: agent.id,
    name: agent.name,
    systemOwned: agent.builtinKey === 'peer',
    pinned: agent.pinned,
    avatarValue: agent.avatar,
  }));
}

/** Index agent display names by id for feed-row enrichment. */
export function buildAgentNameById(agents: readonly UnifiedAgentDirectoryEntry[]): Map<string, string> {
  return new Map(agents.map(agent => [agent.id, agent.name]));
}
