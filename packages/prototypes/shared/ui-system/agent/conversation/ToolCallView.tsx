import { useState } from 'react';
import { summarizeCodeDiff } from '@peers-touch/ui';
import { ToolCallSurface, toolCallLabels, type ToolCallAction } from '@peers-touch/ui-composite/agent-tool-call';
import { makeTranslate, usePrefs } from '../../prefs';
import { ToolCallBody } from './ToolCallBody';
import type { SourceFeedbackAction, ToolCallView as ToolModel, ToolStatus } from './types';

export function ToolCallView({
  tool, onClarificationAnswered, onOpenLocation, onOpenUrl, onRecovery, onSourceFeedback,

}: {
  tool: ToolModel;
  onClarificationAnswered?: (toolId: string, answer: string) => void;
  onOpenLocation?: (path: string) => void;
  onOpenUrl?: (url: string) => void;
  onRecovery?: (prompt: string) => void;
  onSourceFeedback?: SourceFeedbackAction;
}) {
  const locale = usePrefs().locale;
  const t = makeTranslate(locale);
  const copy = toolCallLabels(locale);
  const [decision, setDecision] = useState<'running' | 'cancelled'>();
  const status = decision ?? tool.status;
  const waiting = status === 'approval_required';
  const failed = status === 'failed' || status === 'cancelled';
  const [previousFailed, setPreviousFailed] = useState(failed);
  const [expanded, setExpanded] = useState(tool.kind === 'shell' || failed);
  if (failed !== previousFailed) {
    setPreviousFailed(failed);
    if (failed) setExpanded(true);
  }
  const labels: Record<ToolStatus, string> = {
    running: t('agent.tool.running'), approval_required: t('agent.tool.approval'),
    completed: t('agent.tool.completed'), failed: t('agent.tool.failed'),
    cancelled: t('agent.tool.cancelled'),
  };
  const changes = tool.kind === 'file-write' && tool.status === 'completed'
    && tool.diffBefore !== undefined && tool.diffAfter !== undefined
    ? summarizeCodeDiff(tool.diffBefore, tool.diffAfter) : undefined;
  const actions: ToolCallAction[] = waiting && tool.kind !== 'clarification' ? [
    { kind: 'approve', label: copy.approve, activate: () => setDecision('running') },
    { kind: 'continue-without-tool', label: copy.skip, activate: () => setDecision('cancelled') },
  ] : [];
  if (failed && tool.resolutionLabel && tool.recoveryPrompt && onRecovery) actions.push({
    kind: 'request-again', label: tool.resolutionLabel,
    activate: () => onRecovery(tool.recoveryPrompt!),
  });
  return <ToolCallSurface
    model={{
      id: tool.id, name: tool.title,
      title: tool.kind === 'clarification' ? t('agent.clarify.title')
        : tool.kind === 'file-write' ? tool.title.split(' · ')[0] : tool.title,
      status, statusLabel: labels[status],
      statusTone: failed ? 'danger' : waiting ? 'warning' : 'muted',
      running: status === 'running', animateNumbers: true,
      path: tool.kind === 'file-write' ? tool.path : undefined,
      changes: tool.kind === 'file-write' ? { added: changes?.added, removed: changes?.removed } : undefined,
      question: tool.kind === 'clarification',
      approvalContext: tool.approvalContext, expiresAtLabel: tool.expiresAtLabel,
      technicalDetailsLabel: copy.technical, expiresLabel: copy.expires, contextLabel: copy.context,
      technicalRows: tool.approvalId ? [
        { label: copy.decision, value: `${tool.approvalId} · r${tool.decisionRevision ?? '0'}` },
      ] : [],
      error: failed && tool.errorText ? { code: tool.errorType, text: tool.errorText } : undefined,
    }}
    open={waiting || expanded} locked={waiting} onOpenChange={setExpanded} actions={actions}
    onTitleActivate={tool.kind === 'file-write' ? () => {
      if (tool.status === 'completed' && tool.path && onOpenLocation) onOpenLocation(tool.path);
      else setExpanded(!expanded);
    } : undefined}
    content={<ToolCallBody tool={tool} onClarificationAnswered={onClarificationAnswered}
      onOpenLocation={onOpenLocation} onOpenUrl={onOpenUrl} onSourceFeedback={onSourceFeedback}
      renderTool={child => <ToolCallView tool={child} />} />}
  />;

}
