import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { ActionGroup, Button, IconButton } from './actions';

export interface ReorderableListProps<T> {
  items: readonly T[];
  itemKey: (item: T) => string;
  itemLabel?: (item: T) => string;
  renderItem: (item: T) => ReactNode;
  renderActions?: (item: T, index: number) => ReactNode;
  onOrderChange: (items: T[]) => void;
  label: string;
  density?: 'comfortable' | 'compact';
  /** A composed row may own its complete content geometry and feedback. */
  appearance?: 'list' | 'content';
  /** Row hold permits normal scrolling until activation; handles remain keyboard reachable. */
  activation?: 'handle' | 'long-press';
  disabledReason?: string;
  labels?: {
    handle?: string; instructions?: string; moveUp?: string; moveDown?: string;
    first?: string; last?: string; only?: string; outside?: string;
    position?: (position: number, count: number) => string;
  };
}

type Reordering = { id: string; order: string[]; mode: 'pointer' | 'keyboard' };

/** Reconcile a draft permutation against live objects, retaining newly arrived items in their slots. */
function reconcile(current: string[], order: readonly string[]): string[] {
  const present = new Set(current);
  const known = new Set(order);
  const ordered = order.filter(id => present.has(id));
  let index = 0;
  return current.map(id => known.has(id) ? ordered[index++] : id);
}

function move(ids: readonly string[], id: string, to: number): string[] {
  const from = ids.indexOf(id);
  if (from < 0 || to < 0 || to >= ids.length || from === to) return [...ids];
  const next = [...ids];
  next.splice(to, 0, next.splice(from, 1)[0]);
  return next;
}

/** One owner commits complete objects; handle interaction only previews stable-ID order. */
export function ReorderableList<T>({
  items, itemKey, itemLabel, renderItem, renderActions, onOrderChange, label,
  density = 'comfortable', appearance = 'list', activation = 'handle', disabledReason, labels = {},
}: ReorderableListProps<T>) {
  const instructionsId = useId();
  const list = useRef<HTMLOListElement>(null);
  const pointer = useRef<{ id: number; itemId: string; x: number; y: number; outside?: boolean } | null>(null);
  const hold = useRef<ReturnType<typeof setTimeout> | null>(null);
  const suppressClick = useRef(false);
  const active = useRef<Reordering | null>(null);
  const [interaction, setInteraction] = useState<Reordering | null>(null);
  const [announcement, setAnnouncement] = useState('');
  useEffect(() => {
    const node = list.current;
    const retainDrag = (event: TouchEvent) => {
      if (pointer.current && active.current?.mode === 'pointer' && event.cancelable) event.preventDefault();
    };
    if (activation === 'long-press') node?.addEventListener('touchmove', retainDrag, { passive: false });
    return () => {
      node?.removeEventListener('touchmove', retainDrag);
      if (hold.current) clearTimeout(hold.current);
      pointer.current = null;
    };
  }, [activation]);
  const currentIds = items.map(itemKey);
  const entries = new Map(items.map(item => [itemKey(item), item]));
  const order = interaction ? reconcile(currentIds, interaction.order) : currentIds;
  const position = labels.position ?? ((index: number, count: number) => `${index} / ${count}`);
  const change = (next: Reordering | null) => { active.current = next; setInteraction(next); };
  const commit = (ids: readonly string[]) => {
    const next = reconcile(currentIds, ids);
    if (next.some((id, index) => id !== currentIds[index])) onOrderChange(next.map(id => entries.get(id)!));
  };
  const finish = (save: boolean) => {
    if (hold.current) { clearTimeout(hold.current); hold.current = null; }
    const pending = active.current;
    if (save && pending && entries.has(pending.id) && !disabledReason) commit(pending.order);
    pointer.current = null;
    change(null);
  };
  const preview = (id: string, to: number, mode: Reordering['mode']) => {
    const next = move(reconcile(currentIds, active.current?.order ?? currentIds), id, to);
    change({ id, order: next, mode });
    setAnnouncement(position(next.indexOf(id) + 1, next.length));
  };
  const moveOne = (id: string, to: number) => {
    if (disabledReason) return;
    finish(false);
    commit(move(currentIds, id, to));
    setAnnouncement(position(to + 1, items.length));
  };
  const grab = (id: string) => {
    if (disabledReason || items.length < 2) return;
    if (active.current?.id === id) finish(true);
    else change({ id, order: currentIds, mode: 'keyboard' });
  };
  return (
    <>
      <span id={instructionsId} className="pt-sr-only">
        {labels.instructions ?? 'Space to grab or drop, arrows to move, Escape to cancel.'}
      </span>
      <ol ref={list} className="pt-reorderable" data-density={density} data-appearance={appearance}
        data-activation={activation} aria-label={label}
        onKeyDown={event => {
          if (event.key === 'Escape' && active.current?.mode === 'pointer') {
            event.preventDefault(); finish(false);
          }
        }}
        onPointerMove={event => {
          if (activation !== 'long-press') return;
          const start = pointer.current;
          if (!start || start.id !== event.pointerId) return;
          if (hold.current) {
            if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 8) finish(false);
            return;
          }
          if (active.current?.mode !== 'pointer') return;
          const bounds = event.currentTarget.getBoundingClientRect();
          start.outside = event.clientY < bounds.top || event.clientY > bounds.bottom
            || event.clientX < bounds.left || event.clientX > bounds.right;
          if (start.outside) {
            setAnnouncement(labels.outside ?? 'Keep reordering within this list. Release outside to cancel.');
            return;
          }
          const rows = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-reorder-item]')];
          const target = rows.findIndex(row => event.clientY < row.getBoundingClientRect().bottom);
          preview(start.itemId, target < 0 ? rows.length - 1 : target, 'pointer');
        }}
        onPointerUp={event => {
          if (activation !== 'long-press' || pointer.current?.id !== event.pointerId) return;
          finish(!pointer.current.outside);
          if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
        }}
        onPointerCancel={() => { if (activation === 'long-press') finish(false); }}
        onLostPointerCapture={() => { if (activation === 'long-press' && pointer.current) finish(false); }}
        onClickCapture={event => {
          if (activation === 'long-press' && suppressClick.current) {
            event.preventDefault(); event.stopPropagation(); suppressClick.current = false;
          }
        }}>
      {order.map((id, index) => {
        const item = entries.get(id)!;
        const name = itemLabel?.(item) ?? `${index + 1}`;
        const grabbed = interaction?.id === id && entries.has(id);
        return (
          <li key={id} data-reorder-item={id} data-reordering={grabbed || undefined}
            onPointerDown={event => {
              if (activation !== 'long-press') return;
              suppressClick.current = false;
              if (event.button !== 0 || disabledReason || items.length < 2
                || (event.target as HTMLElement).closest('[data-reorder-ignore],.pt-reorder-actions,.pt-reorder-moves,.pt-reorder-handle')) return;
              finish(false);
              const row = event.currentTarget;
              const pointerId = event.pointerId;
              pointer.current = { id: pointerId, itemId: id, x: event.clientX, y: event.clientY };
              hold.current = setTimeout(() => {
                hold.current = null;
                if (pointer.current?.id !== pointerId || !row.isConnected) return;
                suppressClick.current = true;
                change({ id, order: currentIds, mode: 'pointer' });
                setAnnouncement(position(currentIds.indexOf(id) + 1, currentIds.length));
                // Capture belongs to the stable list: moving a captured row in
                // the DOM releases capture in Chromium and cancels touch drag.
                list.current?.setPointerCapture(pointerId);
              }, 400);
            }}>
            <IconButton actionId={`reorder.${id}.handle`} iconId="grip-vertical" iconSize={16}
              emphasis="quiet" density="compact" className="pt-reorder-handle"
              label={`${labels.handle ?? 'Reorder'}: ${name}`}
              aria-describedby={instructionsId} aria-pressed={grabbed}
              aria-keyshortcuts="Space Enter ArrowUp ArrowDown Escape"
              availability={disabledReason ? { kind: 'disabled', reason: disabledReason }
                : items.length < 2 ? { kind: 'disabled', reason: labels.only ?? 'Only item' } : undefined}
              onActivate={() => {
                if (suppressClick.current) { suppressClick.current = false; return; }
                grab(id);
              }}
              onBlur={() => { if (active.current?.mode === 'keyboard') finish(false); }}
              onKeyDown={event => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === 'Escape' && active.current) { event.preventDefault(); finish(false); }
                else if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); grab(id); }
                else if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && active.current?.id === id) {
                  event.preventDefault();
                  const ids = reconcile(currentIds, active.current.order);
                  preview(id, ids.indexOf(id) + (event.key === 'ArrowUp' ? -1 : 1), 'keyboard');
                } else if (event.key === 'Tab' && active.current) finish(false);
              }}
              onPointerDown={event => {
                if (event.button !== 0 || disabledReason || items.length < 2) return;
                event.preventDefault();
                finish(false);
                suppressClick.current = false;
                pointer.current = { id: event.pointerId, itemId: id, x: event.clientX, y: event.clientY };
                event.currentTarget.focus();
                event.currentTarget.setPointerCapture(event.pointerId);
              }}
              onPointerMove={event => {
                const start = pointer.current;
                if (!start || start.id !== event.pointerId) return;
                if (!active.current && Math.abs(event.clientY - start.y) < 5) return;
                const rows = [...(list.current?.querySelectorAll<HTMLElement>('[data-reorder-item]') ?? [])];
                const target = rows.findIndex(row => event.clientY < row.getBoundingClientRect().bottom);
                preview(start.itemId, target < 0 ? rows.length - 1 : target, 'pointer');
              }}
              onPointerUp={event => {
                if (pointer.current?.id !== event.pointerId) return;
                suppressClick.current = active.current?.mode === 'pointer';
                finish(true);
                event.currentTarget.releasePointerCapture(event.pointerId);
              }}
              onPointerCancel={() => finish(false)}
              onLostPointerCapture={() => { if (pointer.current) finish(false); }} />
            <div className="pt-reorder-content">{renderItem(item)}</div>
            <ActionGroup label={`${label}: ${name}`} className="pt-reorder-moves">
              <Button actionId={`reorder.${id}.up`} label={labels.moveUp ?? 'Move up'} density="compact" emphasis="quiet"
                availability={disabledReason ? { kind: 'disabled', reason: disabledReason }
                  : index === 0 ? { kind: 'disabled', reason: labels.first ?? 'First item' } : undefined}
                onActivate={() => moveOne(id, index - 1)} />
              <Button actionId={`reorder.${id}.down`} label={labels.moveDown ?? 'Move down'} density="compact" emphasis="quiet"
                availability={disabledReason ? { kind: 'disabled', reason: disabledReason }
                  : index === order.length - 1 ? { kind: 'disabled', reason: labels.last ?? 'Last item' } : undefined}
                onActivate={() => moveOne(id, index + 1)} />
            </ActionGroup>
            {renderActions && <div className="pt-reorder-actions">{renderActions(item, index)}</div>}
          </li>
        );
      })}
      </ol>
      <span className="pt-sr-only" role="status" aria-live="polite">{announcement}</span>
    </>
  );
}
