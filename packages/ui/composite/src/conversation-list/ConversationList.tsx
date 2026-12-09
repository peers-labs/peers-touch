import { forwardRef, type ReactNode } from 'react';
import { Button, ReorderableList, ScrollArea } from '@peers-touch/ui';
import type { ButtonProps, ReorderableListProps, ScrollAreaProps } from '@peers-touch/ui';
import './conversation-list.css';

/** Display slots only. Each domain retains its objects, permissions and commands. */
export interface ConversationRowProps {
  actionId: string;
  title: string;
  avatar: ReactNode;
  preview: ReactNode;
  metadata?: ReactNode;
  time?: ReactNode;
  detail?: ReactNode;
  actions?: ReactNode;
  pinned?: boolean;
  muted?: boolean;
  availability?: ButtonProps['availability'];
  onOpen: () => void;
}

export interface ConversationListProps<T> {
  items: readonly T[];
  itemKey: (item: T) => string;
  row: (item: T) => ConversationRowProps;
  label: string;
  empty?: ReactNode;
  reorder?: Pick<ReorderableListProps<T>, 'onOrderChange' | 'labels' | 'disabledReason'>;
}

/** One compact scroll plane shared by Chat and Agent, including native gutter allocation. */
export const ConversationListViewport = forwardRef<HTMLDivElement,
  Omit<ScrollAreaProps, 'scrollbarVisibility' | 'gutterAlignment'>>(function ConversationListViewport(props, ref) {
  return <ScrollArea {...props} ref={ref} className={`ptc-conversation-viewport ${props.className ?? ''}`}
    scrollbarVisibility="activity" gutterAlignment="symmetric" />;
});

/** The complete row owns the hover/menu plane; its actions are never nested in the open button. */
export function ConversationRow({
  actionId, title, avatar, preview, metadata, time, detail, actions, pinned, muted, availability, onOpen,
}: ConversationRowProps) {
  return <div className="ptc-conversation-row" data-conversation-row
    data-pinned={pinned ? 'true' : 'false'} data-muted={muted ? 'true' : 'false'}>
    <Button actionId={actionId} emphasis="quiet" contentAlign="start" fullWidth
      className="ptc-conversation-open" availability={availability} onActivate={onOpen}>
      <span className="ptc-conversation-avatar">{avatar}</span>
      <span className="ptc-conversation-copy">
        <span className="ptc-conversation-title-line"><strong title={title}>{title}</strong>
          {metadata && <span className="ptc-conversation-metadata">{metadata}</span>}</span>
        <span className="ptc-conversation-preview-line"><span className="ptc-conversation-preview">{preview}</span>
          {time && <time>{time}</time>}</span>
        {detail && <span className="ptc-conversation-detail">{detail}</span>}
      </span>
    </Button>
    {actions && <span className="ptc-conversation-actions" data-reorder-ignore>{actions}</span>}
  </div>;
}

/** Reordering changes only the stable-ID permutation through the domain callback. */
export function ConversationList<T>({ items, itemKey, row, label, empty, reorder }: ConversationListProps<T>) {
  return <div className="ptc-conversation-list" data-conversation-count={items.length}>
    {!items.length ? empty : reorder ? <ReorderableList {...reorder} items={items} itemKey={itemKey}
      itemLabel={item => row(item).title} label={label} density="compact" appearance="content" activation="long-press"
      renderItem={item => <ConversationRow {...row(item)} />} />
      : <ul aria-label={label}>{items.map(item =>
        <li key={itemKey(item)} data-conversation-id={itemKey(item)}><ConversationRow {...row(item)} /></li>)}</ul>}
  </div>;
}
