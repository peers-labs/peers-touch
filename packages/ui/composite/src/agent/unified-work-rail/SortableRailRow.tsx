/**
 * dnd-kit sortable primitives for rail rows. The drag handle is a dedicated
 * grip so row click-to-open and menu actions are unaffected; pointer/keyboard
 * listeners live on the grip only.
 */
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Icon } from '@peers-touch/ui';
import type { ReactNode } from 'react';

export interface SortableRailRowProps {
  id: string;
  /** When false the row is rendered without drag affordances (e.g. children). */
  draggable?: boolean;
  /** Labels injected by the host i18n. */
  dragLabel?: string;
  children: ReactNode;
  className?: string;
}

export function SortableRailRow({ id, draggable = true, dragLabel, children, className }: SortableRailRowProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id,
    disabled: !draggable,
  });
  if (!draggable) {
    return <>{children}</>;
  }
  const rowClassName = [
    'pa-sortable-row',
    isDragging ? 'pa-sortable-row--dragging' : '',
    className ?? '',
  ].filter(Boolean).join(' ');
  return (
    <span
      ref={setNodeRef}
      className={rowClassName}
      style={{ transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.6 : 1 }}
      data-pt-sortable={id}
      data-dragging={isDragging || undefined}
    >
      <span
        className="pa-drag-grip"
        aria-label={dragLabel}
        title={dragLabel}
        data-pt-drag-handle={id}
        {...attributes}
        {...listeners}
      >
        <Icon iconId="grip-vertical" size={13} />
      </span>
      {children}
    </span>
  );
}
