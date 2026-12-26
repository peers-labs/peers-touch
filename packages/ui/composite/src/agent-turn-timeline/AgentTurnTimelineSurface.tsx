import { useId, useState, type ReactNode } from 'react';
import { Icon } from '@peers-touch/ui';
import type {
  AgentTurnTimelineBlock,
  AgentTurnTimelineGroup,
  AgentTurnTimelineRow,
  AgentTurnTimelineSurfaceProps,
} from './types';
import './agent-turn-timeline.css';

/** One original reading row; all ordered-reading data hooks live on this li. */
function RowListItem<R extends AgentTurnTimelineRow>({ row, renderRow }: {
  row: R;
  renderRow: (row: R) => ReactNode;
}) {
  return (
    <li
      data-pt-agent-ordered-reading-kind={row.kind}
      data-pt-agent-ordered-reading-sequence={row.sequence}
      data-pt-agent-ordered-reading-last-sequence={row.lastSequence}
      data-pt-agent-ordered-reading-call={row.kind === 'tool_call' || row.kind === 'tool_result' ? row.callId : undefined}
      data-pt-agent-message-anchor={row.kind === 'text' ? row.messageId : undefined}
      tabIndex={row.kind === 'text' && row.messageId ? -1 : undefined}
    >
      {renderRow(row)}
    </li>
  );
}

function GroupView<R extends AgentTurnTimelineRow>({ group, labels, icons, renderRow }: {
  group: AgentTurnTimelineGroup<R>;
  labels: AgentTurnTimelineSurfaceProps<R>['labels'];
  icons: AgentTurnTimelineSurfaceProps<R>['icons'];
  renderRow: (row: R) => ReactNode;
}) {
  const instanceId = useId();
  const [open, setOpen] = useState(() => group.forceExpanded || !group.defaultCollapsed);
  const attentionSignature = `${group.forceExpanded ? 1 : 0}:${group.counts.failed}:${group.counts.approval}`;
  const [previousAttentionSignature, setPreviousAttentionSignature] = useState(attentionSignature);
  if (attentionSignature !== previousAttentionSignature) {
    setPreviousAttentionSignature(attentionSignature);
    if (group.forceExpanded) setOpen(true);
  }

  const bodyId = `ptc-att-body-${instanceId}`;
  const collapsed = !open;
  const toneClass = group.counts.approval > 0
    ? 'is-approval'
    : group.counts.failed > 0 ? 'is-failed' : '';
  const memberCount = group.counts.tools + group.counts.activities;
  const categoryIcon = icons[group.category as keyof typeof icons] ?? icons.activity;

  return (
    <li
      className={`ptc-att-group ptc-att-group--${group.category}${collapsed ? ' is-collapsed' : ''}${toneClass ? ` ${toneClass}` : ''}`}
      data-pt-agent-turn-group={group.id}
      data-pt-agent-turn-group-category={group.category}
      data-pt-agent-turn-group-open={open ? 'true' : 'false'}
    >
      <button
        type="button"
        className="ptc-att-group__head"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => setOpen(value => !value)}
      >
        <span className="ptc-att-group__icon" aria-hidden="true">{categoryIcon}</span>
        <span className="ptc-att-group__label">{labels.groupLabel(group)}</span>
        <span className="ptc-att-group__count">{labels.usedCount(memberCount)}</span>
        {group.counts.running > 0 && (
          <span className="ptc-att-group__stat is-running" title={labels.runningTitle}>
            <Icon iconId="loading" size={11} className="ptc-att-spin" />
            {group.counts.running}
          </span>
        )}
        {group.counts.failed > 0 && (
          <span className="ptc-att-group__stat is-failed" title={labels.failedTitle}>
            <Icon iconId="warning" size={11} />
            {group.counts.failed}
          </span>
        )}
        {group.counts.approval > 0 && (
          <span className="ptc-att-group__stat is-approval" title={labels.approvalTitle}>
            <Icon iconId="warning" size={11} />
            {group.counts.approval}
          </span>
        )}
        <Icon iconId="chevron-right" size={14} className="ptc-att-group__chevron" />
      </button>
      <div className="ptc-att-group__body" id={bodyId}>
        <span className="ptc-att-group__rail" aria-hidden="true" />
        <ol className="ptc-att-group__rows">
          {group.rows.map(row => (
            <RowListItem key={row.sequence} row={row} renderRow={renderRow} />
          ))}
        </ol>
      </div>
    </li>
  );
}

/**
 * Shared compact grouped process timeline promoted from the ui-system
 * prototype TurnTimeline. It owns the ordered-list contract, the
 * data-pt-agent-ordered-reading-* / data-pt-agent-turn-group* hooks and the
 * collapse/attention state. Hosts supply row content, localized labels and
 * category icons, so real tool/native projections keep their owner behavior.
 */
export function AgentTurnTimelineSurface<R extends AgentTurnTimelineRow = AgentTurnTimelineRow>({
  blocks, ariaLabel, renderRow, labels, icons, className = '',
}: AgentTurnTimelineSurfaceProps<R>) {
  return (
    <ol className={`ptc-att-timeline${className ? ` ${className}` : ''}`} aria-label={ariaLabel} data-pt-turn-timeline>
      {blocks.map((block: AgentTurnTimelineBlock<R>) => (
        block.kind === 'text'
          ? <RowListItem key={block.id} row={block.row} renderRow={renderRow} />
          : <GroupView key={block.id} group={block} labels={labels} icons={icons} renderRow={renderRow} />
      ))}
    </ol>
  );
}
