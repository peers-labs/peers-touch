/**
 * ModuleGantry — the ONE module frame for every module top bar.
 *
 * Architecture: docs/client/common/ui-identity/component-architecture.md
 * Symmetry contract: docs/client/common/ui-identity/layout.md §4.1
 *
 * The gantry owns geometry, axes, the search open/swap and narrow collapse.
 * Modules only inject tabs / search / actions. `preset` selects the two owned
 * layouts of the same frame — `bar` for content-area module homes and `rail`
 * for narrow catalog rails — never two independent implementations.
 *
 * Rail props mirror the proven catalog-rail contract (search-swap, compact
 * node). Bar props mirror the former ScopeBar contract (always-inline search).
 */
import { type KeyboardEvent, type ReactNode } from 'react';
import { Icon, IconButton, Segmented, SubBar, TextField } from '@peers-touch/ui';
import './module-gantry.css';

export interface GantryTab<V extends string = string> {
  value: V;
  label: ReactNode;
  leading?: ReactNode;
  /** Forwarded to the underlying Segmented option (e.g. aria-label). */
  attributes?: Record<string, unknown>;
}

export interface GantryInlineSearch {
  query: string;
  onQueryChange: (query: string) => void;
  placeholder: string;
  label: string;
  fieldClassName?: string;
}

export interface ModuleGantryProps<V extends string = string> {
  preset?: 'bar' | 'rail';
  /**
   * Density skin. `default` is the canonical module rhythm. `chrome` is the
   * denser geometry used where the frame shares a row with the native titlebar
   * traffic-light band (the chat rail / settings band); its pixel values are
   * owned by the frame stylesheet, never re-declared by page CSS.
   */
  density?: 'default' | 'chrome';
  className?: string;
  ariaLabel?: string;
  disabled?: boolean;
  /** Mark the frame as a Tauri window drag region (`true` or a depth value). */
  dragRegion?: boolean | 'deep';
  /** Forwarded when a parent WindowDragRegion clones this component. */
  'data-tauri-drag-region'?: string | boolean;

  // Tabs (both presets). Bar uses value/onChange; rail uses tabValue/onTabChange.
  tabs?: readonly GantryTab<V>[];
  value?: V;
  onChange?: (value: V) => void;
  tabValue?: V;
  onTabChange?: (value: V) => void;
  tabsAriaLabel?: string;
  tabsClassName?: string;
  /** Rail fills width; bar hugs content with edge fade scroll. */
  tabsFullWidth?: boolean;
  /** Bar preset: add the shared `pt-scope-island` segmented skin. */
  scopeIsland?: boolean;

  // Bar: always-visible inline search.
  search?: GantryInlineSearch;

  // Arbitrary extension buttons / menus injected by the module (any count).
  actions?: ReactNode;

  // Rail: toggle search tile that swaps the row to a field.
  searchOpen?: boolean;
  onSearchOpenChange?: (open: boolean) => void;
  query?: string;
  onQueryChange?: (query: string) => void;
  searchLabel?: string;
  searchPlaceholder?: string;
  searchActionId?: string;
  closeActionId?: string;
  closeLabel?: string;
  searchReveal?: boolean;
  searchAutoFocus?: boolean;
  searchFieldClassName?: string;
  searchValueDataAttr?: string;
  onCloseSearch?: () => void;
  searchButtonClassName?: string;
  closeClassName?: string;

  // Rail narrow/compact adaptive node (current-tab menu replaces tabs+tiles).
  compact?: boolean;
  compactNode?: ReactNode;
}

function joinClass(...parts: Array<string | undefined | false>): string {
  return parts.filter(Boolean).join(' ');
}

function TabIsland<V extends string>({ props, fullWidth }: { props: ModuleGantryProps<V>; fullWidth: boolean }) {
  const tabs = props.tabs;
  if (!tabs || tabs.length === 0) return null;
  const value = props.preset === 'rail' ? props.tabValue : props.value;
  const change = props.preset === 'rail' ? props.onTabChange : props.onChange;
  return (
    <Segmented<V>
      label={props.tabsAriaLabel}
      aria-label={props.tabsAriaLabel}
      density="compact"
      fullWidth={fullWidth}
      scrollable={!fullWidth}
      className={joinClass(props.scopeIsland ? 'pt-scope-island' : undefined, props.tabsClassName)}
      value={value}
      disabled={props.disabled}
      onValueChange={next => { if (next) change?.(next); }}
      options={tabs.map(tab => ({
        value: tab.value,
        label: tab.label,
        leading: tab.leading,
        attributes: tab.attributes,
      }))}
    />
  );
}

export function ModuleGantry<V extends string = string>(props: ModuleGantryProps<V>) {
  const { preset = 'bar', density = 'default', className, ariaLabel, disabled, value } = props;
  const densityClass = density === 'chrome' ? 'pt-module-gantry--chrome' : undefined;
  const injectedDrag = props['data-tauri-drag-region'];
  const dragValue = props.dragRegion
    ? (props.dragRegion === true ? '' : props.dragRegion)
    : injectedDrag;
  const dragAttr = dragValue !== undefined
    ? { 'data-tauri-drag-region': dragValue === true ? '' : dragValue }
    : {};

  if (preset === 'rail') {
    const searchOpen = Boolean(props.searchOpen);
    const close = () => {
      if (props.onCloseSearch) props.onCloseSearch();
      else props.onSearchOpenChange?.(false);
    };
    const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        close();
      }
    };
    const valueDataProps: Record<string, string> = props.searchValueDataAttr
      ? { [props.searchValueDataAttr]: props.query ?? '' }
      : { 'data-rail-search-value': props.query ?? '' };

    return (
      <header
        {...dragAttr}
        className={joinClass('pt-module-gantry pt-module-gantry--rail pt-catalog-rail-header', densityClass, className)}
        aria-label={ariaLabel}
        data-rail-search={searchOpen ? 'active' : 'idle'}
      >
        {searchOpen ? (
          <>
            <span className="pt-catalog-rail-search">
              <TextField
                appearance="search"
                density="compact"
                reveal={props.searchReveal}
                frameClassName={joinClass('pt-catalog-rail-search-field', props.searchFieldClassName)}
                leading={<Icon iconId="search" size={14} />}
                clearable
                autoFocus={props.searchAutoFocus ?? true}
                aria-label={props.searchLabel}
                placeholder={props.searchPlaceholder ?? props.searchLabel}
                value={props.query}
                onValueChange={props.onQueryChange}
                onClear={() => props.onQueryChange?.('')}
                onKeyDown={handleKeyDown}
                {...valueDataProps}
              />
            </span>
            <IconButton
              actionId={props.closeActionId ?? 'catalog.rail-search-close'}
              iconId="close"
              iconSize={15}
              density="compact"
              className={joinClass('pt-catalog-rail-close', props.closeClassName)}
              label={props.closeLabel ?? 'Close'}
              emphasis="quiet"
              onActivate={close}
            />
          </>
        ) : props.compact ? (
          props.compactNode
        ) : (
          <>
            <div className="pt-catalog-rail-tabs">
              <TabIsland props={props} fullWidth={props.tabsFullWidth ?? true} />
            </div>
            {props.searchLabel ? (
              <IconButton
                actionId={props.searchActionId ?? 'catalog.rail-search'}
                iconId="search"
                iconSize={15}
                density="compact"
                className={joinClass('pt-catalog-rail-search-btn', props.searchButtonClassName)}
                label={props.searchLabel}
                emphasis="quiet"
                aria-expanded={searchOpen}
                onActivate={() => props.onSearchOpenChange?.(true)}
              />
            ) : null}
            {props.actions}
          </>
        )}
      </header>
    );
  }

  const search = props.search;
  return (
    <SubBar
      {...dragAttr}
      className={joinClass('pt-module-gantry pt-module-gantry--bar pt-scope-bar', densityClass, className)}
      containerName="module-gantry"
      aria-label={ariaLabel}
      leading={<TabIsland props={props} fullWidth={false} />}
      trailing={
        <>
          {search ? (
            <label
              className="pt-scope-wrap"
              onClick={event => {
                if (!(event.target as HTMLElement).closest('input,button,a')) {
                  (event.currentTarget.querySelector('input') as HTMLInputElement | null)?.focus();
                }
              }}
            >
              <TextField
                className={joinClass('pt-scope-search', search.fieldClassName)}
                aria-label={search.label}
                data-scope-search={value}
                placeholder={search.placeholder}
                value={search.query}
                onValueChange={search.onQueryChange}
                clearable
                onClear={() => search.onQueryChange('')}
                leading={<Icon iconId="search" size={15} />}
                appearance="search"
                disabled={disabled}
              />
            </label>
          ) : null}
          {props.actions}
        </>
      }
    />
  );
}
