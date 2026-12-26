/**
 * Unified work rail — framework-agnostic read model, ordering/preview
 * projections and the canonical presentational rail materials.
 */
export { rankAgents, touchAgentUsage, type RankableAgent } from './ranking';
export {
  moveId,
  applyKeyOrder,
  applyAgentOrder,
  flattenTopicTree,
  type TreeDisplayRow,
} from './rail-order';
export {
  toPlainPreview,
  latestMessagePreview,
  DEFAULT_PREVIEW_MAX_LENGTH,
  type LatestMessageLike,
} from './preview';
export { groupUnifiedWorkItemsByAgent, type UnifiedAgentGroup } from './work-items';
export {
  UnifiedWorkHoverCard,
  UnifiedWorkRow,
  UnifiedManageBar,
  UnifiedArchiveDialog,
  getInlineProgress,
  type UnifiedWorkRowProps,
  type InlineProgress,
} from './UnifiedWorkRow';
export {
  UnifiedAgentWorkRail,
  UnifiedTaskListRail,
  type UnifiedAgentWorkRailProps,
  type UnifiedTaskListRailProps,
} from './UnifiedWorkRail';
export type {
  UnifiedWorkKind,
  UnifiedWorkTone,
  UnifiedAgentRef,
  UnifiedWorkItem,
  UnifiedAgentNode,
  UnifiedWorkRailTranslate,
  RenderAgentAvatar,
} from './types';
