/**
 * Moments gantry skin hooks.
 *
 * The frame geometry and behavior belong to the shared `ModuleGantry`; these
 * names are the legacy north-star `sk-*` selectors that anchor the Moments
 * page CSS and source/e2e contracts. They are owned by the Moments domain
 * layer (alongside `moments.css`) so desktop pages reference the vocabulary
 * instead of hardcoding `sk-*` literals.
 */
export const MOMENTS_GANTRY_HOOKS = {
  /** Root class of the bar preset gantry. */
  root: 'sk-moments-subbar',
  /** Tabs Segmented island skin. */
  tabsIsland: 'sk-scope-island',
  /** Inline search field skin. */
  searchField: 'sk-scope-search',
  /** Compose / create-circle action tile. */
  addButton: 'sk-subbar-add',
} as const;
