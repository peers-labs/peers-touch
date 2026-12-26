import { useId, useRef, type ReactNode } from 'react';
import { IconButton } from './actions';
import { Icon, type IconProps } from './icon';
import { TextField } from './fields';
import { VirtualList } from './data';
import { Popover } from './overlays';
import './conversation-tools.css';

export interface ConversationSearchResult {
  id: string;
  label: string;
  description?: string;
}
export interface ConversationTool {
  id: string;
  iconId: IconProps['iconId'];
  label: string;
}
export interface ConversationToolsProps {
  tools: readonly ConversationTool[];
  onOpenTool: (id: string) => void;
  /** Optional leading cluster rendered above search and tool tiles. */
  topActions?: ReactNode;
  label: string;
  searchOpen: boolean;
  onSearchOpenChange: (open: boolean) => void;
  query: string;
  onQueryChange: (query: string) => void;
  results: readonly ConversationSearchResult[];
  activeId: string | null;
  onLocate: (id: string) => void;
  searchLabel: string;
  placeholder: string;
  resultsLabel: string;
  emptyLabel: string;
  closeLabel: string;
}

/** A single rail and its left-anchored search drawer; the host owns search facts. */
export function ConversationTools({
  tools, onOpenTool, topActions, label, searchOpen, onSearchOpenChange, query, onQueryChange,
  results, activeId, onLocate, searchLabel, placeholder, resultsLabel, emptyLabel, closeLabel,
}: ConversationToolsProps) {
  const listId = useId();
  const railRef = useRef<HTMLElement | null>(null);
  const activeIndex = Math.max(0, results.findIndex(item => item.id === activeId));
  const move = (delta: number) => {
    if (results.length) onLocate(results[(activeIndex + delta + results.length) % results.length].id);
  };
  return <nav ref={railRef} className="pt-conversation-tools" aria-label={label}
    data-search-open={searchOpen ? 'true' : 'false'}
    data-pt-workbench-rail data-pt-wb-rail>
    {topActions}
    {topActions ? <span className="pt-conversation-tools-separator" aria-hidden="true" /> : null}
    <Popover open={searchOpen} onOpenChange={onSearchOpenChange} placement="left"
      positionAnchor={railRef.current} gap={8}
      label={searchLabel} className="pt-conversation-search-drawer"
      content={<div role="search" aria-label={searchLabel} data-pt-agent-search>
        <div className="pt-conversation-search-input">
          <TextField autoFocus density="compact" appearance="search"
            leading={<Icon iconId="search" size={14} />}
            aria-label={placeholder} placeholder={placeholder} value={query}
            onValueChange={onQueryChange}
            onKeyDown={event => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === 'Enter' || event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                move(event.key === 'ArrowUp' || event.shiftKey ? -1 : 1);
              }
            }} />
          <IconButton actionId="conversation.search.close" iconId="close" iconSize={14}
            label={closeLabel} emphasis="quiet" density="compact"
            onActivate={() => onSearchOpenChange(false)} />
        </div>
        <div className="pt-conversation-search-status" role="status" aria-label={resultsLabel}>
          {query.trim() ? `${results.length ? activeIndex + 1 : 0} / ${results.length}` : placeholder}
        </div>
        {results.length ? <VirtualList items={results} itemKey={item => item.id}
          rowHeight={56} height={Math.min(336, results.length * 56)} scrollToIndex={activeIndex}
          role="listbox" aria-label={resultsLabel} aria-activedescendant={`${listId}-${activeIndex}`}
          tabIndex={0} onKeyDown={event => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault(); move(event.key === 'ArrowUp' ? -1 : 1);
            } else if (event.key === 'Enter') { event.preventDefault(); move(0); }
          }}
          renderItem={(item, index) => <button type="button" role="option" tabIndex={-1}
            id={`${listId}-${index}`} aria-selected={item.id === activeId}
            data-pt-agent-search-result={item.id} className="pt-conversation-search-result"
            title={item.label} onClick={() => onLocate(item.id)}>
            <span className="pt-conversation-search-result-label">{item.label}</span>
            {item.description && <span className="pt-conversation-search-result-meta">{item.description}</span>}
          </button>} />
          : query.trim() && <div className="pt-conversation-search-empty">{emptyLabel}</div>}
      </div>}>
      <IconButton actionId="conversation.search" iconId="search" iconSize={16}
        label={searchLabel} emphasis="quiet" density="compact" data-pt-agent-search-trigger
        data-pt-workbench-rail-item="search" data-pt-wb-rail-item="search" />
    </Popover>
    {tools.map(tool => <IconButton key={tool.id} actionId={`wb.rail.${tool.id}`}
      iconId={tool.iconId} iconSize={16} label={tool.label} emphasis="quiet" density="compact"
      data-pt-workbench-rail-item={tool.id} data-pt-wb-rail-item={tool.id}
      onActivate={() => onOpenTool(tool.id)} />)}
  </nav>;
}
