import { useEffect, useId, useMemo, useState, type KeyboardEvent } from 'react';
import './command-suggestions.css';

export interface CommandSuggestion { id: string; token: string; description?: string }
/** A lone slash, a path, unknown commands and prose remain ordinary text. */
export function matchingCommandSuggestions(text: string, candidates: readonly CommandSuggestion[]): CommandSuggestion[] {
  if (!/^\/[a-z][a-z0-9-]*$/i.test(text)) return [];
  const prefix = text.slice(1).toLowerCase();
  return candidates.filter(item => item.token.toLowerCase().startsWith(prefix)).slice(0, 8);
}
export function useCommandSuggestions(text: string, candidates: readonly CommandSuggestion[], onSelect: (item: CommandSuggestion) => void) {
  const items = useMemo(() => matchingCommandSuggestions(text, candidates), [text, candidates]);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  useEffect(() => { setActiveIndex(null); }, [text]);
  const visible = dismissed === text ? [] : items;
  const select = (item: CommandSuggestion) => { setDismissed(text); setActiveIndex(null); onSelect(item); };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!visible.length || event.nativeEvent.isComposing) return false;
    if (event.key === 'Escape') { event.preventDefault(); setDismissed(text); return true; }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex(current => current === null ? (event.key === 'ArrowDown' ? 0 : visible.length - 1)
        : (current + (event.key === 'ArrowDown' ? 1 : -1) + visible.length) % visible.length);
      return true;
    }
    if (event.key === 'Tab' || event.key === 'Enter' && activeIndex !== null && !event.shiftKey) {
      event.preventDefault(); select(visible[activeIndex ?? 0]); return true;
    }
    return false;
  };
  return { items: visible, activeIndex, select, onKeyDown };
}
/** Stays inside the composer; suggestions never take typing focus. */
export function AgentCommandSuggestions({ items, activeIndex, label, onSelect }: {
  items: readonly CommandSuggestion[]; activeIndex: number | null; label: string;
  onSelect: (item: CommandSuggestion) => void;
}) {
  const id = useId();
  if (!items.length) return null;
  return <div role="listbox" aria-label={label} className="pt-command-suggestions" data-pt-agent-command-palette>
    {items.map((item, index) => <button key={item.id} id={`${id}-${index}`} type="button" role="option"
      aria-selected={index === activeIndex} className="pt-command-suggestion" tabIndex={-1}
      data-command-id={item.id} onMouseDown={event => event.preventDefault()} onClick={() => onSelect(item)}>
      <strong>/{item.token}</strong><span>{item.description}</span>
    </button>)}
  </div>;
}
