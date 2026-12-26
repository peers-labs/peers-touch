/**
 * Prototype adapter for the composite flat task/work-item rail. The canonical
 * implementation is `UnifiedTaskListRail` in `@peers-touch/ui-composite`.
 */
import { UnifiedTaskListRail, type UnifiedWorkItem } from '@peers-touch/ui-composite';
import { makeTranslate, usePrefs } from '../../prefs';
import type { Translate } from '../../prefs';
import type { WorkItem } from './work-item-model';

export interface TaskRailProps {
  /** Unified, already-filtered work items (tasks + conversations). */
  items: readonly WorkItem[];
  query?: string;
  manage?: boolean;
  selectedKeys?: ReadonlySet<string>;
  /** Key of the item open in the reading pane (orientation anchor). */
  currentKey?: string;
  onToggleSelect?: (key: string) => void;
  onOpen?: (item: WorkItem) => void;
  onArchive?: (item: WorkItem) => void;
  onDelete?: (item: WorkItem) => void;
  onOpenWorkspace?: (workspaceId: string) => void;
}

/**
 * Flat 小派 perspective: one homogeneous, cross-agent work-item list.
 * Default rows are calm and click-to-open; checkboxes only appear in manage
 * mode (driven by the parent's selection set + batch action bar).
 */
export function TaskListRail({
  items, query, manage, selectedKeys, currentKey,
  onToggleSelect, onOpen, onArchive, onDelete, onOpenWorkspace,
}: TaskRailProps) {
  const prefs = usePrefs();
  const t = makeTranslate(prefs.locale);
  const compositeT = (key: string, vars?: Record<string, string | number>) =>
    t(key as Parameters<Translate>[0], vars);

  return (
    <UnifiedTaskListRail
      items={items as readonly UnifiedWorkItem[]}
      t={compositeT}
      query={query}
      manage={manage}
      selectedKeys={selectedKeys}
      currentKey={currentKey}
      onToggleSelect={onToggleSelect}
      onOpen={onOpen ? item => onOpen(item as WorkItem) : undefined}
      onArchive={onArchive ? item => onArchive(item as WorkItem) : undefined}
      onDelete={onDelete ? item => onDelete(item as WorkItem) : undefined}
      onOpenWorkspace={onOpenWorkspace}
    />
  );
}

export type { Translate };
