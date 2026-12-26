import { useCallback, useEffect, useSyncExternalStore, useState } from 'react';
import { api, type RailOrderState } from '../../../services/desktop_api';
import { log } from '../../../utils/logger';
import { readPersonalization, writePersonalization } from '../../../runtimes/personalization';

/**
 * Manual order for a rail list (conversation/topic keys or agent ids).
 *
 * Ownership: the two canonical rail keys are L1 actor-scoped preferences that
 * sync across the same actor's devices through Station (`agent_rail_order_get`
 * / `agent_rail_order_set`, table `agent_rail_orders`, revision CAS). The
 * personalization runtime remains the instant local cache and the fallback when
 * Station / identity is unavailable (logged out, offline, pre-identity).
 *
 * Legacy app-global `localStorage` values (pre-actor-scope) are migrated once
 * into the actor scope and removed.
 *
 * The component contract stays `[order, commit]` for a single perspective; the
 * shared coordinator below keeps both perspectives and their single revision
 * consistent across the two hook instances mounted by the rail.
 */

export const RAIL_TASK_ORDER_KEY = 'peers.rail.order.v1.tasks';
export const RAIL_AGENT_ORDER_KEY = 'peers.rail.order.v1.agents';

type RailField = 'tasks' | 'agents';

const FIELD_BY_KEY: Record<string, RailField> = {
  [RAIL_TASK_ORDER_KEY]: 'tasks',
  [RAIL_AGENT_ORDER_KEY]: 'agents',
};

const KEY_BY_FIELD: Record<RailField, string> = {
  tasks: RAIL_TASK_ORDER_KEY,
  agents: RAIL_AGENT_ORDER_KEY,
};

/** Debounce between a drag commit and the cross-device set. */
export const RAIL_ORDER_SYNC_DEBOUNCE_MS = 400;

const EMPTY_ORDER: string[] = [];

function parseOrder(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.filter((x): x is string => typeof x === 'string');
  if (typeof raw === 'string' && raw.length > 0) {
    try {
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
    } catch {
      return [];
    }
  }
  return [];
}

function readLegacyLocalOrder(storageKey: string): string[] | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(storageKey);
    return raw == null ? null : parseOrder(raw);
  } catch {
    return null;
  }
}

function removeLegacyLocalOrder(storageKey: string) {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(storageKey);
  } catch {
    // Storage may be blocked; the actor-scoped value is now authoritative.
  }
}

function isConflictError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const record = error as { code?: unknown; status?: unknown };
  return record.code === 'CONFLICT' || record.code === 'AGENT_4009' || record.status === 409;
}

interface RailSyncState {
  tasks: string[];
  agents: string[];
  revision: number;
  phase: 'idle' | 'loading' | 'synced' | 'offline';
}

/**
 * Module-level coordinator shared by the two `useRailManualOrder` instances of
 * one rail. It owns the single server revision and serializes debounced writes
 * so a task drag and an agent drag never clobber each other's fields.
 */
class RailOrderCoordinator {
  private state: RailSyncState = {
    tasks: [],
    agents: [],
    revision: 0,
    phase: 'idle',
  };

  private listeners = new Set<() => void>();
  private loadPromise: Promise<void> | null = null;
  private loadSucceeded = false;
  private primed = new Set<RailField>();
  private storageGeneration = 0;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private flushChain: Promise<void> = Promise.resolve();
  private generation = 0;
  private holders = 0;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Count a mounted hook instance. The last release tears the session down. */
  retain() {
    this.holders += 1;
  }

  release() {
    this.holders = Math.max(0, this.holders - 1);
    if (this.holders === 0) this.disposeSession();
  }

  /** Drop all per-session state without notifying (no mounted consumers left). */
  private disposeSession() {
    this.generation += 1;
    this.storageGeneration += 1;
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    this.flushChain = Promise.resolve();
    this.loadPromise = null;
    this.loadSucceeded = false;
    this.primed.clear();
    this.state = { tasks: [], agents: [], revision: 0, phase: 'idle' };
  }

  getSlice = (field: RailField | null): string[] => {
    if (!field) return EMPTY_ORDER;
    return this.state[field];
  };

  getRevision = (): number => this.state.revision;

  getPhase = (): RailSyncState['phase'] => this.state.phase;

  private emit() {
    this.listeners.forEach(listener => listener());
  }

  private setState(patch: Partial<RailSyncState>) {
    this.state = { ...this.state, ...patch };
    this.emit();
  }

  /** Hook mount: hydrate the local cache for this perspective and start load. */
  attach(field: RailField, storageKey: string) {
    this.primeStorage(field, storageKey);
    void this.ensureLoad();
  }

  private primeStorage(field: RailField, storageKey: string) {
    if (this.primed.has(field)) return;
    this.primed.add(field);
    const generation = this.storageGeneration;
    void (async () => {
      let cached: string[] | null = null;
      try {
        const scoped = await readPersonalization(storageKey);
        if (scoped != null) cached = parseOrder(scoped);
      } catch {
        cached = null;
      }
      if (generation !== this.storageGeneration) return;
      if (cached === null) {
        // One-time migration from the pre-actor-scope app-global namespace.
        const legacy = readLegacyLocalOrder(storageKey);
        if (legacy && legacy.length > 0) {
          cached = legacy;
          void writePersonalization(storageKey, JSON.stringify(legacy)).catch(() => undefined);
          removeLegacyLocalOrder(storageKey);
        }
      }
      if (!cached || cached.length === 0) return;
      // Once the server has supplied a real row it is authoritative; a late
      // cache read must not roll it back. Revision 0 means no server row yet.
      if (this.loadSucceeded && this.state.revision > 0) return;
      this.setState({ [field]: cached } as Partial<RailSyncState>);
    })();
  }

  /** Fetch the composite server order. `force` bypasses the settled promise. */
  ensureLoad(force = false): Promise<void> {
    if (!force && this.loadPromise) return this.loadPromise;
    if (!force && this.loadSucceeded) return Promise.resolve();
    this.setState({ phase: 'loading' });
    const generation = this.generation;
    const promise = (async () => {
      try {
        const order: RailOrderState = await api.agentRailOrderGet();
        if (generation !== this.generation) return;
        this.loadSucceeded = true;
        // A positive revision means a real row exists and is authoritative
        // even if its lists are empty (e.g. the user cleared both on another
        // device). Revision 0 means "never created": keep the local draft.
        if (order.revision > 0) {
          this.setState({
            tasks: order.task_keys,
            agents: order.agent_ids,
            revision: order.revision,
            phase: 'synced',
          });
          void this.persistCache(order);
        } else {
          this.setState({ revision: 0, phase: 'synced' });
        }
      } catch (error) {
        if (generation !== this.generation) return;
        this.loadSucceeded = false;
        // Allow a later attach/mount to retry (e.g. after login or reconnect).
        this.loadPromise = null;
        // Unauthenticated / Station unavailable: keep personalization cache.
        this.setState({ phase: 'offline' });
        log.warn('rail-order', 'server load unavailable; using local order', {
          message: error instanceof Error ? error.message : String(error),
        });
      }
    })();
    this.loadPromise = promise;
    return promise;
  }

  private async persistCache(order: RailOrderState) {
    await Promise.all([
      writePersonalization(RAIL_TASK_ORDER_KEY, JSON.stringify(order.task_keys)).catch(() => undefined),
      writePersonalization(RAIL_AGENT_ORDER_KEY, JSON.stringify(order.agent_ids)).catch(() => undefined),
    ]);
  }

  /** Optimistic local commit + debounced composite CAS write. */
  commit(field: RailField, storageKey: string, next: string[]) {
    this.setState({ [field]: next } as Partial<RailSyncState>);
    void writePersonalization(storageKey, JSON.stringify(next)).catch(() => undefined);
    if (this.state.phase === 'offline') return;
    this.scheduleFlush();
  }

  private scheduleFlush() {
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      this.flushChain = this.flushChain.then(() => this.flushOnce()).catch(() => undefined);
    }, RAIL_ORDER_SYNC_DEBOUNCE_MS);
  }

  private async flushOnce(): Promise<void> {
    // Let the initial hydration settle so we send a correct base revision.
    if (this.loadPromise) {
      try {
        await this.loadPromise;
      } catch {
        // ensureLoad resolves rather than rejects; keep the guard anyway.
      }
    }
    if (this.state.phase === 'offline') return;
    const { tasks, agents, revision } = this.state;
    try {
      const accepted = await api.agentRailOrderSet(tasks, agents, revision);
      this.setState({
        tasks: accepted.task_keys,
        agents: accepted.agent_ids,
        revision: accepted.revision,
        phase: 'synced',
      });
      void this.persistCache(accepted);
    } catch (error) {
      if (isConflictError(error)) {
        // Another device won the CAS: replace the optimistic order with the
        // server truth instead of silently overwriting it.
        log.warn('rail-order', 'revision conflict; refetching server order');
        await this.ensureLoad(true);
        return;
      }
      log.error('rail-order', 'failed to sync rail order', {
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  /** Test / session reset: drop all state and cancel pending writes. */
  resetForTest() {
    this.holders = 0;
    this.disposeSession();
    this.emit();
  }
}

export const railOrderCoordinator = new RailOrderCoordinator();

/** Composite server-synced order for both perspectives. */
export function useRailOrderSync() {
  const tasks = useSyncExternalStore(
    railOrderCoordinator.subscribe,
    () => railOrderCoordinator.getSlice('tasks'),
    () => EMPTY_ORDER,
  );
  const agents = useSyncExternalStore(
    railOrderCoordinator.subscribe,
    () => railOrderCoordinator.getSlice('agents'),
    () => EMPTY_ORDER,
  );
  const revision = useSyncExternalStore(
    railOrderCoordinator.subscribe,
    () => railOrderCoordinator.getRevision(),
    () => 0,
  );
  const phase = useSyncExternalStore(
    railOrderCoordinator.subscribe,
    () => railOrderCoordinator.getPhase(),
    () => 'idle' as const,
  );
  const commitTask = useCallback(
    (next: string[]) => railOrderCoordinator.commit('tasks', KEY_BY_FIELD.tasks, next),
    [],
  );
  const commitAgent = useCallback(
    (next: string[]) => railOrderCoordinator.commit('agents', KEY_BY_FIELD.agents, next),
    [],
  );
  useEffect(() => {
    railOrderCoordinator.retain();
    railOrderCoordinator.attach('tasks', KEY_BY_FIELD.tasks);
    railOrderCoordinator.attach('agents', KEY_BY_FIELD.agents);
    return () => railOrderCoordinator.release();
  }, []);
  return { tasks, agents, revision, phase, commitTask, commitAgent } as const;
}

/**
 * Single-perspective order hook preserving the historical `[order, commit]`
 * contract. The two canonical keys (`...tasks` / `...agents`) are L1 synced;
 * any other key keeps the original actor-scoped L2-only behavior.
 */
export function useRailManualOrder(storageKey: string | null | undefined) {
  const field = storageKey ? FIELD_BY_KEY[storageKey] : undefined;

  const syncedOrder = useSyncExternalStore(
    railOrderCoordinator.subscribe,
    () => railOrderCoordinator.getSlice(field ?? null),
    () => EMPTY_ORDER,
  );

  // Generic L2 behavior for non-canonical / absent keys.
  const [localOrder, setOrder] = useState<string[]>([]);
  useEffect(() => {
    let cancelled = false;
    if (field || !storageKey) {
      if (!storageKey) setOrder([]);
      return;
    }
    void (async () => {
      const scoped = await readPersonalization(storageKey);
      if (cancelled) return;
      if (scoped != null) {
        setOrder(parseOrder(scoped));
        return;
      }
      const legacy = readLegacyLocalOrder(storageKey);
      if (legacy && legacy.length > 0) {
        setOrder(legacy);
        await writePersonalization(storageKey, JSON.stringify(legacy));
        if (!cancelled) removeLegacyLocalOrder(storageKey);
      } else {
        setOrder([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [storageKey, field]);

  // Attach the shared coordinator for the canonical synced keys.
  useEffect(() => {
    if (!field || !storageKey) return;
    railOrderCoordinator.retain();
    railOrderCoordinator.attach(field, storageKey);
    return () => railOrderCoordinator.release();
  }, [field, storageKey]);

  const commit = useCallback(
    (next: string[]) => {
      if (field && storageKey) {
        railOrderCoordinator.commit(field, storageKey, next);
        return;
      }
      setOrder(next);
      if (!storageKey) return;
      void writePersonalization(storageKey, JSON.stringify(next));
    },
    [field, storageKey],
  );

  return [field ? syncedOrder : localOrder, commit] as const;
}
