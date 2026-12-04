import { ChatTextEditorSurface, type ChatTextEditorSurfaceProps } from '@peers-touch/ui-composite/chat';

export function ChatTextEditor({
  kind, label, editLabel, emptyLabel, placeholder, hint, value, draft, editing, canEdit,
  pending, maxLength, actionId, onStart, onDraftChange, onCommit, onCancel,
}: ChatTextEditorSurfaceProps) {
  return <ChatTextEditorSurface kind={kind} label={label} editLabel={editLabel}
    emptyLabel={emptyLabel} placeholder={placeholder} hint={hint} value={value}
    draft={draft} editing={editing} canEdit={canEdit} pending={pending}
    maxLength={maxLength} actionId={actionId} onStart={onStart}
    onDraftChange={onDraftChange} onCommit={onCommit} onCancel={onCancel} />;
}
