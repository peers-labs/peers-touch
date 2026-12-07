import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Collapsible, Icon, Spin, Text } from '@peers-touch/ui';
import type { ToolCallSurfaceProps } from './tool-call.types';
import './tool-call.css';

/** The original tool card's complete chrome; hosts supply facts and readers. */
export function ToolCallSurface({
  model: m, open, locked, onOpenChange, onTitleActivate, actions = [], content, result,
}: ToolCallSurfaceProps) {
  const [technicalOpen, setTechnicalOpen] = useState(false);
  const continueRef = useRef<HTMLButtonElement>(null);
  const waiting = m.status === 'approval_required';
  useEffect(() => {
    if (open && waiting && !m.question) continueRef.current?.focus({ preventScroll: true });
  }, [open, waiting, m.id, m.question]);
  const statusIcon = m.status === 'failed' || m.status === 'error' || m.status === 'denied'
    ? 'close' : waiting || m.status === 'expired' || m.status === 'unknown_side_effect'
      ? 'warning' : m.status === 'cancelled' ? 'circle-minus' : 'success';
  const triggerProps = {
    'aria-disabled': locked || undefined,
    'data-pt-agent-tool-call-toggle': '',
    'data-pt-agent-tool-call-group-toggle': m.single ? '' : undefined,
  };
  const technicalTriggerProps = {
    'data-pt-agent-tool-governance-toggle': '', 'aria-label': m.technicalDetailsLabel,
  };
  return <Collapsible
    className="ptc-agent-tool-call"
    appearance="inline" density="compact" motion="height" keepMounted={false}
    open={open} onOpenChange={onOpenChange}
    onTitleActivate={onTitleActivate}
    triggerProps={triggerProps}
    data-pt-agent-tool-call={m.id}
    data-pt-agent-tool-turn={m.turnId}
    data-pt-agent-tool-message={m.messageId}
    data-pt-tool-name={m.name}
    data-pt-tool-status={m.status}
    title={<span className="ptc-agent-tool-call-heading">
      <Text tone="secondary" truncate shimmer={m.running} className="ptc-agent-tool-call-name"
        title={m.title}>{m.title}</Text>
      {m.path && <Text tone="muted" truncate className="ptc-agent-tool-call-summary"
        title={m.path}>{m.path}</Text>}
      {m.summary && !open && !m.path && <Text tone="muted" truncate
        className="ptc-agent-tool-call-summary" title={m.summary}>{m.summary}</Text>}
      {m.progressSummary && <Text tone="muted" truncate className="ptc-agent-tool-call-summary"
        title={m.progressSummary} data-pt-agent-tool-output-progress={m.id}>{m.progressSummary}</Text>}
      {m.changes && <span className="ptc-agent-tool-call-changes" data-pt-tool-diff-stats={m.id}>
        <Text tone="success" transition={m.animateNumbers ? 'value' : 'none'}>
          {m.changes.added === undefined ? '' : `+${m.changes.added}`}
        </Text>
        <Text tone="danger" transition={m.animateNumbers ? 'value' : 'none'}>
          {m.changes.removed === undefined ? '' : `−${m.changes.removed}`}
        </Text>
      </span>}
      <span className="ptc-agent-tool-call-status" role="status"
        data-pt-tool-status-tag={m.status}
        data-pt-agent-tool-receipt={m.receiptId}
        data-pt-agent-tool-receipt-status={m.status}>
        {m.pending ?? m.running ? <Spin size="small" active label="" /> : <Icon iconId={statusIcon} size={12} />}
        <Text tone={m.statusTone ?? 'muted'}>{m.statusLabel}</Text>
      </span>
    </span>}
  >
    <div className="ptc-agent-tool-call-body">
      {content}
      {m.approvalContext && <Alert variant="inline" tone="warning" title={m.contextLabel}
        description={m.approvalContext} data-pt-agent-tool-approval-context={m.id} />}
      {m.expiresAtLabel && <div className="ptc-agent-tool-call-detail">
        <Text tone="muted">{m.expiresLabel}</Text><Text>{m.expiresAtLabel}</Text>
      </div>}
      {!!m.technicalRows?.length && <Collapsible appearance="inline" density="compact"
        motion="height" keepMounted={false} open={technicalOpen} onOpenChange={setTechnicalOpen}
        title={m.technicalDetailsLabel}
        triggerProps={technicalTriggerProps}>
        <div className="ptc-agent-tool-call-governance" data-pt-agent-tool-governance={m.id}>
          {m.technicalRows.map((row, index) => <div className="ptc-agent-tool-call-detail" key={index}>
            <Text tone="muted">{row.label}</Text><Text>{row.value}</Text>
          </div>)}
        </div>
      </Collapsible>}
      {m.actorLabel && <Text tone="muted">{m.actorLabel}</Text>}
      {!!actions.length && <div className="ptc-agent-tool-call-actions">
        {actions.map(action => <Button key={action.kind}
          ref={action.kind === 'continue-without-tool' ? continueRef : undefined}
          actionId={`tool.${action.kind}.${m.id}`}
          data-pt-agent-tool-decision={action.kind === 'approve' ? 'approve' : undefined}
          data-pt-agent-tool-recovery={action.kind !== 'approve' ? action.kind : undefined}
          emphasis={action.kind === 'approve' ? 'primary' : 'quiet'}
          density="compact" label={action.label}
          availability={action.disabledReason ? { kind: 'disabled', reason: action.disabledReason } : undefined}
          execution={action.busy ? 'pending' : undefined} executionLabel={action.disabledReason}
          onActivate={action.activate} />)}
      </div>}
      {m.error?.text && <Alert variant="inline" tone={m.statusTone === 'warning' ? 'warning' : 'danger'}
        title={m.error.text} description={m.error.hint} data-pt-agent-tool-error={m.error.code} />}
      {result}
    </div>
  </Collapsible>;
}
