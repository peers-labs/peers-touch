/**
 * @peers-touch/ui-composite — public entry point.
 *
 * The complete Search surface is exported from this barrel. Hosts must NOT
 * deep-path import internal files (test utilities, CSS modules, or type-only
 * siblings of a component). See module-layout.md §3 for the boundary.
 */

export type { CompositeTranslate } from './i18n';
export type { RegionKey, SurfaceHooks } from './hooks';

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
