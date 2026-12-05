import { ConversationTools, type ConversationToolsProps } from '@peers-touch/ui';

export function WorkbenchRail({
  tools, onOpenTool, label, searchOpen, onSearchOpenChange, query, onQueryChange,
  results, activeId, onLocate, searchLabel, placeholder, resultsLabel, emptyLabel, closeLabel,
}: ConversationToolsProps) {
  return <ConversationTools tools={tools} onOpenTool={onOpenTool} label={label}
    searchOpen={searchOpen} onSearchOpenChange={onSearchOpenChange}
    query={query} onQueryChange={onQueryChange} results={results} activeId={activeId}
    onLocate={onLocate} searchLabel={searchLabel} placeholder={placeholder}
    resultsLabel={resultsLabel} emptyLabel={emptyLabel} closeLabel={closeLabel} />;
}
