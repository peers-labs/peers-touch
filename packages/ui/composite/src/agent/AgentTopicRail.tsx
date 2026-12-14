/**
 * TopicRail — the sibling Topic rail between the Agent roster and the
 * dominant conversation rail.
 *
 * Behavior parity with the production AgentSidebar/TopicRail:
 *  - no duplicated Agent-name/action header above the topic list;
 *  - on-demand title search uses the roster's shared search-row geometry;
 *  - one fixed top toolbar owns count, creation, search and batch organization;
 *  - only the collapse control stays at the bottom;
 *  - pinned topics precede quiet date groups (today / yesterday / this week
 *    / this month / older month);
 *  - each row exposes pin / rename / delete through an overflow Menu and
 *    context menu; rename is an inline TextField with Enter/Esc semantics;
 *  - 48px collapsed form keeps new-topic and a count-bearing topics entry;
 *  - fullWidth renders inside the ultra-narrow Drawer without its own dock.
 */
import { useMemo, useRef, useState } from 'react';
import {
  Button, Checkbox, Dialog, Empty, Flex, Icon, IconButton, Menu, ScrollArea,
  Text, TextField,
} from '@peers-touch/ui';
import './agent-topic-rail.css';

export interface AgentTopicRailRow {
  id: string;
  title: string;
  pinned?: boolean;
  createdAt: string;
  sortOrder?: string;
}
type TopicRecord = AgentTopicRailRow;
type Translate = (key: string, vars?: Record<string, string | number>) => string;

export interface AgentTopicPlacement {
  id: string;
  sortOrder?: string;
  createdAt: number;
}

export type CompareAgentTopicPlacement = (
  a: AgentTopicPlacement,
  b: AgentTopicPlacement,
) => number;

export interface AgentTopicRailProps {
  topicCount: number;
  t: Translate;
  comparePlacement: CompareAgentTopicPlacement;
  syncingLabel?: string;
  errorLabel?: string;
  onRetry?: () => void;
  topics: readonly TopicRecord[];
  selectedTopicId: string | null;
  collapsed: boolean;
  fullWidth?: boolean;
  onToggle: () => void;
  onSelect: (id: string) => void;
  onNewTopic: () => void;
  onRename: (id: string, title: string) => void | Promise<void>;
  onPin: (id: string, pinned: boolean) => void | Promise<void>;
  onDelete: (ids: readonly string[]) => void | Promise<void>;
}

interface DateGroup {
  key: string;
  label: string;
  items: TopicRecord[];
}

const DAY_MS = 86_400_000;

function groupByDate(topics: readonly TopicRecord[], t: Translate): DateGroup[] {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const yesterday = new Date(today.getTime() - DAY_MS);
  const weekAgo = new Date(today.getTime() - 7 * DAY_MS);
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const buckets = new Map<string, TopicRecord[]>();

  const put = (key: string, topic: TopicRecord) => {
    buckets.set(key, [...(buckets.get(key) ?? []), topic]);
  };

  topics.forEach((topic) => {
      const date = new Date(topic.createdAt);
      if (date >= today) put('today', topic);
      else if (date >= yesterday) put('yesterday', topic);
      else if (date >= weekAgo) put('week', topic);
      else if (date >= monthStart) put('month', topic);
      else put(`${date.getFullYear()}-${date.getMonth()}`, topic);
    });

  const labels: Record<string, string> = {
    today: t('agent.date.today'),
    yesterday: t('agent.date.yesterday'),
    week: t('agent.date.week'),
    month: t('agent.date.month'),
  };

  return [...buckets.entries()].map(([key, items]) => ({
    key,
    label: labels[key] ?? key,
    items,
  }));
}

export function AgentTopicRail({
  topicCount, topics, selectedTopicId, collapsed, fullWidth = false, onToggle,
  onSelect, onNewTopic, onRename, onPin, onDelete, t, comparePlacement,
  syncingLabel, errorLabel, onRetry,
}: AgentTopicRailProps) {
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<readonly string[]>([]);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const renameSettled = useRef(false);
  const renameEpoch = useRef(0);
  const renameValueRef = useRef(renameValue);
  renameValueRef.current = renameValue;
  const [pendingDelete, setPendingDelete] = useState<readonly string[] | null>(null);
  const deleteEpoch = useRef(0);
  const [deleting, setDeleting] = useState(false);
  const [operationError, setOperationError] = useState('');
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());

  const filtered = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    return [...(q ? topics.filter(item => item.title.toLocaleLowerCase().includes(q)) : topics)]
      .sort((a, b) => comparePlacement(
        { id: a.id, sortOrder: a.sortOrder, createdAt: Date.parse(a.createdAt) || 0 },
        { id: b.id, sortOrder: b.sortOrder, createdAt: Date.parse(b.createdAt) || 0 },
      ));
  }, [topics, query, comparePlacement]);

  const pinned = filtered.filter(item => item.pinned);
  const groups = useMemo(
    () => {
      const unpinned = filtered.filter(item => !item.pinned);
      // Date buckets cannot surround a persisted order: they would move
      // separated members next to each other and override that order.
      return topics.some(item => !item.pinned && item.sortOrder)
        ? [{ key: 'ordered', label: '', items: unpinned }]
        : groupByDate(unpinned, t);
    },
    [filtered, topics, t],
  );

  const exitSelection = () => {
    setSelectionMode(false);
    setSelectedIds([]);
  };

  const toggleSelected = (id: string) => {
    setSelectedIds(previous =>
      previous.includes(id) ? previous.filter(item => item !== id) : [...previous, id]);
  };

  // Select-all acts on the currently visible (search-filtered) topics,
  // including rows inside collapsed groups; selections outside that scope are
  // preserved on uncheck.
  const selectableIds = useMemo(() => filtered.map(item => item.id), [filtered]);
  const allSelected = selectableIds.length > 0
    && selectableIds.every(id => selectedIds.includes(id));
  const someSelected = !allSelected && selectableIds.some(id => selectedIds.includes(id));

  const toggleSelectAll = (checked: boolean) => {
    setSelectedIds(previous => (checked
      ? Array.from(new Set([...previous, ...selectableIds]))
      : previous.filter(id => !selectableIds.includes(id))));
  };

  const startRename = (topic: TopicRecord) => {
    renameEpoch.current++;
    setOperationError('');
    renameSettled.current = false;
    setRenamingId(topic.id);
    setRenameValue(topic.title);
  };

  const commitRename = async () => {
    if (renameSettled.current) return;
    renameSettled.current = true;
    const value = renameValue.trim();
    const epoch = renameEpoch.current;
    if (!renamingId || !value) { setRenamingId(null); return; }
    setOperationError('');
    try {
      await onRename(renamingId, value);
      if (epoch !== renameEpoch.current) return;
      if (renameValueRef.current.trim() === value) setRenamingId(null);
      else renameSettled.current = false;
    } catch (error) {
      if (epoch !== renameEpoch.current) return;
      renameSettled.current = false;
      setOperationError(error instanceof Error ? error.message : String(error));
    }
  };
  const cancelRename = () => {
    renameEpoch.current++;
    setOperationError('');
    renameSettled.current = true;
    setRenamingId(null);
  };

  const confirmDelete = (ids: readonly string[]) => {
    if (ids.length === 0) return;
    deleteEpoch.current++;
    setDeleting(false);
    setOperationError('');
    setPendingDelete(ids);
  };
  const dismissDelete = () => {
    deleteEpoch.current++;
    setDeleting(false);
    setPendingDelete(null);
    setOperationError('');
  };
  const remove = async () => {
    if (!pendingDelete || deleting) return;
    const epoch = deleteEpoch.current;
    setDeleting(true);
    setOperationError('');
    try {
      await onDelete(pendingDelete);
      if (epoch !== deleteEpoch.current) return;
      exitSelection();
      setPendingDelete(null);
    } catch (error) {
      if (epoch !== deleteEpoch.current) return;
      setOperationError(error instanceof Error ? error.message : String(error));
    } finally {
      if (epoch === deleteEpoch.current) setDeleting(false);
    }
  };
  const pin = async (id: string, pinned: boolean) => {
    setOperationError('');
    try { await onPin(id, pinned); }
    catch (error) { setOperationError(error instanceof Error ? error.message : String(error)); }
  };

  if (collapsed) {
    return (
      <Flex
        direction="column"
        align="center"
        className="ptc-agent-topic-rail ptc-agent-topic-rail--collapsed"
        width={48}
        aria-label={t('agent.topic.title')}
        data-pt-topic-rail="collapsed"
      >
        <IconButton
          actionId="agent.topic.create"
          iconId="message-square-plus"
          iconSize={16}
          label={t('agent.topic.new')}
          emphasis="quiet"
          onActivate={onNewTopic}
        />
        <IconButton
          actionId="agent.topic.expand"
          iconId="hash"
          iconSize={16}
          label={t('agent.topic.count', { count: topicCount })}
          emphasis="quiet"
          onActivate={onToggle}
        />
        <Text tone="muted" className="ptc-agent-topic-count">{topicCount}</Text>
        {!fullWidth && (
          <IconButton
            actionId="agent.topic.expand-bottom"
            iconId="panel-left-open"
            iconSize={15}
            label={t('agent.common.expand')}
            emphasis="quiet"
            density="compact"
            className="ptc-agent-topic-toggle"
            onActivate={onToggle}
          />
        )}
      </Flex>
    );
  }

  return (
    <Flex
      direction="column"
      className={`ptc-agent-topic-rail pa-topics${fullWidth ? ' ptc-agent-topic-rail--embedded' : ''}`}
      width={fullWidth ? undefined : 238}
      style={fullWidth ? { flex: 1, width: '100%' } : undefined}
      aria-label={t('agent.topic.title')}
      data-pt-topic-rail="expanded"
    >
      {/* List actions belong above their topics. Search and batch selection
          use the same reserved header rather than moving the action rail. */}
      {(!searchOpen || selectionMode) && (
        <Flex direction="row" align="center" gap={selectionMode ? 4 : 6}
          className={`ptc-agent-topic-head pa-topics__toolbar${selectionMode ? '' : ' pa-topics__toolbar--heading'}`}>
          {selectionMode ? (
            <>
              <Checkbox
                className="pa-topics__select-all"
                checked={allSelected}
                indeterminate={someSelected}
                disabled={selectableIds.length === 0}
                aria-label={t('agent.topic.batch.selectAll')}
                data-pt-topic-select-all
                onCheckedChange={toggleSelectAll}
              >
                <span className="pa-topics__select-all-label">{t('agent.topic.batch.selectAll')}</span>
              </Checkbox>
              <Text tone="muted" className="pa-topics__selected-count">{selectedIds.length}</Text>
              <span className="pa-topics__bar-spacer" />
              <IconButton
                actionId="agent.topic.batch-delete"
                iconId="delete"
                iconSize={14}
                label={t('agent.topic.batch.deleteSelected')}
                emphasis="quiet"
                density="compact"
                availability={selectedIds.length === 0
                  ? { kind: 'disabled', reason: t('agent.topic.batch.empty') }
                  : undefined}
                onActivate={() => confirmDelete(selectedIds)}
              />
              <IconButton
                actionId="agent.topic.batch-cancel"
                iconId="close"
                iconSize={14}
                label={t('agent.common.cancel')}
                emphasis="quiet"
                density="compact"
                onActivate={exitSelection}
              />
            </>
          ) : (
            <>
              <strong className="pa-topics__title">
                {t('agent.topic.title')}
                <span className="pa-topics__count-inline">{topics.length}</span>
              </strong>
              <span className="pa-topics__bar-spacer" />
              <span className="pa-topics__tools">
                <IconButton
                  actionId="agent.topic.create"
                  iconId="message-square-plus"
                  iconSize={15}
                  label={t('agent.topic.new')}
                  emphasis="quiet"
                  density="compact"
                  onActivate={onNewTopic}
                />
                <IconButton
                  actionId="agent.topic.batch-select"
                  iconId="list-checks"
                  iconSize={15}
                  label={t('agent.topic.batch.select')}
                  emphasis="quiet"
                  density="compact"
                  onActivate={() => setSelectionMode(true)}
                />
                <IconButton
                  actionId="agent.topic.search-open"
                  iconId="search"
                  iconSize={15}
                  label={t('agent.topic.search')}
                  emphasis="quiet"
                  density="compact"
                  onActivate={() => setSearchOpen(true)}
                />
                {/* Filtering is a reserved affordance: it stays visible with a
                    concrete reason, but never dispatches a filter. */}
                <span className="pa-topics__tool-reserved" title={t('agent.topic.filterReserved')}>
                  <IconButton
                    actionId="agent.topic.filter-reserved"
                    iconId="sliders-horizontal"
                    iconSize={15}
                    label={t('agent.topic.filterReserved')}
                    emphasis="quiet"
                    density="compact"
                    availability={{ kind: 'disabled', reason: t('agent.topic.filterReserved') }}
                  />
                </span>
                <IconButton
                  actionId="agent.topic.collapse-header"
                  iconId="panel-left-close"
                  iconSize={15}
                  label={t('agent.common.collapse')}
                  emphasis="quiet"
                  density="compact"
                  onActivate={onToggle}
                />
              </span>
            </>
          )}
        </Flex>
      )}
      {searchOpen && !selectionMode && (
        <Flex direction="row" align="center" className="ptc-agent-topic-head pa-topics__search-row">
          <span className="ptc-agent-topic-search">
            <TextField
              appearance="search"
              density="compact"
              clearable
              autoFocus
              frameClassName="ptc-agent-topic-search-frame"
              className="ptc-agent-topic-search-input"
              leading={<Icon iconId="search" size={15} />}
              aria-label={t('agent.topic.search')}
              placeholder={t('agent.topic.search')}
              value={query}
              onClear={() => setQuery('')}
              onValueChange={setQuery}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.stopPropagation();
                  setQuery('');
                  setSearchOpen(false);
                }
              }}
            />
          </span>
          <IconButton
            actionId="agent.topic.batch-select"
            iconId="list-checks"
            iconSize={15}
            label={t('agent.topic.batch.select')}
            emphasis="quiet"
            density="compact"
            onActivate={() => setSelectionMode(true)}
          />
          <IconButton
            actionId="agent.topic.search-cancel"
            iconId="close"
            iconSize={15}
            label={t('agent.common.cancel')}
            emphasis="quiet"
            density="compact"
            onActivate={() => {
              setQuery('');
              setSearchOpen(false);
            }}
          />
        </Flex>
      )}

      <ScrollArea className="ptc-agent-topic-list" data-pt-agent-topic-list>
        {operationError && !pendingDelete && <Text tone="danger" role="alert">{operationError}</Text>}
        {syncingLabel && <Text tone="secondary" role="status">{syncingLabel}</Text>}
        {errorLabel && <Button label={errorLabel} emphasis="quiet" tone="danger"
          actionId="agent.topic.retry" onActivate={onRetry} />}
        {filtered.length === 0
          ? <Empty description={t('agent.topic.empty')} />
          : (
            <>
              {pinned.length > 0 && (
                <TopicGroup label={t('agent.common.pinned')} topics={pinned}
                  collapsed={false} onToggleGroup={() => undefined}
                  t={t} selectionMode={selectionMode} selectedIds={selectedIds}
                  selectedTopicId={selectedTopicId} renamingId={renamingId}
                  renameValue={renameValue}
                  onSelect={onSelect} onToggleSelected={toggleSelected}
                  onStartRename={startRename} setRenameValue={setRenameValue}
                  onCommitRename={commitRename} onCancelRename={cancelRename} onPin={pin}
                  onRequestDelete={confirmDelete} />
              )}
              {groups.map(group => (
                <TopicGroup key={group.key} label={group.label} topics={group.items}
                  collapsed={collapsedGroups.has(group.key)}
                  onToggleGroup={() => setCollapsedGroups(previous => {
                    const next = new Set(previous);
                    if (next.has(group.key)) next.delete(group.key);
                    else next.add(group.key);
                    return next;
                  })}
                  t={t} selectionMode={selectionMode} selectedIds={selectedIds}
                  selectedTopicId={selectedTopicId} renamingId={renamingId}
                  renameValue={renameValue}
                  onSelect={onSelect} onToggleSelected={toggleSelected}
                  onStartRename={startRename} setRenameValue={setRenameValue}
                  onCommitRename={commitRename} onCancelRename={cancelRename} onPin={pin}
                  onRequestDelete={confirmDelete} />
              ))}
            </>
          )}
      </ScrollArea>

      {!fullWidth && (
        <IconButton
          actionId="agent.topic.collapse"
          iconId="panel-left-close"
          iconSize={15}
          label={t('agent.common.collapse')}
          emphasis="quiet"
          density="compact"
          className="ptc-agent-topic-toggle"
          onActivate={onToggle}
        />
      )}

      <Dialog
        open={pendingDelete !== null}
        title={t('agent.topic.delete.title', { count: pendingDelete?.length ?? 0 })}
        description={t('agent.topic.delete.content')}
        onDismiss={dismissDelete}
        closeLabel={t('agent.common.cancel')}
        footer={(
          <Flex direction="row" gap={8} justify="flex-end">
            {operationError && <Text tone="danger" role="alert">{operationError}</Text>}
            <Button
              actionId="agent.topic.delete.cancel"
              label={t('agent.common.cancel')}
              emphasis="quiet"
              onActivate={dismissDelete}
            />
            <Button
              actionId="agent.topic.delete.confirm"
              label={t('agent.common.delete')}
              tone="danger"
              emphasis="primary"
              aria-busy={deleting}
              availability={deleting ? { kind: 'disabled', reason: t('agent.topic.batch.deleteSelected') } : undefined}
              onActivate={remove}
            />
          </Flex>
        )}
      />
    </Flex>
  );
}

function TopicGroup({
  label, topics, collapsed, onToggleGroup, t, selectionMode, selectedIds,
  selectedTopicId, renamingId, renameValue, onSelect, onToggleSelected,
  onStartRename, setRenameValue, onCommitRename, onCancelRename, onPin, onRequestDelete,
}: {
  label: string;
  topics: readonly TopicRecord[];
  collapsed: boolean;
  onToggleGroup: () => void;
  t: Translate;
  selectionMode: boolean;
  selectedIds: readonly string[];
  selectedTopicId: string | null;
  renamingId: string | null;
  renameValue: string;
  onSelect: (id: string) => void;
  onToggleSelected: (id: string) => void;
  onStartRename: (topic: TopicRecord) => void;
  setRenameValue: (value: string) => void;
  onCommitRename: () => void;
  onCancelRename: () => void;
  onPin: (id: string, pinned: boolean) => void;
  onRequestDelete: (ids: readonly string[]) => void;
}) {
  return (
    <section className="pa-date-group">
      {label && <Button
        actionId={`agent.topic.group.${label}`}
        emphasis="quiet"
        fullWidth
        contentAlign="start"
        className="pa-date-group__head"
        aria-expanded={!collapsed}
        onActivate={onToggleGroup}
      >
        <Icon
          iconId="chevron-right"
          size={12}
          className="pa-date-group__chevron"
          data-collapsed={collapsed || undefined}
        />
        <Text tone="secondary" className="pa-date-group__label">{label}</Text>
      </Button>}
      {!collapsed && topics.map(topic => (
        <TopicRow
          key={topic.id}
          topic={topic}
          t={t}
          active={topic.id === selectedTopicId}
          selectionMode={selectionMode}
          selected={selectedIds.includes(topic.id)}
          renaming={renamingId === topic.id}
          renameValue={renameValue}
          onSelect={() => (selectionMode ? onToggleSelected(topic.id) : onSelect(topic.id))}
          onToggleSelected={() => onToggleSelected(topic.id)}
          onStartRename={() => onStartRename(topic)}
          setRenameValue={setRenameValue}
          onCommitRename={onCommitRename}
          onCancelRename={onCancelRename}
          onPin={() => onPin(topic.id, !topic.pinned)}
          onRequestDelete={() => onRequestDelete([topic.id])}
        />
      ))}
    </section>
  );
}

function TopicRow({
  topic, t, active, selectionMode, selected, renaming, renameValue,
  onSelect, onToggleSelected, onStartRename, setRenameValue, onCommitRename, onCancelRename,
  onPin, onRequestDelete,
}: {
  topic: TopicRecord;
  t: Translate;
  active: boolean;
  selectionMode: boolean;
  selected: boolean;
  renaming: boolean;
  renameValue: string;
  onSelect: () => void;
  onToggleSelected: () => void;
  onStartRename: (topic: TopicRecord) => void;
  setRenameValue: (value: string) => void;
  onCommitRename: () => void;
  onCancelRename: () => void;
  onPin: () => void;
  onRequestDelete: () => void;
}) {
  const menuActions = [
    {
      id: `agent.topic.pin.${topic.id}`,
      label: topic.pinned ? t('agent.topic.unpin') : t('agent.topic.pin'),
      iconId: 'pin',
      onActivate: onPin,
    },
    {
      id: `agent.topic.rename.${topic.id}`,
      label: t('agent.topic.rename'),
      iconId: 'pencil-line',
      onActivate: () => onStartRename(topic),
    },
    {
      id: `agent.topic.delete.${topic.id}`,
      label: t('agent.common.delete'),
      iconId: 'delete',
      tone: 'danger' as const,
      onActivate: onRequestDelete,
    },
  ];

  const glyph = (
    <Icon iconId="hash" size={14} className="pa-topic-row__glyph" />
  );
  const title = (
    <Text truncate className="pa-topic-row__title">{topic.title}</Text>
  );

  // Rename owns an inline field inside a plain layout container: the
  // TextField is the sole interactive element, so no hand-rolled control.
  if (renaming) {
    return (
      <div className="pa-topic-row-wrap" data-pt-agent-topic-row={topic.id}>
      <div className="pa-topic-row pa-topic-row--editing" data-active={active || undefined}>
        {glyph}
        <TextField
          value={renameValue}
          aria-label={t('agent.topic.rename')}
          density="compact"
          framing="inline-edit"
          frameClassName="pa-topic-row__rename-frame"
          onValueChange={setRenameValue}
          onBlur={onCommitRename}
          onEnter={(event) => {
            event.stopPropagation();
            onCommitRename();
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Escape') {
              event.preventDefault();
              onCancelRename();
            }
          }}
          autoFocus
        />
      </div>
      <span className="pa-topic-row__menu-slot" aria-hidden />
      </div>
    );
  }

  // Selection mode: the peers-ui Checkbox label IS the row, so the whole
  // row toggles one library-owned control without nested interactives.
  if (selectionMode) {
    return (
      <Checkbox
        presentation="row"
        labelClassName="pa-topic-row--select"
        data-pt-agent-topic-row={topic.id}
        data-active={active || undefined}
        checked={selected}
        aria-label={topic.title}
        onCheckedChange={onToggleSelected}
      >
        {title}
      </Checkbox>
    );
  }

  // Select and overflow menu are sibling controls inside one row wrap:
  // clicking the row selects only, while the hover-revealed IconButton is
  // the Menu trigger (parity with AgentRoster.AgentRow).
  return (
    <div className="pa-topic-row-wrap" data-pt-agent-topic-row={topic.id}>
      <Button
        actionId={`agent.topic.select.${topic.id}`}
        emphasis="quiet"
        fullWidth
        contentAlign="start"
        className="pa-topic-row"
        data-active={active || undefined}
        aria-current={active ? 'page' : undefined}
        onActivate={onSelect}
      >
        {glyph}
        {title}
      </Button>
      <Menu actions={menuActions} placement="bottom" label={t('agent.topic.actions')}>
        <IconButton
          actionId={`agent.topic.menu.${topic.id}`}
          iconId="more-horizontal"
          iconSize={14}
          label={t('agent.topic.actions')}
          emphasis="quiet"
          density="compact"
          className="pa-topic-row__menu"
        />
      </Menu>
    </div>
  );
}
