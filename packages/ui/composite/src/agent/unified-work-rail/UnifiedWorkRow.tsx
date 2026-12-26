/**
 * Unified work-item row material: hover card, row, manage action bar and
 * archive manager dialog. Presentational only; all text comes from `t` and
 * the agent avatar is injected via `renderAgentAvatar`.
 */
import { useState } from 'react';
import {
  Button, Checkbox, Dialog, Flex, Icon, IconButton, Menu, Tooltip,
  type MenuEntry,
} from '@peers-touch/ui';
import './unified-work-rail.css';
import type {
  RenderAgentAvatar,
  UnifiedWorkItem,
  UnifiedWorkRailTranslate,
} from './types';

/** Rich hover card for a unified work item (task or conversation). */
export function UnifiedWorkHoverCard({
  item, t, showAgent = true, renderAgentAvatar,
}: {
  item: UnifiedWorkItem;
  t: UnifiedWorkRailTranslate;
  /** Hidden inside the Agents perspective (card anchored under that root). */
  showAgent?: boolean;
  renderAgentAvatar?: RenderAgentAvatar;
}) {
  const status = item.latestRunning
    ? t('agent.workItem.running')
    : item.kind === 'task' && item.taskStatus
      ? t(`agent.taskRow.status.${item.taskStatus}`)
      : t('agent.workItem.conversation');
  const progress = item.progress ?? 0;
  // Finished items stay calm in the hover card too (mirrors getInlineProgress);
  // otherwise a completed topic with progress=100 renders a meaningless bar.
  const progressVisible = progress > 0 && !item.done && item.executionState !== 'completed'
    && (item.kind === 'task' || (item.stepCount ?? 0) > 0);
  return (
    <div className="pa-task-card" data-pt-work-card={item.key}>
      <p className="pa-task-card__title">{item.title}</p>
      {showAgent && (
        <div className="pa-task-card__row">
          {renderAgentAvatar?.(item.agent, 16)}
          <span className="pa-task-card__agent">{item.agent.name}</span>
        </div>
      )}
      {item.latestPreview && (
        <p className="pa-task-card__latest" data-pt-work-card-latest={item.key}>{item.latestPreview}</p>
      )}
      {item.workspaceLabel && (
        <div className="pa-task-card__row pa-task-card__row--ws">
          <Icon iconId="folder" size={13} className="pa-task-card__ws-icon" />
          <span className="pa-task-card__ws">
            <span className="pa-task-card__ws-name">{item.workspaceLabel}</span>
            {item.workspaceDetail && <span className="pa-task-card__ws-path">{item.workspaceDetail}</span>}
          </span>
        </div>
      )}
      <div className="pa-task-card__foot">
        <span
          className="pa-task-card__status"
          data-tone={item.tone}
          data-running={item.latestRunning ? 'true' : undefined}
        >
          {item.latestRunning && <span className="pa-task-card__pulse" aria-hidden="true" />}
          {status}
        </span>
        {item.kind === 'topic' && typeof item.messageCount === 'number' && item.messageCount > 0 && (
          <span className="pa-task-card__updated">{t('agent.workItem.messages', { count: item.messageCount })}</span>
        )}
        {item.kind === 'topic' && typeof item.childCount === 'number' && item.childCount > 0 && (
          <span className="pa-task-card__updated" data-pt-work-children={item.key}>
            {t('agent.workItem.childSessions', { count: item.childCount })}
          </span>
        )}
        {progressVisible && (
          <span className="pa-task-card__progress" data-pt-work-progress={item.key}>
            <span className="pa-task-card__bar"><span style={{ width: `${progress}%` }} /></span>
            {progress}%
          </span>
        )}
        {item.updatedLabel && <span className="pa-task-card__updated">{item.updatedLabel}</span>}
      </div>
    </div>
  );
}

/**
 * Compact inline progress/state for a rail row. The hover card carries the
 * full detail; the row only surfaces live execution so a delegated tree or a
 * long task list stays legible without opening every card.
 */
export interface InlineProgress {
  /** 0–100 when a concrete ratio is known; undefined → indeterminate. */
  percent?: number;
  state: 'running' | 'failed' | 'partial';
  /** Durable step fraction for topic chat runs (locale-neutral numbers). */
  stepDone?: number;
  stepTotal?: number;
}

export function getInlineProgress(item: UnifiedWorkItem): InlineProgress | null {
  const running = !!item.latestRunning || item.executionState === 'running';
  const failed = item.executionState === 'failed';
  const stepTotal = item.kind === 'topic' ? (item.stepCount ?? 0) : 0;
  const stepDone = item.completedSteps ?? 0;
  const percent = typeof item.progress === 'number'
    ? Math.max(0, Math.min(100, item.progress))
    : undefined;

  // Finished rows stay calm: the done dot + strikethrough already communicate
  // completion, so no progress strip is rendered.
  if (item.done || item.executionState === 'completed') return null;

  if (failed) {
    if (stepTotal > 0 || (percent !== undefined && percent > 0)) {
      return { state: 'failed', percent, stepDone, stepTotal };
    }
    return null;
  }
  if (running) {
    return { state: 'running', percent: percent && percent > 0 ? percent : undefined, stepDone, stepTotal };
  }
  // Partial durable progress (e.g. some steps completed) without a live run.
  if (percent !== undefined && percent > 0 && percent < 100) {
    return { state: 'partial', percent, stepDone, stepTotal };
  }
  if (stepTotal > 0 && stepDone > 0 && stepDone < stepTotal) {
    return { state: 'partial', percent: Math.round((stepDone / stepTotal) * 100), stepDone, stepTotal };
  }
  return null;
}

export interface UnifiedWorkRowProps {
  item: UnifiedWorkItem;
  t: UnifiedWorkRailTranslate;
  manage?: boolean;
  selected?: boolean;
  /** The open conversation/task in the reading pane (orientation anchor). */
  current?: boolean;
  showAgentIdentity?: boolean;
  renderAgentAvatar?: RenderAgentAvatar;
  onToggleSelect?: (key: string) => void;
  onOpen?: (item: UnifiedWorkItem) => void;
  /** Soft-archive the item (hidden from the active rail, restorable). */
  onArchive?: (item: UnifiedWorkItem) => void;
  onDelete?: (item: UnifiedWorkItem) => void;
  onOpenWorkspace?: (workspaceId: string) => void;
}

/**
 * One homogeneous work-item row. Default calm state: no checkbox, single
 * click opens; lifecycle/destructive actions live in the hover "..." menu.
 * Checkboxes appear only in explicit manage mode.
 */
export function UnifiedWorkRow({
  item, t, manage = false, selected = false, current = false, showAgentIdentity = true,
  renderAgentAvatar, onToggleSelect, onOpen, onArchive, onDelete, onOpenWorkspace,
}: UnifiedWorkRowProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const inline = getInlineProgress(item);
  const stepLabel = inline && inline.stepTotal && inline.stepTotal > 0
    ? t('agent.workItem.stepsProgress', { done: inline.stepDone ?? 0, total: inline.stepTotal })
    : undefined;

  const actions: MenuEntry[] = [
    {
      id: `wi.open.${item.key}`,
      label: t('agent.workItem.open'),
      iconId: 'arrow-up-right',
      onActivate: () => onOpen?.(item),
    },
    {
      id: `wi.archive.${item.key}`,
      label: t('agent.workItem.archive'),
      iconId: 'archive',
      onActivate: () => onArchive?.(item),
    },
    ...(item.kind === 'task' && item.workspaceId
      ? [{
        id: `wi.ws.${item.key}`,
        label: t('agent.taskRow.openWorkspace'),
        iconId: 'folder-open' as const,
        onActivate: () => onOpenWorkspace?.(item.workspaceId!),
      }]
      : []),
    { id: `wi.del-sep.${item.key}`, kind: 'separator', label: '' },
    {
      id: `wi.delete.${item.key}`,
      label: t('agent.common.delete'),
      iconId: 'delete',
      tone: 'danger',
      onActivate: () => setConfirmDelete(true),
    },
  ];

  const lead = manage ? (
    <span
      className="pa-wi-check-slot"
      data-pt-work-check={item.key}
      onClick={event => event.stopPropagation()}
    >
      <Checkbox
        checked={selected}
        aria-label={selected ? t('agent.manage.unselect') : t('agent.manage.select')}
        onCheckedChange={() => onToggleSelect?.(item.key)}
      />
    </span>
  ) : (
    <span className="pa-wi-lead" aria-hidden="true">
      {item.tone === 'blocked' || item.tone === 'waiting' || item.done
        ? <span className={`pa-wi-dot pa-wi-dot--${item.done ? 'done' : item.tone}`} />
        : null}
    </span>
  );

  return (
    <>
      <Tooltip
        className="pa-task-row-trigger"
        placement="right"
        gap={10}
        crossAlign="auto"
        escapeClip
        open={manage ? false : menuOpen ? false : undefined}
        contentClassName="pa-task-hovercard"
        label={<UnifiedWorkHoverCard item={item} t={t} showAgent={showAgentIdentity} renderAgentAvatar={renderAgentAvatar} />}
      >
        <span
          className={`pa-wi-row${item.done ? ' is-done' : ''}${selected ? ' is-selected' : ''}${current ? ' is-current' : ''}${manage ? ' is-manage' : ''}`}
          data-pt-work-item={item.key}
          aria-current={current ? 'page' : undefined}
          onClick={() => { if (manage) onToggleSelect?.(item.key); else onOpen?.(item); }}
        >
          {lead}
          <span className="pa-wi-main">
            {/* No native title attr: the rich hover card is the canonical
                detail surface, so a GNOME dark native tooltip must not stack. */}
            <span className="pa-wi-title">{item.title}</span>
            {inline && (
              <span
                className={`pa-wi-progress pa-wi-progress--${inline.state}`}
                data-pt-work-inline-progress={item.key}
                data-state={inline.state}
                role="progressbar"
                aria-label={t('agent.workItem.running')}
                aria-valuenow={inline.percent}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <span className="pa-wi-progress__track">
                  <span
                    className={`pa-wi-progress__fill${inline.percent === undefined ? ' is-indeterminate' : ''}`}
                    style={inline.percent !== undefined ? { width: `${inline.percent}%` } : undefined}
                  />
                </span>
                {stepLabel && <span className="pa-wi-progress__steps" data-pt-work-steps={item.key}>{stepLabel}</span>}
              </span>
            )}
          </span>
          {!manage && (
            <span className="pa-wi-menu-slot" onClick={event => event.stopPropagation()}>
              <Menu
                actions={actions}
                placement="bottom"
                label={t('agent.common.menu')}
                className="pa-row-menu pa-task-row-menu"
                onOpenChange={setMenuOpen}
              >
                <IconButton
                  actionId={`agent.work-item.menu.${item.key}`}
                  iconId="more-horizontal"
                  iconSize={15}
                  label={t('agent.common.menu')}
                  emphasis="quiet"
                  density="compact"
                  className="pa-task-row__menu"
                  data-pt-work-menu
                />
              </Menu>
            </span>
          )}
        </span>
      </Tooltip>

      <Dialog
        open={confirmDelete}
        title={item.kind === 'task' ? t('agent.taskRow.deleteTitle') : t('agent.workItem.deleteTopicTitle')}
        description={item.kind === 'task'
          ? t('agent.taskRow.deleteContent', { name: item.title })
          : t('agent.workItem.deleteTopicContent', { name: item.title })}
        onDismiss={() => setConfirmDelete(false)}
        closeLabel={t('agent.common.cancel')}
        footer={(
          <Flex direction="row" gap={8} justify="flex-end">
            <Button actionId="agent.work-item.delete.cancel" label={t('agent.common.cancel')}
              emphasis="quiet" onActivate={() => setConfirmDelete(false)} />
            <Button actionId={`agent.work-item.delete.confirm.${item.key}`} label={t('agent.common.delete')}
              tone="danger" emphasis="primary"
              onActivate={() => { onDelete?.(item); setConfirmDelete(false); }} />
          </Flex>
        )}
      />
    </>
  );
}

/** Bottom action bar for explicit manage/selection mode. */
export function UnifiedManageBar({
  count, t, onArchive, onDelete,
}: {
  count: number;
  t: UnifiedWorkRailTranslate;
  onArchive: () => void;
  onDelete: () => void;
}) {
  const empty = count === 0;
  return (
    <div className="pa-manage-bar" data-pt-manage-bar>
      <div className="pa-manage-bar__top">
        <span className="pa-manage-bar__count">{t('agent.manage.selected', { count })}</span>
      </div>
      <div className="pa-manage-bar__actions">
        <Button
          actionId="agent.manage.archive"
          label={t('agent.manage.archive')}
          leading={<Icon iconId="archive" size={14} />}
          emphasis="quiet"
          fullWidth
          availability={empty ? { kind: 'disabled', reason: t('agent.manage.selected', { count: 0 }) } : { kind: 'enabled' }}
          onActivate={onArchive}
        />
        <Button
          actionId="agent.manage.delete"
          label={t('agent.common.delete')}
          leading={<Icon iconId="delete" size={14} />}
          tone="danger"
          emphasis="quiet"
          fullWidth
          availability={empty ? { kind: 'disabled', reason: t('agent.manage.selected', { count: 0 }) } : { kind: 'enabled' }}
          onActivate={onDelete}
        />
      </div>
    </div>
  );
}

/** Archive manager: list soft-archived items and restore or purge them. */
export function UnifiedArchiveDialog({
  open, items, t, onClose, onRestore, onPurge,
}: {
  open: boolean;
  items: readonly UnifiedWorkItem[];
  t: UnifiedWorkRailTranslate;
  onClose: () => void;
  onRestore: (item: UnifiedWorkItem) => void;
  onPurge: (item: UnifiedWorkItem) => void;
}) {
  const [purgeTarget, setPurgeTarget] = useState<UnifiedWorkItem | null>(null);
  return (
    <>
      <Dialog
        open={open}
        title={t('agent.archive.title')}
        description={t('agent.archive.description')}
        onDismiss={onClose}
        closeLabel={t('agent.common.cancel')}
        footer={(
          <Button actionId="agent.archive.close" label={t('agent.common.cancel')}
            emphasis="quiet" onActivate={onClose} />
        )}
      >
        {items.length === 0 ? (
          <p className="pa-archive-empty">{t('agent.archive.empty')}</p>
        ) : (
          <ul className="pa-archive-list" data-pt-archive-list>
            {items.map(item => (
              <li key={item.key} className="pa-archive-item" data-pt-archive-item={item.key}>
                <span className="pa-archive-item__title" title={item.title}>{item.title}</span>
                <span className="pa-archive-item__actions">
                  <Button
                    actionId={`agent.archive.restore.${item.key}`}
                    label={t('agent.archive.restore')}
                    leading={<Icon iconId="archive-restore" size={14} />}
                    emphasis="quiet"
                    density="compact"
                    onActivate={() => onRestore(item)}
                  />
                  <IconButton
                    actionId={`agent.archive.purge.${item.key}`}
                    iconId="delete"
                    iconSize={15}
                    label={t('agent.archive.purge')}
                    tone="danger"
                    emphasis="quiet"
                    density="compact"
                    onActivate={() => setPurgeTarget(item)}
                  />
                </span>
              </li>
            ))}
          </ul>
        )}
      </Dialog>

      <Dialog
        open={purgeTarget !== null}
        title={t('agent.archive.purgeTitle')}
        description={t('agent.archive.purgeContent', { name: purgeTarget?.title ?? '' })}
        onDismiss={() => setPurgeTarget(null)}
        closeLabel={t('agent.common.cancel')}
        footer={(
          <Flex direction="row" gap={8} justify="flex-end">
            <Button actionId="agent.archive.purge.cancel" label={t('agent.common.cancel')}
              emphasis="quiet" onActivate={() => setPurgeTarget(null)} />
            <Button actionId={`agent.archive.purge.confirm.${purgeTarget?.key ?? 'none'}`}
              label={t('agent.archive.purge')} tone="danger" emphasis="primary"
              onActivate={() => { if (purgeTarget) onPurge(purgeTarget); setPurgeTarget(null); }} />
          </Flex>
        )}
      />
    </>
  );
}
