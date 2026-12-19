import { useCallback, useEffect, useState } from 'react';

/**
 * Device-local UI preference for the work-tree / timeline navigation.
 * Not a business truth; resilient to corrupted or older stored payloads.
 */

export type RailViewMode = 'tree' | 'timeline';

export const WORK_TREE_UI_STORAGE_KEY = 'peers.ui-system.agent.worktree-ui.v1';

interface AgentWorkTreePreference {
  view: RailViewMode;
  expanded: string[];
}

type WorkTreeUiStore = Record<string, AgentWorkTreePreference>;

function isView(value: unknown): value is RailViewMode {
  return value === 'tree' || value === 'timeline';
}

function readStore(): WorkTreeUiStore {
  try {
    const raw = window.localStorage.getItem(WORK_TREE_UI_STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const store: WorkTreeUiStore = {};
    for (const [agentId, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!value || typeof value !== 'object') continue;
      const candidate = value as Record<string, unknown>;
      store[agentId] = {
        view: isView(candidate.view) ? candidate.view : 'tree',
        expanded: Array.isArray(candidate.expanded)
          ? candidate.expanded.filter((id): id is string => typeof id === 'string')
          : [],
      };
    }
    return store;
  } catch {
    return {};
  }
}

function writeStore(store: WorkTreeUiStore): void {
  try {
    window.localStorage.setItem(WORK_TREE_UI_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Storage may be unavailable (private mode / quota); the in-memory state
    // still works for the session.
  }
}

export interface WorkTreePreference {
  view: RailViewMode;
  setView: (view: RailViewMode) => void;
  expanded: string[];
  setExpanded: (ids: string[]) => void;
  /** Add ids without dropping existing expansions. */
  expandIds: (ids: readonly string[]) => void;
}

export function useWorkTreePreference(agentId: string, defaultExpanded: readonly string[]): WorkTreePreference {
  const [store, setStore] = useState<WorkTreeUiStore>(() => readStore());

  const current = store[agentId];
  const view: RailViewMode = current?.view ?? 'tree';
  const expanded = current?.expanded && current.expanded.length > 0
    ? current.expanded
    : [...defaultExpanded];

  const patch = useCallback((agent: string, next: Partial<AgentWorkTreePreference>) => {
    setStore(previous => {
      const merged: AgentWorkTreePreference = {
        view: previous[agent]?.view ?? 'tree',
        expanded: previous[agent]?.expanded ?? [...defaultExpanded],
        ...next,
      };
      const updated = { ...previous, [agent]: merged };
      writeStore(updated);
      return updated;
    });
  }, [defaultExpanded]);

  const setView = useCallback((next: RailViewMode) => patch(agentId, { view: next }), [agentId, patch]);
  const setExpanded = useCallback(
    (ids: string[]) => patch(agentId, { expanded: ids }),
    [agentId, patch],
  );
  const expandIds = useCallback((ids: readonly string[]) => {
    setStore(previous => {
      const existing = previous[agentId]?.expanded ?? [...defaultExpanded];
      const merged = [...new Set([...existing, ...ids])];
      if (merged.length === existing.length) return previous;
      const updated = {
        ...previous,
        [agentId]: { view: previous[agentId]?.view ?? 'tree', expanded: merged },
      };
      writeStore(updated);
      return updated;
    });
  }, [agentId, defaultExpanded]);

  // Keep the default expansion available when a fresh agent has no stored set.
  useEffect(() => {
    if (!current) patch(agentId, { expanded: [...defaultExpanded] });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agentId]);

  return { view, setView, expanded, setExpanded, expandIds };
}
