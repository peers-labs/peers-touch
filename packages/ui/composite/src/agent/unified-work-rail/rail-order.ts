/**
 * Pure ordering + parent/child tree helpers for the unified work rail.
 *
 * These are framework-agnostic so the drag reducer and tree flattening are
 * unit-testable without React or a DOM. The host owns persistence (local
 * preference today; a server order column can replace it later).
 */

/** Move one id to the position of another within an ordered id list. */
export function moveId(ids: readonly string[], activeId: string, overId: string): string[] {
  if (activeId === overId) return [...ids];
  const from = ids.indexOf(activeId);
  const to = ids.indexOf(overId);
  if (from < 0 || to < 0) return [...ids];
  const next = [...ids];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}

/**
 * Apply a host-persisted manual key order to items. Keys absent from the
 * manual order (new items) keep their canonical relative order and are appended
 * after the ordered known keys. Never mutates input.
 */
export function applyKeyOrder<T extends { key: string }>(
  items: readonly T[],
  manualOrder: readonly string[] | undefined,
): T[] {
  if (!manualOrder || manualOrder.length === 0) return [...items];
  const rank = new Map(manualOrder.map((key, index) => [key, index]));
  const known: T[] = [];
  const rest: T[] = [];
  for (const item of items) {
    if (rank.has(item.key)) known.push(item);
    else rest.push(item);
  }
  known.sort((a, b) => (rank.get(a.key) ?? 0) - (rank.get(b.key) ?? 0));
  return [...known, ...rest];
}

/**
 * Merge a manual agent id order ahead of the canonical ranked order.
 * System-owned agents (e.g. the governance-fixed Peer) always remain first and
 * are never displaced by a manual order.
 */
export function applyAgentOrder<T extends { id: string; systemOwned?: boolean }>(
  agents: readonly T[],
  manualOrder: readonly string[] | undefined,
): T[] {
  const system = agents.filter(agent => agent.systemOwned);
  const others = agents.filter(agent => !agent.systemOwned);
  if (!manualOrder || manualOrder.length === 0) return [...system, ...others];
  const rank = new Map(manualOrder.map((id, index) => [id, index]));
  const known: T[] = [];
  const rest: T[] = [];
  for (const agent of others) {
    if (rank.has(agent.id)) known.push(agent);
    else rest.push(agent);
  }
  known.sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0));
  return [...system, ...known, ...rest];
}

export interface TreeDisplayRow<T> {
  item: T;
  /** Nesting depth; top-level rows are 0. */
  depth: number;
  /** True for a topic that owns at least one visible child topic. */
  hasChildren: boolean;
  /** True when this row is a delegated child topic. */
  isChild: boolean;
}

interface Parentable {
  key: string;
  parentId?: string;
}

/**
 * Flatten parent/child topics into display rows (DFS). Child topics are placed
 * immediately after their parent and indented. Tasks and orphan topics remain
 * top-level. `collapsedParentKeys` hides descendants of collapsed parents.
 * Input order is preserved for sibling ordering.
 */
export function flattenTopicTree<T extends Parentable>(
  items: readonly T[],
  collapsedParentKeys: ReadonlySet<string> = new Set(),
): TreeDisplayRow<T>[] {
  const byKey = new Map(items.map(item => [item.key, item]));
  const childrenByParent = new Map<string, T[]>();
  const roots: T[] = [];
  for (const item of items) {
    const parentKey = item.parentId ? `topic:${item.parentId}` : '';
    const parent = parentKey ? byKey.get(parentKey) : undefined;
    if (parent) {
      const list = childrenByParent.get(parent.key) ?? [];
      list.push(item);
      childrenByParent.set(parent.key, list);
    } else {
      roots.push(item);
    }
  }

  const rows: TreeDisplayRow<T>[] = [];
  const walk = (item: T, depth: number, isChild: boolean) => {
    const children = childrenByParent.get(item.key) ?? [];
    rows.push({ item, depth, hasChildren: children.length > 0, isChild });
    if (children.length > 0 && !collapsedParentKeys.has(item.key)) {
      for (const child of children) walk(child, depth + 1, true);
    }
  };
  for (const root of roots) walk(root, 0, false);
  return rows;
}
