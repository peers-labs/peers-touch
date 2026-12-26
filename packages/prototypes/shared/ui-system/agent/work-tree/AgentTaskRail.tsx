/**
 * Prototype adapter for the composite Agents-perspective rail. The canonical
 * implementation is `UnifiedAgentWorkRail` in `@peers-touch/ui-composite`.
 */
import {
  UnifiedAgentWorkRail,
  type UnifiedAgentNode,
  type UnifiedWorkItem,
  type RenderAgentAvatar,
} from '@peers-touch/ui-composite';
import { makeTranslate, usePrefs } from '../../prefs';
import type { Translate } from '../../prefs';
import type { AgentRecord } from '../types';
import { AgentMark } from '../AgentMark';
import type { WorkItem } from './work-item-model';

const renderAgentAvatar: RenderAgentAvatar = (agent, size) => (
  <AgentMark agent={agent as unknown as AgentRecord} size={size} />
);

export interface AgentTaskRailProps {
  agents: readonly AgentRecord[];
  /** Unified, already-filtered work items. */
  items: readonly WorkItem[];
  query?: string;
  manage?: boolean;
  selectedKeys?: ReadonlySet<string>;
  /** Key (`task:<id>` / `topic:<id>`) of the item open in the reading pane. */
  currentKey?: string;
  onToggleSelect?: (key: string) => void;
  onOpenItem?: (item: WorkItem) => void;
  onArchiveItem?: (item: WorkItem) => void;
  onDeleteItem?: (item: WorkItem) => void;
  onOpenWorkspace?: (workspaceId: string) => void;
  onSelectAgent?: (agentId: string) => void;
  onNewConversation?: (agentId: string) => void;
  onOpenAgentProfile?: (agentId: string) => void;
  onDeleteAgent?: (agent: AgentRecord) => void;
  onTogglePin?: (agentId: string) => void;
}

/** Agents perspective: ranked agent roots with their unified work items. */
export function AgentTaskRail({
  agents, items, query = '', manage = false, selectedKeys, currentKey,
  onToggleSelect, onOpenItem, onArchiveItem, onDeleteItem, onOpenWorkspace,
  onSelectAgent, onNewConversation, onOpenAgentProfile, onDeleteAgent, onTogglePin,
}: AgentTaskRailProps) {
  const prefs = usePrefs();
  const t = makeTranslate(prefs.locale);
  const compositeT = (key: string, vars?: Record<string, string | number>) =>
    t(key as Parameters<Translate>[0], vars);

  return (
    <UnifiedAgentWorkRail
      agents={agents as readonly UnifiedAgentNode[]}
      items={items as readonly UnifiedWorkItem[]}
      t={compositeT}
      query={query}
      manage={manage}
      selectedKeys={selectedKeys}
      currentKey={currentKey}
      renderAgentAvatar={renderAgentAvatar}
      onToggleSelect={onToggleSelect}
      onOpenItem={onOpenItem ? item => onOpenItem(item as WorkItem) : undefined}
      onArchiveItem={onArchiveItem ? item => onArchiveItem(item as WorkItem) : undefined}
      onDeleteItem={onDeleteItem ? item => onDeleteItem(item as WorkItem) : undefined}
      onOpenWorkspace={onOpenWorkspace}
      onSelectAgent={onSelectAgent}
      onNewConversation={onNewConversation}
      onOpenAgentProfile={onOpenAgentProfile}
      onDeleteAgent={onDeleteAgent ? agent => onDeleteAgent(agent as unknown as AgentRecord) : undefined}
      onTogglePin={onTogglePin}
    />
  );
}
