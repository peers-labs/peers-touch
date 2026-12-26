import {
  UnifiedAgentWorkRail,
  type UnifiedAgentWorkRailProps,
} from '@peers-touch/ui-composite';

/**
 * Thin production binding for the composite Agents-perspective rail. The
 * orchestrator `PeerUnifiedWorkRail` owns data, search, manage mode and
 * navigation; this surface is the direct shared-material binding used by the
 * ledger adapter contract (single direct return of the shared component with
 * explicit props — no spread).
 */
export function PeerUnifiedAgentRailSurface(props: UnifiedAgentWorkRailProps) {
  return (
    <UnifiedAgentWorkRail
      agents={props.agents}
      items={props.items}
      t={props.t}
      query={props.query}
      manage={props.manage}
      selectedKeys={props.selectedKeys}
      currentKey={props.currentKey}
      renderAgentAvatar={props.renderAgentAvatar}
      onToggleSelect={props.onToggleSelect}
      onOpenItem={props.onOpenItem}
      onArchiveItem={props.onArchiveItem}
      onDeleteItem={props.onDeleteItem}
      onOpenWorkspace={props.onOpenWorkspace}
      onSelectAgent={props.onSelectAgent}
      onNewConversation={props.onNewConversation}
      onOpenAgentProfile={props.onOpenAgentProfile}
      onDeleteAgent={props.onDeleteAgent}
      onTogglePin={props.onTogglePin}
      onReorderAgents={props.onReorderAgents}
    />
  );
}
