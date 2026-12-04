import { useEffect, useRef } from 'react';
import { Icon, IconButton, TextArea, TextField, Tooltip } from '@peers-touch/ui';
import './chat-text-editor.css';

export interface ChatTextEditorSurfaceProps {
  kind: 'group-name' | 'description' | 'remark' | 'nickname';
  label: string;
  editLabel: string;
  emptyLabel?: string;
  placeholder?: string;
  hint?: string;
  value: string;
  draft: string;
  editing: boolean;
  canEdit: boolean;
  pending?: boolean;
  maxLength?: number;
  actionId: string;
  onStart: () => void;
  onDraftChange: (value: string) => void;
  onCommit: () => void;
  onCancel: () => void;
}

/** The complete read/edit field; hosts supply facts and persistence commands. */
export function ChatTextEditorSurface({
  kind, label, editLabel, emptyLabel, placeholder, hint, value, draft, editing,
  canEdit, pending = false, maxLength, actionId, onStart, onDraftChange, onCommit, onCancel,
}: ChatTextEditorSurfaceProps) {
  const settled = useRef(false);
  useEffect(() => { if (editing) settled.current = false; }, [editing]);
  const commit = () => {
    if (settled.current || pending) return;
    settled.current = true;
    onCommit();
  };
  const identity = kind === 'group-name';
  const multiline = kind === 'description';
  const editorMarker = {
    'data-chat-group-name-editor': identity || undefined,
    'data-chat-group-description-editor': multiline || undefined,
    'data-chat-group-remark-editor': kind === 'remark' || undefined,
    'data-chat-group-nickname-editor': kind === 'nickname' || undefined,
  };
  return (
    <div className="ptc-chat-text" data-kind={kind} data-editing={editing} aria-busy={pending || undefined}>
      {!identity && (
        <Icon iconId={multiline ? 'file-text' : kind === 'nickname' ? 'users' : 'edit'} size={15} />
      )}
      <div className="ptc-chat-text__body">
        {!identity && !multiline && <strong className="ptc-chat-text__label">{label}</strong>}
        <div className="ptc-chat-text__slot">
          {identity ? (
            <strong className="ptc-chat-text__identity" title={value} aria-hidden={editing || undefined}>{value}</strong>
          ) : (
            <span className="ptc-chat-text__value" data-empty={!value.trim()} aria-hidden={editing || undefined}
              data-chat-group-description-empty={multiline && !value.trim() || undefined}>
              {value.trim() || emptyLabel}
            </span>
          )}
        {editing && (
          <div className="ptc-chat-text__editor">
          {multiline ? (
            <TextArea {...editorMarker} autoFocus aria-label={label} framing="inline-edit"
              style={{ width: '100%', height: '100%' }}
              value={draft} disabled={pending} maxLength={maxLength} rows={3}
              placeholder={placeholder} onValueChange={onDraftChange}
              onKeyDown={event => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === 'Escape') {
                  event.preventDefault();
                  event.stopPropagation();
                  settled.current = true;
                  onCancel();
                } else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                  event.preventDefault();
                  commit();
                }
              }}
              onBlur={commit} />
          ) : (
            <TextField {...editorMarker} autoFocus aria-label={label} framing="inline-edit"
              style={{ width: '100%', height: '100%' }}
              value={draft} disabled={pending} maxLength={maxLength}
              placeholder={placeholder} onValueChange={onDraftChange}
              onKeyDown={event => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === 'Escape') {
                  event.preventDefault();
                  event.stopPropagation();
                  settled.current = true;
                  onCancel();
                } else if (event.key === 'Enter') {
                  event.preventDefault();
                  commit();
                }
              }}
              onBlur={commit} />
          )}
          </div>
        )}
        </div>
        {hint && <span className="ptc-chat-text__hint">{hint}</span>}
      </div>
      {canEdit && (
        <div className="ptc-chat-text__action">
        {!editing && !pending && (
        <Tooltip label={editLabel}>
          <IconButton actionId={actionId} iconId="edit" iconSize={14}
            label={editLabel} emphasis="quiet" density="compact"
            data-chat-group-name-edit={kind === 'group-name' || undefined}
            onActivate={onStart} />
        </Tooltip>
        )}
        </div>
      )}
    </div>
  );
}
