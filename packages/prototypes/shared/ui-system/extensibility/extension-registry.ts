/**
 * Framework-agnostic Extension Point registry (UEA C2).
 *
 * One process-wide inventory of {@link ContributionDescriptor}s keyed by
 * extension point. It is the frontend counterpart of the Rust install kernel:
 * installing/enabling a plugin registers its contributions; uninstalling or
 * disabling removes them. UI arrays (rail/settings/command menu) read from here
 * instead of keeping private hardcoded lists.
 *
 * The store is intentionally subscribable but React-free; bind it with
 * `useSyncExternalStore` in the host UI layer (Desktop/Mobile each own their
 * React binding so they never share a React copy).
 */

import {
  type ContributionDescriptor,
  type ContributionInput,
  type ContributionListener,
  type ExtensionPointDescriptor,
  type ExtensionPointId,
} from './types';

export interface RegisterResult {
  /** Disposer removing exactly this contribution. */
  dispose: () => void;
  contribution: ContributionDescriptor;
}

function normalize<TPayload>(input: ContributionInput<TPayload>): ContributionDescriptor<TPayload> {
  if (!input.id || !input.ep || !input.pluginId) {
    throw new Error('extension contribution requires id, ep and pluginId');
  }
  return { enabled: true, ...input } as ContributionDescriptor<TPayload>;
}

/**
 * Deterministic ordering: explicit order, then plugin id, then contribution id.
 * Pinning/favourites are user state and are applied by the renderer, not here.
 */
export function compareContributions(
  a: ContributionDescriptor,
  b: ContributionDescriptor,
): number {
  if (a.order !== b.order) return a.order - b.order;
  if (a.pluginId !== b.pluginId) return a.pluginId < b.pluginId ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export class ExtensionRegistry {
  private readonly points = new Map<ExtensionPointId, ExtensionPointDescriptor>();
  private readonly contributions = new Map<string, ContributionDescriptor>();
  private readonly listeners = new Set<ContributionListener>();
  private snapshotCache: ContributionDescriptor[] | null = null;

  /** Declare an extension point contract. Idempotent. */
  definePoint(descriptor: ExtensionPointDescriptor): void {
    this.points.set(descriptor.id, descriptor);
    this.emit();
  }

  getPoint(id: ExtensionPointId): ExtensionPointDescriptor | undefined {
    return this.points.get(id);
  }

  /**
   * Register a contribution. Re-registering the same id replaces it (used by
   * upgrades/re-enable). Returns a disposer.
   */
  register<TPayload = unknown>(input: ContributionInput<TPayload>): RegisterResult {
    const contribution = normalize(input);
    const existing = this.contributions.get(contribution.id);
    if (existing && existing.pluginId !== contribution.pluginId) {
      throw new Error(
        `contribution id ${contribution.id} is owned by ${existing.pluginId}; cannot overwrite with ${contribution.pluginId}`,
      );
    }
    this.contributions.set(contribution.id, contribution as ContributionDescriptor);
    this.emit();
    return {
      contribution,
      dispose: () => this.unregister(contribution.id),
    };
  }

  /** Remove one contribution by id. Returns whether it existed. */
  unregister(id: string): boolean {
    if (!this.contributions.delete(id)) return false;
    this.emit();
    return true;
  }

  /** Remove every contribution owned by a plugin (uninstall symmetry). */
  unregisterPlugin(pluginId: string): number {
    let removed = 0;
    for (const [id, contribution] of this.contributions) {
      if (contribution.pluginId === pluginId) {
        this.contributions.delete(id);
        removed += 1;
      }
    }
    if (removed > 0) this.emit();
    return removed;
  }

  /** Enable/disable one contribution without removing it. */
  setEnabled(id: string, enabled: boolean): boolean {
    const contribution = this.contributions.get(id);
    if (!contribution) return false;
    if (contribution.enabled === enabled) return true;
    this.contributions.set(id, { ...contribution, enabled });
    this.emit();
    return true;
  }

  get(id: string): ContributionDescriptor | undefined {
    return this.contributions.get(id);
  }

  /** All contributions for an EP, ordered; disabled ones excluded by default. */
  list(ep: ExtensionPointId, options: { includeDisabled?: boolean } = {}): ContributionDescriptor[] {
    return this.snapshot()
      .filter((c) => c.ep === ep)
      .filter((c) => options.includeDisabled || c.enabled)
      .sort(compareContributions);
  }

  /** All registered contributions (diagnostics / catalog projection). */
  all(): ContributionDescriptor[] {
    return this.snapshot();
  }

  /** Number of contributions, optionally scoped to a plugin. */
  size(pluginId?: string): number {
    if (!pluginId) return this.contributions.size;
    return [...this.contributions.values()].filter((c) => c.pluginId === pluginId).length;
  }

  clear(): void {
    if (this.contributions.size === 0) return;
    this.contributions.clear();
    this.emit();
  }

  subscribe(listener: ContributionListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Cached immutable snapshot for useSyncExternalStore. */
  getSnapshot(): ContributionDescriptor[] {
    return this.snapshot();
  }

  private snapshot(): ContributionDescriptor[] {
    if (!this.snapshotCache) {
      this.snapshotCache = [...this.contributions.values()];
    }
    return this.snapshotCache;
  }

  private emit(): void {
    this.snapshotCache = null;
    for (const listener of this.listeners) listener();
  }
}

/** Process-wide singleton used by the host composition root. */
export const globalExtensionRegistry = new ExtensionRegistry();
