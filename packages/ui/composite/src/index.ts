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
export {
  rankAgents,
  touchAgentUsage,
  toPlainPreview,
  latestMessagePreview,
  DEFAULT_PREVIEW_MAX_LENGTH,
  type RankableAgent,
  type LatestMessageLike,
  UnifiedWorkHoverCard,
  UnifiedWorkRow,
  UnifiedManageBar,
  UnifiedArchiveDialog,
  UnifiedAgentWorkRail,
  UnifiedTaskListRail,
  groupUnifiedWorkItemsByAgent,
  applyAgentOrder,
  applyKeyOrder,
  flattenTopicTree,
  moveId,
  type UnifiedWorkRowProps,
  type UnifiedAgentWorkRailProps,
  type UnifiedTaskListRailProps,
  type UnifiedWorkItem,
  type UnifiedAgentNode,
  type UnifiedAgentRef,
  type UnifiedWorkRailTranslate,
  type RenderAgentAvatar,
} from './agent/unified-work-rail';
export type { RegionKey, SurfaceHooks } from './hooks';
export { ConversationList, ConversationRow, ConversationListViewport } from './conversation-list/ConversationList';
export type { ConversationListProps, ConversationRowProps } from './conversation-list/ConversationList';
export { MobileScopedModuleLayout, type MobileScopedModuleLayoutProps } from './mobile-module-layouts/MobileScopedModuleLayout';
export { MobileProfileIdentity, type MobileProfileIdentityProps } from './mobile-profile/MobileProfileIdentity';

// ── Module frame: the single ModuleGantry for every module top bar ───────
export { ModuleGantry } from './frame/ModuleGantry';
export type {
  ModuleGantryProps,
  GantryTab,
  GantryInlineSearch,
} from './frame/ModuleGantry';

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

// ── PluginMarketSurface ─────────────────────────────────────────────────

export { PluginMarketSurface } from './plugin-market/PluginMarketSurface';
export { AddSourceDialog, UninstallDialog } from './plugin-market/market-dialogs';
export { AppRunView, resolveAppMeta } from './plugin-market/market-app-run';
export { MarketStore } from './plugin-market/market-store';
export { MarketBrandMark, MarketIconMark, MarketKindTabs } from './plugin-market/market-parts';
export {
  PLUGIN_MARKET_COPY_KEYS,
  pluginMarketEnglishCopy,
  createPluginMarketTranslate,
} from './plugin-market/plugin-market.copy';
export type { PluginMarketCopyKey } from './plugin-market/plugin-market.copy';
export type {
  PluginMarketSurfaceProps,
  PluginMarketModel,
  PluginMarketIntents,
  PluginMarketTranslate,
  PluginMarketView,
  PluginMarketKind,
  MarketPluginRow,
  MarketSourceOption,
  MarketSourceKind,
  MarketMark,
  MarketPermission,
  MarketNetworkInfo,
  MarketPluginDetails,
  MarketComponentKind,
  MarketAgentComponent,
  MarketAgentComposition,
  InstalledMap,
  InstalledEntry,
  MarketLauncherCard,
  MarketAppRuntimeState,
  MarketPinInput,
  MarketCatalogModel,
  MarketCatalogStatus,
  MarketSpecModel,
  PluginMarketOpenRequest,
  MarketIconName,
} from './plugin-market/plugin-market.types';

// ── Product domain composites relocated out of @peers-touch/ui ───────────
// These are product/domain surfaces (Moments, Identity, Composer,
// Conversation index, agent transcript, browser). They compose the base
// primitives from @peers-touch/ui and live under src/<domain>. The base
// package no longer re-exports them; consumers import them here.

// Agent transcript / thinking / terminal rendering.
export { TurnTranscript, MessageActions } from './transcript/turn-transcript';
export type { TurnTranscriptProps } from './transcript/turn-transcript';
export { ThinkingView } from './transcript/thinking-view';
export type { ThinkingViewProps } from './transcript/thinking-view';
export * from './transcript/terminal';

// Conversation index and piano rail.
export {
  ConversationIndex, ConversationIndexTarget, DotRail,
  activeDotTrackY, clampIndex,
  CONVERSATION_INDEX_ROW_H, CONVERSATION_INDEX_DOT_PITCH,
  CONVERSATION_INDEX_MAX_H,
} from './conversation/conversation-index';
export type { ConversationIndexItem, ConversationIndexProps } from './conversation/conversation-index';
export {
  PianoConversationRail,
  pianoRailMetrics, pianoTrackY,
  PIANO_THICK, PIANO_GAP_MIN, PIANO_GAP_MAX, PIANO_BAND_RATIO,
  PIANO_BASE_W, PIANO_MAX_W, PIANO_IDLE_W, PIANO_IDLE_CURRENT_W,
  PIANO_IDLE_H, PIANO_BASE_H, PIANO_MAX_H,
  PIANO_SCROLL_PULSE_MS, PIANO_MAGNET_RADIUS,
  PIANO_DEFAULT_VIEWPORT_H, PIANO_HOVER_CLOSE_DELAY_MS,
} from './conversation/piano-conversation-index';
export type { PianoConversationRailProps, PianoRailMetrics } from './conversation/piano-conversation-index';

// Composer model/resource pickers.
export { ComposerResourceControls, ComposerResourcePicker, ComposerResourceStrip, ComposerExecutionSpace, ExecutionSpaceSelect } from './composer/composer-resource-controls';
export { ComposerModelPicker, type ComposerModelChoice, type ComposerModelPickerProps } from './composer/composer-model-picker';
export type { ComposerResourceControlsProps, ComposerResourcePickerProps, ComposerResourceItem, ComposerResourceView,
  ComposerPluginFamily, ComposerPluginAction, ExecutionSpaceSelectProps } from './composer/composer-resource-controls';

// Browser surface.
export { BrowserSurface } from './browser/browser-surface';
export type { BrowserSurfaceProps, BrowserSurfaceTab, BrowserSurfaceShortcut } from './browser/browser-surface';

// Identity and profile cover.
export * from './identity/identity-card';
export { EmptyProfileCover } from './identity/profile-cover';

// Moments domain.
export * from './moments/moment-card';
export * from './moments/moment-sharing';
export * from './moments/moment-comments';
export { MomentAudiencePicker, MomentComposerImages, MomentComposerSurface } from './moments/moment-composer';
export type {
  MomentAudiencePerson, MomentAudienceTarget, MomentComposerImage, MomentComposerImagesProps,
} from './moments/moment-composer';
export * from './moments/moment-circles';
export * from './moments/feed-sort-float';
export { MOMENTS_GANTRY_HOOKS } from './moments/gantry-hooks';
