/**
 * Prototype adapter for the promoted unified-work-row material.
 *
 * The canonical implementation now lives in `@peers-touch/ui-composite`
 * (`UnifiedWorkRow` / `UnifiedWorkHoverCard` / `UnifiedManageBar` /
 * `UnifiedArchiveDialog`). This file only bridges the prototype translator
 * type and injects the prototype `AgentMark` avatar; it owns no row markup or
 * geometry. Production Desktop imports the composite symbols directly.
 */
import {
  UnifiedArchiveDialog,
  UnifiedManageBar,
  UnifiedWorkHoverCard,
  UnifiedWorkRow,
  type RenderAgentAvatar,
  type UnifiedWorkItem,
  type UnifiedWorkRailTranslate,
} from '@peers-touch/ui-composite';
import { AgentMark } from '../AgentMark';
import type { Translate } from '../../prefs';
import type { AgentRecord } from '../types';
import type { WorkItem } from './work-item-model';

/** Bridge the prototype's strongly-keyed translator to the composite one. */
function toCompositeT(t: Translate): UnifiedWorkRailTranslate {
  return (key, vars) => t(key as Parameters<Translate>[0], vars);
}

const renderAgentAvatar: RenderAgentAvatar = (agent, size) => (
  <AgentMark agent={agent as unknown as AgentRecord} size={size} />
);

export function WorkItemHoverCard(props: {
  item: WorkItem;
  t: Translate;
  showAgent?: boolean;
}) {
  return (
    <UnifiedWorkHoverCard
      item={props.item as UnifiedWorkItem}
      t={toCompositeT(props.t)}
      showAgent={props.showAgent}
      renderAgentAvatar={renderAgentAvatar}
    />
  );
}

export interface WorkItemRowProps {
  item: WorkItem;
  t: Translate;
  manage?: boolean;
  selected?: boolean;
  current?: boolean;
  showAgentIdentity?: boolean;
  onToggleSelect?: (key: string) => void;
  onOpen?: (item: WorkItem) => void;
  onArchive?: (item: WorkItem) => void;
  onDelete?: (item: WorkItem) => void;
  onOpenWorkspace?: (workspaceId: string) => void;
}

export function WorkItemRow({
  item, t, manage, selected, current, showAgentIdentity,
  onToggleSelect, onOpen, onArchive, onDelete, onOpenWorkspace,
}: WorkItemRowProps) {
  return (
    <UnifiedWorkRow
      item={item as UnifiedWorkItem}
      t={toCompositeT(t)}
      manage={manage}
      selected={selected}
      current={current}
      showAgentIdentity={showAgentIdentity}
      renderAgentAvatar={renderAgentAvatar}
      onToggleSelect={onToggleSelect}
      onOpen={onOpen ? (value) => onOpen(value as WorkItem) : undefined}
      onArchive={onArchive ? (value) => onArchive(value as WorkItem) : undefined}
      onDelete={onDelete ? (value) => onDelete(value as WorkItem) : undefined}
      onOpenWorkspace={onOpenWorkspace}
    />
  );
}

export function ManageActionBar({
  count, t, onArchive, onDelete,
}: {
  count: number;
  t: Translate;
  onArchive: () => void;
  onDelete: () => void;
}) {
  return (
    <UnifiedManageBar
      count={count}
      t={toCompositeT(t)}
      onArchive={onArchive}
      onDelete={onDelete}
    />
  );
}

export function ArchiveDialog({
  open, items, t, onClose, onRestore, onPurge,
}: {
  open: boolean;
  items: readonly WorkItem[];
  t: Translate;
  onClose: () => void;
  onRestore: (item: WorkItem) => void;
  onPurge: (item: WorkItem) => void;
}) {
  return (
    <UnifiedArchiveDialog
      open={open}
      items={items as readonly UnifiedWorkItem[]}
      t={toCompositeT(t)}
      onClose={onClose}
      onRestore={item => onRestore(item as WorkItem)}
      onPurge={item => onPurge(item as WorkItem)}
    />
  );
}
