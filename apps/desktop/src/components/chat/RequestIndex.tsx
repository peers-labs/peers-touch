import { ConversationIndex, type ConversationIndexProps } from '@peers-touch/ui';

export function RequestIndex({ items, activeId, onNavigate, label, listLabel }: ConversationIndexProps) {
  return <ConversationIndex items={items} activeId={activeId} onNavigate={onNavigate} label={label} listLabel={listLabel} />;
}
