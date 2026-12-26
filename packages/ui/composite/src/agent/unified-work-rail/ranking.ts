/**
 * Framework-agnostic ordering for the unified agent work rail.
 *
 * Canonical rules (shared by the prototype and the production Desktop rail):
 * 1. The system-owned Peer (小派) is always first.
 * 2. Every other agent: pinned first.
 * 3. Within a pinned band: most recently used (`lastUsedAt` desc).
 * 4. Stable id tie-break so equal timestamps never flip order.
 *
 * The input is never mutated; a new sorted array is returned.
 */

export interface RankableAgent {
  id: string;
  /** System-owned Peer identity. Production maps `builtinKey === 'peer'`. */
  systemOwned?: boolean;
  pinned?: boolean;
  /** Epoch ms of last use; absent for seeds / never-used agents. */
  lastUsedAt?: number;
}

export function rankAgents<T extends RankableAgent>(agents: readonly T[]): T[] {
  return [...agents].sort((a, b) => {
    if (Boolean(a.systemOwned) !== Boolean(b.systemOwned)) {
      return a.systemOwned ? -1 : 1;
    }
    const pinnedDiff = Number(b.pinned ?? false) - Number(a.pinned ?? false);
    if (pinnedDiff !== 0) return pinnedDiff;
    const usedDiff = (b.lastUsedAt ?? 0) - (a.lastUsedAt ?? 0);
    if (usedDiff !== 0) return usedDiff;
    return a.id.localeCompare(b.id);
  });
}

/** Mark an agent as just used; returns new records with recency updated. */
export function touchAgentUsage<T extends RankableAgent>(
  agents: readonly T[],
  agentId: string,
  at: number = Date.now(),
): T[] {
  return agents.map(agent =>
    agent.id === agentId ? { ...agent, lastUsedAt: at } : agent,
  ) as T[];
}
