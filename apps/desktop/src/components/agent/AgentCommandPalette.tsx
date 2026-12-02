import { AgentCommandSuggestions, type CommandSuggestion } from '@peers-touch/ui';

export function AgentCommandPalette({ items, activeIndex, label, onSelect }: {
  items: readonly CommandSuggestion[]; activeIndex: number | null; label: string;
  onSelect: (item: CommandSuggestion) => void;
}) {
  return <AgentCommandSuggestions items={items} activeIndex={activeIndex} label={label} onSelect={onSelect} />;
}
