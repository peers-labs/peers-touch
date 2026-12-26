/**
 * Neutral grouping/read-model helpers for the unified work rail. The merge
 * projection from heterogeneous sources lives in the host adapter until the
 * shared rail feed (D2) lands; grouping itself is source-agnostic.
 */
import type { UnifiedAgentNode, UnifiedWorkItem } from './types';

export interface UnifiedAgentGroup<A extends UnifiedAgentNode = UnifiedAgentNode> {
  agent: A;
  items: UnifiedWorkItem[];
}

/** Group work items by agent while preserving the supplied agent order. */
export function groupUnifiedWorkItemsByAgent<A extends UnifiedAgentNode>(
  agents: readonly A[],
  items: readonly UnifiedWorkItem[],
): UnifiedAgentGroup<A>[] {
  const byAgent = new Map<string, UnifiedWorkItem[]>();
  for (const item of items) {
    const list = byAgent.get(item.agentId) ?? [];
    list.push(item);
    byAgent.set(item.agentId, list);
  }
  return agents.map(agent => ({ agent, items: byAgent.get(agent.id) ?? [] }));
}
