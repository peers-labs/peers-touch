/**
 * @peers-touch/ui-composite — public entry point.
 *
 * The complete Search surface is exported from this barrel. Hosts must NOT
 * deep-path import internal files (test utilities, CSS modules, or type-only
 * siblings of a component). See module-layout.md §3 for the boundary.
 */

export type { CompositeTranslate } from './i18n';
export {
  AgentTopicRail,
  type AgentTopicRailProps,
  type AgentTopicRailRow,
  type AgentTopicPlacement,
  type CompareAgentTopicPlacement,
} from './agent/AgentTopicRail';
export type { RegionKey, SurfaceHooks } from './hooks';
export { ConversationList, ConversationRow, ConversationListViewport } from './conversation-list/ConversationList';
export type { ConversationListProps, ConversationRowProps } from './conversation-list/ConversationList';

// ── P1: GlobalSearchSurface ─────────────────────────────────────────────

export { GlobalSearchSurface, renderSearchMetadata } from './search/GlobalSearchSurface';
export type {
  SearchResultRow,
  SearchGroup,
  SearchSurfaceModel,
  SearchSurfaceIntents,
  SearchRegionKey,
  SearchStatus,
  GlobalSearchSurfaceProps,
} from './search/search.types';
// Serializable props subset + shared fixtures (mock/production anti-drift contract).
export type {
  SearchSurfaceData,
  SearchGroupData,
  SearchResultRowData,
  SearchSurfaceCapture,
} from './search/search-data.types';
export { searchFixtures } from './search/search.fixtures';

export { ThreadConversationSurface } from './agent/ThreadConversationSurface';
export type {
  ThreadConversationSurfaceProps, ThreadConversationMessage,
} from './agent/ThreadConversationSurface';
export type {
  MobileAgentModel, MobileAgentAction, MobileAgentIdentity, MobileAgentTopic,
  MobileAgentTurn, MobileAgentPhase, MobileAgentArtifact, MobileAgentAttachment, MobileAgentOverlay,
  MobileAgentMessageSelection, MobileAgentMessageIntent, MobileAgentContinuation,
  MobileAgentProcessRecord,
} from './mobile-agent/mobile-agent.types';
export { MobileAgentSurface, type MobileAgentSurfaceProps } from './mobile-agent/MobileAgentSurface';
export { mobileAgentTaskGroups } from './mobile-agent/mobile-agent-task-order';
export { mobileAgentExecutionBlocked, mobileAgentReadOnlyReason } from './mobile-agent/mobile-agent-continuation';
export { mobileAgentMessageSelection, mobileAgentMessageReason, mobileAgentTurnMarkdown } from './mobile-agent/mobile-agent-message';
