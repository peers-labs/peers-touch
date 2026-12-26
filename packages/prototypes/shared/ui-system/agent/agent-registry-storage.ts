import type { AgentRecord } from './types';

/**
 * Device-local prototype persistence for the agent registry (pin / create /
 * delete / identity edits / recency). This mirrors the versioned localStorage
 * convention used by conversation workspace state; it is demo persistence, not
 * the production AgentRegistry truth (that lands with the Station/proto slice).
 *
 * Bump the version when the persisted shape changes incompatibly.
 */
export const AGENT_REGISTRY_STORAGE_KEY = 'peers.ui-system.agent.registry.1';

function isAgentRecord(value: unknown): value is AgentRecord {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return typeof record.id === 'string' && record.id.length > 0
    && typeof record.name === 'string' && record.name.length > 0;
}

/**
 * Restore a registry snapshot. Corrupt/empty storage falls back to the seed.
 * System-owned seed agents are always retained (they can never be deleted), so
 * an older or partial snapshot cannot drop the fixed Peer entry.
 */
export function restoreAgents(stored: string | null, seed: readonly AgentRecord[]): AgentRecord[] {
  if (!stored) return [...seed];
  let parsed: unknown;
  try {
    parsed = JSON.parse(stored);
  } catch {
    return [...seed];
  }
  if (!Array.isArray(parsed)) return [...seed];

  const restored = parsed.filter(isAgentRecord);
  if (restored.length === 0) return [...seed];

  const byId = new Map(restored.map(agent => [agent.id, agent]));
  for (const seedAgent of seed) {
    if (seedAgent.systemOwned && !byId.has(seedAgent.id)) {
      byId.set(seedAgent.id, seedAgent);
    }
  }
  return [...byId.values()];
}

/** Read the raw snapshot; returns null when storage is unavailable/empty. */
export function readStoredAgents(): string | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    return window.localStorage.getItem(AGENT_REGISTRY_STORAGE_KEY);
  } catch {
    return null;
  }
}

/** Persist the snapshot; failures (private mode/quota) must not break the UI. */
export function persistAgents(agents: readonly AgentRecord[]): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    window.localStorage.setItem(AGENT_REGISTRY_STORAGE_KEY, JSON.stringify(agents));
    return true;
  } catch {
    return false;
  }
}
