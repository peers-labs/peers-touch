import { useEffect, useId, useMemo, useState, type KeyboardEvent } from 'react';
import './command-suggestions.css';

export interface CommandSuggestion {
  id: string; token: string; description?: string;
  version?: string; disabled?: boolean; reason?: string;
}
export interface CommandInspection {
  title: string;
  items: readonly CommandSuggestion[];
  snapshotId?: string;
  snapshotLabel?: string;
  state?: string;
  stateLabel?: string;
  emptyText?: string;
}
export interface AgentCommandSuggestionsProps {
  items: readonly CommandSuggestion[]; activeIndex: number | null; label: string;
  onSelect: (item: CommandSuggestion) => void;
  inspection?: CommandInspection;
  onDismissInspection?: () => void;
}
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
  const dismiss = () => { setDismissed(text); setActiveIndex(null); };
  const select = (item: CommandSuggestion) => { dismiss(); onSelect(item); };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!visible.length || event.nativeEvent.isComposing) return false;
    if (event.key === 'Escape') { event.preventDefault(); dismiss(); return true; }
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
  return { items: visible, activeIndex, select, dismiss, onKeyDown };
}
/** Stays inside the composer; suggestions never take typing focus. */
export function AgentCommandSuggestions({ items, activeIndex, label, onSelect, inspection, onDismissInspection }: AgentCommandSuggestionsProps) {
  const id = useId();
  if (inspection) return <div role="region" aria-label={inspection.title}
    className="pt-command-suggestions" data-pt-agent-command-palette
    data-command-palette-view={inspection.title.slice(1)}
    data-capability-projection-state={inspection.state}
    data-capability-snapshot-id={inspection.snapshotId}
    onKeyDown={event => {
      if (event.key === 'Escape' && !event.nativeEvent.isComposing && onDismissInspection) {
        event.preventDefault();
        event.stopPropagation();
        onDismissInspection();
      }
    }}>
    <div className="pt-command-inspection-header">
      <strong>{inspection.title}</strong>
      {inspection.snapshotLabel && <span title={inspection.snapshotId}>{inspection.snapshotLabel}</span>}
      {inspection.stateLabel && <span role="status">{inspection.stateLabel}</span>}
    </div>
    {inspection.items.length ? inspection.items.map((item, index) => <button
      key={item.id} id={`${id}-${index}`} type="button" className="pt-command-suggestion"
      data-command-capability-id={item.id} disabled={item.disabled}
      title={item.reason || item.description} tabIndex={item.disabled ? -1 : 0}
      onMouseDown={event => event.preventDefault()} onClick={() => { if (!item.disabled) onSelect(item); }}>
      <strong>{item.token}</strong><span>{item.reason || item.description}</span>
      {item.version && <small>v{item.version}</small>}
    </button>) : <p className="pt-command-inspection-empty">{inspection.emptyText}</p>}
  </div>;
  if (!items.length) return null;
  return <div role="listbox" aria-label={label} className="pt-command-suggestions" data-pt-agent-command-palette>
    {items.map((item, index) => <button key={item.id} id={`${id}-${index}`} type="button" role="option"
      aria-selected={index === activeIndex} className="pt-command-suggestion" tabIndex={-1}
      data-command-id={item.id} onMouseDown={event => event.preventDefault()} onClick={() => onSelect(item)}>
      <strong>/{item.token}</strong><span>{item.description}</span>
    </button>)}
  </div>;
}
