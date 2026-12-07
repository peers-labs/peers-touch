import { AgentCommandSuggestions, type AgentCommandSuggestionsProps } from '@peers-touch/ui';

export function AgentCommandPalette({ items, activeIndex, label, onSelect, inspection, onDismissInspection }: AgentCommandSuggestionsProps) {
  return <AgentCommandSuggestions items={items} activeIndex={activeIndex} label={label}
    onSelect={onSelect} inspection={inspection} onDismissInspection={onDismissInspection} />;
}
