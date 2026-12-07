/// <reference lib="es2022.intl" />
import {
  forwardRef, useEffect, useId, useMemo, useRef, useState,
  type CSSProperties, type HTMLAttributes, type KeyboardEvent, type RefObject,
} from 'react';
import { VirtualList } from './data';
import { Popover } from './overlays';
import './conversation-index.css';

export interface ConversationIndexItem {
  id: string;
  label: string;
  description?: string;
}
export interface ConversationIndexProps {
  items: readonly ConversationIndexItem[];
  activeId?: string | null;
  onNavigate: (id: string) => void;
  label: string;
  listLabel: string;
  disabled?: boolean;
}
const ROW_HEIGHT = 34;
const summarySegments = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
/** The visual summary is bounded; the destination keeps the original text. */
function requestSummary(label: string): string {
  const characters = Array.from(summarySegments.segment(label), item => item.segment);
  return characters.length > 25 ? `${characters.slice(0, 25).join('')}...` : label;
}
const clamp = (index: number, count: number) => Math.max(0, Math.min(count - 1, index));
function nextIndex(event: KeyboardEvent, index: number, count: number): number | null {
  switch (event.key) {
    case 'ArrowDown': case 'ArrowRight': return clamp(index + 1, count);
    case 'ArrowUp': case 'ArrowLeft': return clamp(index - 1, count);
    case 'Home': return 0;
    case 'End': return count - 1;
    case 'PageDown': return clamp(index + 8, count);
    case 'PageUp': return clamp(index - 8, count);
    default: return null;
  }
}
function IndexList({
  items, activeId, onNavigate, label, selected, onSelect, listRef, onEnter, onLeave,
}: Pick<ConversationIndexProps, 'items' | 'activeId' | 'onNavigate' | 'label'> & {
  selected: number; onSelect: (index: number) => void;
  listRef: RefObject<HTMLDivElement | null>;
  onEnter: () => void; onLeave: () => void;
}) {
  const listId = useId();
  return <div ref={listRef} className="pt-conversation-index-list" onPointerEnter={onEnter} onPointerLeave={onLeave}>
    <VirtualList items={items} itemKey={item => item.id} rowHeight={ROW_HEIGHT}
      height={Math.min(408, items.length * ROW_HEIGHT)} scrollToIndex={selected}
      role="listbox" tabIndex={0} aria-label={label} aria-activedescendant={`${listId}-${selected}`}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing) return;
        const next = nextIndex(event, selected, items.length);
        if (next !== null) { event.preventDefault(); onSelect(next); }
        else if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault(); onNavigate(items[selected].id);
        }
      }}
      renderItem={(item, index) => <button type="button" role="option" tabIndex={-1}
        id={`${listId}-${index}`} aria-selected={index === selected}
        aria-setsize={items.length} aria-posinset={index + 1}
        data-pt-conversation-index-item={item.id} data-current={item.id === activeId || undefined}
        className="pt-conversation-index-row" title={item.label} aria-label={item.label}
        onPointerMove={() => onSelect(index)} onClick={() => onNavigate(item.id)}>
        <span className="pt-conversation-index-row-text">{requestSummary(item.label)}</span>
      </button>} />
  </div>;
}
/** One compact request rail; hovering or activating it reveals the same request list. */
export function ConversationIndex({
  items, activeId, onNavigate, label, listLabel, disabled = false,
}: ConversationIndexProps) {
  const [open, setOpen] = useState(false);
  const [inputMode, setInputMode] = useState<'pointer' | 'keyboard'>('pointer');
  const [cursor, setCursor] = useState<number | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const restoringFocus = useRef(false);
  const listRef = useRef<HTMLDivElement>(null);
  const count = items.length;
  const activeIndex = Math.max(0, items.findIndex(item => item.id === activeId));
  const ticks = useMemo(() => {
    const size = Math.min(count, 24);
    return Array.from({ length: size }, (_, index) => size <= 1 ? 0 : Math.round(index * (count - 1) / (size - 1)));
  }, [count]);
  const currentTick = ticks.reduce((nearest, tick) => (
    Math.abs(tick - activeIndex) < Math.abs(nearest - activeIndex) ? tick : nearest
  ), ticks[0]);
  const cancelClose = () => {
    if (closeTimer.current !== null) clearTimeout(closeTimer.current);
    closeTimer.current = null;
  };
  const reveal = () => { cancelClose(); if (!disabled) setOpen(true); };
  const leave = () => {
    cancelClose();
    closeTimer.current = setTimeout(() => { closeTimer.current = null; setOpen(false); }, 160);
  };
  useEffect(() => cancelClose, []);
  const navigate = (id: string) => {
    cancelClose();
    restoringFocus.current = listRef.current?.contains(document.activeElement) ?? false;
    setOpen(false); setCursor(null); onNavigate(id);
  };
  if (!count) return null;
  const selected = clamp(cursor ?? activeIndex, count);
  return <nav className="pt-conversation-index" aria-label={label}
    data-pt-conversation-index data-count={count} data-disabled={disabled || undefined}>
    <Popover open={open} onOpenChange={value => {
      cancelClose();
      if (!value) restoringFocus.current = listRef.current?.contains(document.activeElement) ?? false;
      setOpen(value && !disabled);
      if (!value) setCursor(null);
    }}
      placement="right" label={listLabel} className="pt-conversation-index-popover" inputMode={inputMode}

      content={<IndexList items={items} activeId={activeId} label={listLabel}
        selected={selected} onSelect={setCursor} listRef={listRef}
        onNavigate={navigate} onEnter={cancelClose} onLeave={leave} />}>
      <div className="pt-conversation-index-rail" role="slider" tabIndex={disabled ? -1 : 0}
        aria-label={label} aria-orientation="vertical" aria-disabled={disabled || undefined}
        aria-valuemin={1} aria-valuemax={count} aria-valuenow={selected + 1}
        aria-valuetext={items[selected].label}
        data-pt-conversation-index-target={items[selected].id}
        style={{ '--pt-index-height': `${Math.max(36, Math.min(216, ticks.length * 14 + 16))}px` } as CSSProperties}
        onPointerEnter={() => { restoringFocus.current = false; setInputMode('pointer'); reveal(); }}
        onPointerLeave={leave}

        onBlur={() => { restoringFocus.current = false; }}
        onFocus={() => {
          if (restoringFocus.current) { restoringFocus.current = false; return; }
          reveal();
        }}
        onKeyDown={event => {
          if (disabled || event.nativeEvent.isComposing) return;
          const next = nextIndex(event, selected, count);
          if (next !== null) {
            event.preventDefault(); setInputMode('keyboard'); reveal(); setCursor(next);
          }
          else if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault(); navigate(items[selected].id);
          } else if (event.key === 'Escape') { setOpen(false); setCursor(null); }
        }}>
        {ticks.map(index => <span key={index} aria-hidden="true" className="pt-conversation-index-tick"
          data-current={index === currentTick || undefined} />)}
      </div>
    </Popover>
  </nav>;
}
/** A destination highlights without changing message geometry. */
export const ConversationIndexTarget = forwardRef<HTMLDivElement,
  HTMLAttributes<HTMLDivElement> & { located?: boolean }
>(function ConversationIndexTarget({ located, className = '', ...props }, ref) {
  return <div {...props} ref={ref} className={`pt-conversation-index-target ${className}`}
    data-located={located || undefined} />;
});
