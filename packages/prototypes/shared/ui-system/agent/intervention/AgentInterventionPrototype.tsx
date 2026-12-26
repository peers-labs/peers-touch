import {
  AgentInterventionBar,
  type AgentInterventionBarProps,
} from '@peers-touch/ui-composite/agent-intervention';

/**
 * CAS prototype adapter for the promoted agent-intervention composite.
 * It returns the shared composite surface directly (the UI Surface Authority
 * binds this symbol to the package export); the P0 `ToolPermissionScene`
 * specimen remains untouched as the dual-stack prototype reference.
 */
export function AgentInterventionPrototype({
  request,
  mode,
  onModeChange,
  lang,
  copy,
  t,
  onDecision,
  onStop,
  onAutoApprove,
  className,
}: AgentInterventionBarProps) {
  return (
    <AgentInterventionBar
      request={request}
      mode={mode}
      onModeChange={onModeChange}
      lang={lang}
      copy={copy}
      t={t}
      onDecision={onDecision}
      onStop={onStop}
      onAutoApprove={onAutoApprove}
      className={className}
    />
  );
}
