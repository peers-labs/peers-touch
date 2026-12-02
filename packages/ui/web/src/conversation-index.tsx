import {
  forwardRef, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState,
  type CSSProperties, type HTMLAttributes, type KeyboardEvent, type PointerEvent,
} from 'react';
import { geometry } from '@peers-touch/ui-tokens';
import { IconButton } from './actions';
import { VirtualList } from './data';
import { Popover, Tooltip } from './overlays';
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
function IndexPreview({ item, ordinal }: { item: ConversationIndexItem; ordinal: string }) {
  return <div className="pt-conversation-index-preview">
    <span className="pt-conversation-index-ordinal">{ordinal}</span>
    <strong>{item.label}</strong>
    {item.description && <p>{item.description}</p>}
  </div>;
}
function IndexList({
  items, activeId, onNavigate, label,
}: Pick<ConversationIndexProps, 'items' | 'activeId' | 'onNavigate' | 'label'>) {
  const listId = useId();
  const [cursor, setCursor] = useState(() => Math.max(0, items.findIndex(item => item.id === activeId)));
  const selected = clamp(cursor, items.length);
  return <div className="pt-conversation-index-list">
    <header><strong>{label}</strong><span>{items.length}</span></header>
    <VirtualList items={items} itemKey={item => item.id}
      rowHeight={geometry.conversationIndex.rowHeight}
      height={Math.min(geometry.conversationIndex.listHeight, items.length * geometry.conversationIndex.rowHeight)}
      scrollToIndex={selected}
      role="listbox" tabIndex={0} aria-label={label}
      aria-activedescendant={`${listId}-${selected}`}
      onKeyDown={event => {
        const next = nextIndex(event, selected, items.length);
        if (next !== null) { event.preventDefault(); setCursor(next); }
        else if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault(); onNavigate(items[selected].id);
        }
      }}
      renderItem={(item, index) => <button type="button" role="option" tabIndex={-1}
        id={`${listId}-${index}`} aria-selected={index === selected}
        aria-setsize={items.length} aria-posinset={index + 1}
        data-pt-conversation-index-item={item.id}
        data-current={item.id === activeId || undefined}
        className="pt-conversation-index-row"
        onPointerMove={() => setCursor(index)}
        onClick={() => onNavigate(item.id)}>
        <span className="pt-conversation-index-number">{index + 1}</span>
        <span className="pt-conversation-index-row-text"><strong>{item.label}</strong>
          {item.description && <span>{item.description}</span>}
        </span>
      </button>} />
  </div>;
}
/** A bounded visual index. The app supplies message identity and owns scrolling. */
export function ConversationIndex({
  items, activeId, onNavigate, label, listLabel, disabled = false,
}: ConversationIndexProps) {
  const [listOpen, setListOpen] = useState(false);
  const [hovered, setHovered] = useState<number | null>(null);
  const [keyboardIndex, setKeyboardIndex] = useState<number | null>(null);
  const [anchorPoint, setAnchorPoint] = useState<{ x: number; y: number }>();
  const railRef = useRef<HTMLDivElement>(null);
  const railBounds = useRef<DOMRect | null>(null);
  const pointerFrame = useRef<number | null>(null);
  const pointerY = useRef(0);
  const activeIndex = useMemo(
    () => Math.max(0, items.findIndex(item => item.id === activeId)), [items, activeId],
  );
  const count = items.length;
  const focused = hovered ?? keyboardIndex;
  const cursor = clamp(focused ?? activeIndex, count);
  const preview = count ? items[cursor] : undefined;
  const ticks = useMemo(() => {
    const size = Math.min(count, geometry.conversationIndex.maximumTicks);
    return Array.from({ length: size }, (_, index) => (
      size <= 1 ? 0 : Math.round(index * (count - 1) / (size - 1))
    ));
  }, [count]);
  const currentTick = ticks.reduce((nearest, tick) => (
    Math.abs(tick - activeIndex) < Math.abs(nearest - activeIndex) ? tick : nearest
  ), ticks[0]);
  const cancelPointerFrame = useCallback(() => {
    if (pointerFrame.current !== null) cancelAnimationFrame(pointerFrame.current);
    pointerFrame.current = null;
  }, []);
  useEffect(() => cancelPointerFrame, [cancelPointerFrame]);
  useLayoutEffect(() => {
    const rail = railRef.current;
    if (!rail) return;
    const observer = new ResizeObserver(() => { railBounds.current = rail.getBoundingClientRect(); });
    observer.observe(rail);
    return () => observer.disconnect();
  }, [count > 0]);
  const pointAt = (event: PointerEvent<HTMLDivElement>) => {
    const bounds = railBounds.current ?? event.currentTarget.getBoundingClientRect();
    railBounds.current = bounds;
    const ratio = Math.max(0, Math.min(1, (event.clientY - bounds.top) / bounds.height));
    return clamp(Math.round(ratio * Math.max(0, count - 1)), count);
  };
  const reveal = (index: number) => {
    const bounds = railBounds.current;
    setHovered(index);
    if (bounds) {
      const y = bounds.top + (count <= 1 ? bounds.height / 2 : index / (count - 1) * bounds.height);
      setAnchorPoint(previous => previous?.x === bounds.right && previous.y === y
        ? previous : { x: bounds.right, y });
    }
  };
  const navigate = (id: string) => {
    cancelPointerFrame(); setHovered(null); setKeyboardIndex(null); setListOpen(false);
    onNavigate(id);
  };
  if (count === 0) return null;
  return <nav className="pt-conversation-index" aria-label={label}
    data-pt-conversation-index data-count={count} data-disabled={disabled || undefined}>
    <Popover open={listOpen} onOpenChange={setListOpen} placement="right"
      label={listLabel} className="pt-conversation-index-popover"
      content={<IndexList items={items} activeId={activeId} label={listLabel} onNavigate={navigate} />}>
      <IconButton actionId="conversation.index.list" iconId="list" label={listLabel}
        emphasis="quiet" density="compact"
        availability={disabled ? { kind: 'disabled', reason: label } : undefined} />
    </Popover>
    <Tooltip open={!disabled && !listOpen && focused !== null} anchorPoint={anchorPoint}
      placement="right" contentClassName="pt-conversation-index-tooltip"
      label={preview && <IndexPreview item={preview} ordinal={`${cursor + 1} / ${count}`} />}>
      <div ref={railRef} className="pt-conversation-index-rail"
        role="slider" tabIndex={disabled ? -1 : 0}
        aria-label={label} aria-orientation="vertical" aria-disabled={disabled || undefined}
        aria-valuemin={1} aria-valuemax={count} aria-valuenow={cursor + 1}
        aria-valuetext={preview?.label}
        data-pt-conversation-index-target={preview?.id}
        onPointerEnter={event => {
          if (disabled || event.pointerType === 'touch') return;
          railBounds.current = event.currentTarget.getBoundingClientRect();
          reveal(pointAt(event));
        }}
        onPointerMove={event => {
          if (disabled || event.pointerType === 'touch') return;
          pointerY.current = event.clientY;
          if (pointerFrame.current !== null) return;
          pointerFrame.current = requestAnimationFrame(() => {
            pointerFrame.current = null;
            const bounds = railBounds.current;
            if (!bounds) return;
            const ratio = Math.max(0, Math.min(1, (pointerY.current - bounds.top) / bounds.height));
            reveal(clamp(Math.round(ratio * Math.max(0, count - 1)), count));
          });
        }}
        onPointerLeave={() => { cancelPointerFrame(); setHovered(null); railBounds.current = null; }}
        onClick={event => {
          if (disabled) return;
          const bounds = event.currentTarget.getBoundingClientRect();
          const index = event.detail === 0 ? cursor : clamp(Math.round(
            (event.clientY - bounds.top) / bounds.height * Math.max(0, count - 1),
          ), count);
          navigate(items[index].id);
        }}
        onFocus={() => { setAnchorPoint(undefined); setKeyboardIndex(activeIndex); }}
        onBlur={() => setKeyboardIndex(null)}
        onKeyDown={event => {
          if (disabled) return;
          const next = nextIndex(event, cursor, count);
          if (next !== null) { event.preventDefault(); setKeyboardIndex(next); setHovered(null); }
          else if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault(); navigate(items[cursor].id);
          } else if (event.key === 'Escape') {
            event.stopPropagation(); setKeyboardIndex(null); setHovered(null);
          }
        }}>
        {ticks.map(index => {
          const distance = focused === null ? Infinity : Math.abs(index - cursor) / Math.max(1, count / ticks.length);
          return <span key={index} aria-hidden="true" className="pt-conversation-index-tick"
            data-current={index === currentTick || undefined} data-lens={distance < 4 || undefined}
            style={{
              top: `${count <= 1 ? 50 : index / (count - 1) * 100}%`,
              '--pt-index-scale': focused === null ? 1 : 1 + 1.6 * Math.max(0, 1 - distance / 4),
            } as CSSProperties} />;
        })}
      </div>
    </Tooltip>
  </nav>;
}
/** A destination highlights without changing message geometry. */
export const ConversationIndexTarget = forwardRef<HTMLDivElement,
  HTMLAttributes<HTMLDivElement> & { located?: boolean }
>(function ConversationIndexTarget({ located, className = '', ...props }, ref) {
  return <div {...props} ref={ref} className={`pt-conversation-index-target ${className}`}
    data-located={located || undefined} />;
});
