/**
 * Unified work rail surfaces:
 *  - `UnifiedAgentWorkRail`: Agents perspective — ranked agent roots with
 *    their unified work items in a Tree.
 *  - `UnifiedTaskListRail`: flat cross-agent task/work-item perspective.
 *
 * Pure presentation + local expand state. Data, labels, avatar and all
 * actions are injected by the host.
 */
import { useEffect, useMemo, useState } from 'react';
import {
  DndContext, PointerSensor, closestCenter, useSensor, useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable';
import {
  Button, Dialog, Flex, Icon, IconButton, Menu, ScrollArea, Tree,
  type MenuEntry, type TreeNode,
} from '@peers-touch/ui';
import './unified-work-rail.css';
import { UnifiedWorkRow } from './UnifiedWorkRow';
import { SortableRailRow } from './SortableRailRow';
import { applyKeyOrder, flattenTopicTree, moveId } from './rail-order';
import { groupUnifiedWorkItemsByAgent } from './work-items';
import type {
  RenderAgentAvatar,
  UnifiedAgentNode,
  UnifiedWorkItem,
  UnifiedWorkRailTranslate,
} from './types';

/** Agent root row: identity + count + new-conversation/pin/menu column. */
function UnifiedAgentRootRow({
  agent, count, t, renderAgentAvatar, onOpenChat, onNewConversation, onOpenProfile, onDeleteAgent, onTogglePin,
}: {
  agent: UnifiedAgentNode;
  count: number;
  t: UnifiedWorkRailTranslate;
  renderAgentAvatar?: RenderAgentAvatar;
  onOpenChat?: (agentId: string) => void;
  onNewConversation?: (agentId: string) => void;
  onOpenProfile?: (agentId: string) => void;
  onDeleteAgent?: (agent: UnifiedAgentNode) => void;
  onTogglePin?: (agentId: string) => void;
}) {
  const [, setMenuOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // System-owned Peer is governance-fixed first; no disabled pin glyph.
  const pinControl = agent.systemOwned ? null : (
    <IconButton
      actionId={`agent.rail.pin.${agent.id}`}
      iconId="pin"
      iconSize={13}
      label={agent.pinned ? t('agent.agentRow.unpin') : t('agent.agentRow.pin')}
      aria-pressed={agent.pinned || undefined}
      emphasis="quiet"
      density="compact"
      className={`pa-agent-node__pin-btn${agent.pinned ? ' is-pinned' : ''}`}
      data-pt-agent-pin={agent.id}
      onActivate={() => onTogglePin?.(agent.id)}
    />
  );

  const actions: MenuEntry[] = [
    {
      id: `agent.row.profile.${agent.id}`,
      label: t('agent.common.profile'),
      iconId: 'user',
      onActivate: () => onOpenProfile?.(agent.id),
    },
    ...(agent.systemOwned
      ? []
      : [
        { id: `agent.row.delete-sep.${agent.id}`, kind: 'separator' as const, label: '' },
        {
          id: `agent.row.delete.${agent.id}`,
          label: t('agent.common.delete'),
          iconId: 'delete',
          tone: 'danger' as const,
          onActivate: () => setConfirmDelete(true),
        },
      ]),
  ];

  return (
    <>
      <span className="pa-agent-node ptc-unified-work-rail__agent-node" data-pt-agent-node={agent.id}>
        {renderAgentAvatar?.(agent, 20)}
        <button
          type="button"
          className="pa-agent-node__name pa-agent-node__name-btn"
          title={t('agent.agentRow.openChat')}
          aria-label={`${t('agent.agentRow.openChat')} · ${agent.name}`}
          onClick={event => { event.stopPropagation(); onOpenChat?.(agent.id); }}
        >
          {agent.name}
        </button>
        <span className="pa-agent-node__count" data-pt-agent-count>{count}</span>
        <span className="pa-agent-node__actions" onClick={event => event.stopPropagation()}>
          <span className="pa-agent-node__secondary">
            <IconButton
              actionId={`agent.rail.newConversation.${agent.id}`}
              iconId="message-square-plus"
              iconSize={14}
              label={t('agent.agentRow.newConversation')}
              emphasis="quiet"
              density="compact"
              className="pa-agent-node__new-chat"
              data-pt-agent-new-conversation
              onActivate={() => onNewConversation?.(agent.id)}
            />
            <Menu
              actions={actions}
              placement="bottom"
              label={t('agent.common.menu')}
              className="pa-row-menu pa-agent-row-menu"
              onOpenChange={setMenuOpen}
            >
              <IconButton
                actionId={`agent.rail.menu.${agent.id}`}
                iconId="more-horizontal"
                iconSize={15}
                label={t('agent.common.menu')}
                emphasis="quiet"
                density="compact"
                className="pa-agent-node__menu"
                data-pt-agent-menu
              />
            </Menu>
          </span>
          {pinControl}
        </span>
      </span>

      <Dialog
        open={confirmDelete}
        title={t('agent.roster.delete.title')}
        description={t('agent.roster.delete.content', { name: agent.name })}
        onDismiss={() => setConfirmDelete(false)}
        closeLabel={t('agent.common.cancel')}
        footer={(
          <Flex direction="row" gap={8} justify="flex-end">
            <Button actionId="agent.rail.delete.cancel" label={t('agent.common.cancel')}
              emphasis="quiet" onActivate={() => setConfirmDelete(false)} />
            <Button actionId={`agent.rail.delete.confirm.${agent.id}`} label={t('agent.common.delete')}
              tone="danger" emphasis="primary"
              onActivate={() => { onDeleteAgent?.(agent); setConfirmDelete(false); }} />
          </Flex>
        )}
      />
    </>
  );
}

export interface UnifiedAgentWorkRailProps {
  agents: readonly UnifiedAgentNode[];
  items: readonly UnifiedWorkItem[];
  t: UnifiedWorkRailTranslate;
  query?: string;
  manage?: boolean;
  selectedKeys?: ReadonlySet<string>;
  currentKey?: string;
  renderAgentAvatar?: RenderAgentAvatar;
  onToggleSelect?: (key: string) => void;
  onOpenItem?: (item: UnifiedWorkItem) => void;
  onArchiveItem?: (item: UnifiedWorkItem) => void;
  onDeleteItem?: (item: UnifiedWorkItem) => void;
  onOpenWorkspace?: (workspaceId: string) => void;
  onSelectAgent?: (agentId: string) => void;
  onNewConversation?: (agentId: string) => void;
  onOpenAgentProfile?: (agentId: string) => void;
  onDeleteAgent?: (agent: UnifiedAgentNode) => void;
  onTogglePin?: (agentId: string) => void;
  /** Commit a manual agent id order after a drag. */
  onReorderAgents?: (nextAgentIds: string[]) => void;
}

/** Agents perspective: ranked agent roots with their unified work items. */
export function UnifiedAgentWorkRail({
  agents, items, t, query = '', manage = false, selectedKeys, currentKey, renderAgentAvatar,
  onToggleSelect, onOpenItem, onArchiveItem, onDeleteItem, onOpenWorkspace,
  onSelectAgent, onNewConversation, onOpenAgentProfile, onDeleteAgent, onTogglePin,
  onReorderAgents,
}: UnifiedAgentWorkRailProps) {
  const searching = query.trim().length > 0;
  const agentDragEnabled = typeof onReorderAgents === 'function' && !manage;
  const agentSensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));
  const groups = useMemo(
    () => groupUnifiedWorkItemsByAgent(agents, items),
    [agents, items],
  );
  const visibleGroups = searching ? groups.filter(group => group.items.length > 0) : groups;
  const agentIds = useMemo(() => agents.map(agent => agent.id), [agents]);

  const [expanded, setExpanded] = useState<string[]>(() => agents.map(agent => `agent:${agent.id}`));
  useEffect(() => {
    setExpanded(previous => {
      const known = new Set(previous);
      const missing = agents.map(agent => `agent:${agent.id}`).filter(id => !known.has(id));
      return missing.length ? [...previous, ...missing] : previous;
    });
  }, [agents]);

  const effectiveExpanded = searching
    ? Array.from(new Set([...expanded, ...visibleGroups.map(group => `agent:${group.agent.id}`)]))
    : expanded;

  const handleAgentDragEnd = (event: DragEndEvent) => {
    if (!onReorderAgents || event.over == null) return;
    const active = String(event.active.id);
    const over = String(event.over.id);
    if (!agentIds.includes(active) || !agentIds.includes(over)) return;
    onReorderAgents(moveId(agentIds, active, over));
  };

  const nodes: TreeNode[] = visibleGroups.map(({ agent, items: groupItems }) => {
    const rootRow = (
      <UnifiedAgentRootRow
        agent={agent}
        count={groupItems.length}
        t={t}
        renderAgentAvatar={renderAgentAvatar}
        onOpenChat={onSelectAgent}
        onNewConversation={onNewConversation}
        onOpenProfile={onOpenAgentProfile}
        onDeleteAgent={onDeleteAgent}
        onTogglePin={onTogglePin}
      />
    );
    return {
      id: `agent:${agent.id}`,
      label: agentDragEnabled ? (
        <SortableRailRow id={agent.id} draggable={!agent.systemOwned} dragLabel={t('agent.agentRow.dragHandle')}>
          {rootRow}
        </SortableRailRow>
      ) : rootRow,
      children: groupItems.map(item => ({
      id: item.key,
      label: (
        <UnifiedWorkRow
          item={item}
          t={t}
          manage={manage}
          selected={selectedKeys?.has(item.key)}
          current={currentKey === item.key}
          showAgentIdentity={false}
          renderAgentAvatar={renderAgentAvatar}
          onToggleSelect={onToggleSelect}
          onOpen={onOpenItem}
          onArchive={onArchiveItem}
          onDelete={onDeleteItem}
          onOpenWorkspace={onOpenWorkspace}
        />
      ),
      })),
    };
  });

  const handleSelect = (nodeId: string) => {
    if (nodeId.startsWith('agent:')) {
      setExpanded(previous => previous.includes(nodeId)
        ? previous.filter(id => id !== nodeId)
        : [...previous, nodeId]);
    }
  };

  const isEmpty = agents.length === 0;
  const noMatches = !isEmpty && visibleGroups.length === 0;

  return (
    <div className="pa-work-tree pa-agent-list ptc-unified-work-rail" data-pt-agent-tree
      data-manage={manage ? 'true' : 'false'} data-searching={searching ? 'true' : 'false'}>
      <ScrollArea className="pa-work-tree__scroll" data-pt-work-tree-scroll>
        {isEmpty ? (
          <p className="pa-wt-empty">{t('agent.roster.search')}</p>
        ) : noMatches ? (
          <p className="pa-wt-empty">{t('agent.workTree.noResults')}</p>
        ) : (
          <DndContext sensors={agentSensors} collisionDetection={closestCenter} onDragEnd={handleAgentDragEnd}>
            <SortableContext items={agentIds} strategy={verticalListSortingStrategy}>
              <Tree
                className="pa-agent-tree"
                label={t('agent.nav.tabAgents')}
                nodes={nodes}
                expanded={effectiveExpanded}
                onExpandedChange={setExpanded}
                onSelect={handleSelect}
              />
            </SortableContext>
          </DndContext>
        )}
      </ScrollArea>
    </div>
  );
}

export interface UnifiedTaskListRailProps {
  items: readonly UnifiedWorkItem[];
  t: UnifiedWorkRailTranslate;
  query?: string;
  manage?: boolean;
  selectedKeys?: ReadonlySet<string>;
  currentKey?: string;
  renderAgentAvatar?: RenderAgentAvatar;
  onToggleSelect?: (key: string) => void;
  onOpen?: (item: UnifiedWorkItem) => void;
  onArchive?: (item: UnifiedWorkItem) => void;
  onDelete?: (item: UnifiedWorkItem) => void;
  onOpenWorkspace?: (workspaceId: string) => void;
  /** Persisted manual top-level key order (host-owned). */
  manualOrder?: readonly string[];
  /** Commit a new top-level key order after a drag. */
  onReorder?: (nextKeys: string[]) => void;
}

/** Flat 小派 perspective: one homogeneous cross-agent work-item list. */
export function UnifiedTaskListRail({
  items, t, query = '', manage = false, selectedKeys, currentKey, renderAgentAvatar,
  onToggleSelect, onOpen, onArchive, onDelete, onOpenWorkspace, manualOrder, onReorder,
}: UnifiedTaskListRailProps) {
  const [selectedId, setSelectedId] = useState<string | undefined>(currentKey);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => { setSelectedId(currentKey); }, [currentKey]);
  const searching = query.trim().length > 0;
  const dragEnabled = typeof onReorder === 'function' && !manage;
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));

  const orderedItems = useMemo(() => applyKeyOrder(items, manualOrder), [items, manualOrder]);
  const rows = useMemo(() => flattenTopicTree(orderedItems, collapsed), [orderedItems, collapsed]);
  const rootKeys = useMemo(
    () => rows.filter(row => row.depth === 0).map(row => row.item.key),
    [rows],
  );

  const handleDragEnd = (event: DragEndEvent) => {
    if (!onReorder || event.over == null) return;
    const active = String(event.active.id);
    const over = String(event.over.id);
    if (!rootKeys.includes(active) || !rootKeys.includes(over)) return;
    onReorder(moveId(rootKeys, active, over));
  };

  const toggleCollapse = (key: string) => {
    setCollapsed(previous => {
      const next = new Set(previous);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const nodes: TreeNode[] = useMemo(() => rows.map(({ item, depth, hasChildren, isChild }) => {
    const row = (
      <UnifiedWorkRow
        item={item}
        t={t}
        manage={manage}
        selected={selectedKeys?.has(item.key)}
        current={currentKey === item.key}
        renderAgentAvatar={renderAgentAvatar}
        onToggleSelect={onToggleSelect}
        onOpen={onOpen}
        onArchive={onArchive}
        onDelete={onDelete}
        onOpenWorkspace={onOpenWorkspace}
      />
    );
    const caret = hasChildren ? (
      <button
        type="button"
        className="pa-tree-caret"
        aria-label={collapsed.has(item.key) ? t('agent.workTree.expand') : t('agent.workTree.collapse')}
        aria-expanded={!collapsed.has(item.key)}
        data-pt-tree-caret={item.key}
        onClick={event => { event.stopPropagation(); toggleCollapse(item.key); }}
      >
        <Icon iconId={collapsed.has(item.key) ? 'chevron-right' : 'chevron-down'} size={12} />
      </button>
    ) : (
      <span className="pa-tree-caret pa-tree-caret--spacer" aria-hidden="true" />
    );
    const content = (
      <span className="pa-tree-row" style={{ paddingLeft: depth * 16 }} data-depth={depth} data-child={isChild || undefined}>
        {caret}
        {depth === 0 && dragEnabled ? (
          <SortableRailRow id={item.key} dragLabel={t('agent.workItem.dragHandle')}>
            {row}
          </SortableRailRow>
        ) : row}
      </span>
    );
    return { id: item.key, label: content };
  }), [rows, t, manage, selectedKeys, currentKey, renderAgentAvatar, onToggleSelect, onOpen,
    onArchive, onDelete, onOpenWorkspace, dragEnabled, collapsed]);

  return (
    <div className="pa-work-tree pa-task-list ptc-unified-work-rail" data-pt-task-list
      data-manage={manage ? 'true' : 'false'} data-searching={searching ? 'true' : 'false'}
      data-draggable={dragEnabled ? 'true' : 'false'}>
      <ScrollArea className="pa-work-tree__scroll" data-pt-work-tree-scroll>
        {items.length === 0 ? (
          <p className="pa-wt-empty">{searching ? t('agent.workTree.noResults') : t('agent.workTree.empty')}</p>
        ) : (
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
            <SortableContext items={rootKeys} strategy={verticalListSortingStrategy}>
              <Tree
                className="pa-task-tree"
                label={t('agent.nav.tabTasks')}
                nodes={nodes}
                selectedId={selectedId}
                onSelect={id => setSelectedId(id)}
              />
            </SortableContext>
          </DndContext>
        )}
      </ScrollArea>
    </div>
  );
}
