import { Clock3, Pencil, X } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button as PtButton, Tag as PtTag, TextArea as PtTextArea, Tooltip as PtTooltip } from '@peers-touch/ui';
import { useChatStore } from '../../store/chat';
import { queueEditKey, useChatQueueEditStore } from '../../store/chatQueueEdits';

export function TurnQueueTray() {
  const { t } = useTranslation('chat');
  const currentSessionKey = useChatStore((state) => state.currentSessionKey);
  const queue = useChatStore((state) => state.turnQueues[state.currentSessionKey]);
  const cancelQueuedTurn = useChatStore((state) => state.cancelQueuedTurn);
  const drafts = useChatQueueEditStore((state) => state.drafts);
  const hydrated = useChatQueueEditStore((state) => state.hydrated);
  const beginEdit = useChatQueueEditStore((state) => state.begin);
  const setEditText = useChatQueueEditStore((state) => state.setText);
  const submitEdit = useChatQueueEditStore((state) => state.submit);
  const rebaseEdit = useChatQueueEditStore((state) => state.rebase);
  const discardEdit = useChatQueueEditStore((state) => state.discard);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const entries = queue?.entries ?? [];
  const localDrafts = Object.values(drafts).filter((draft) => draft.conversationId === currentSessionKey);
  if (entries.length === 0 && localDrafts.length === 0) return null;

  return (
    <div
      className="sc-queue"
      data-pt-agent-turn-queue={currentSessionKey}
      aria-label={t('chat.queue.title', { count: entries.length })}
      tabIndex={-1}
    >
      <div className="sc-queue__title">
        <Clock3 aria-hidden size={14} />
        <span>{t('chat.queue.title', { count: entries.length })}</span>
      </div>
      {entries.map((entry) => (
        <div className="sc-queue__entry" key={entry.queue_entry_id}
          data-pt-agent-queue-entry={entry.queue_entry_id}
          data-pt-agent-queue-revision={entry.revision}>
          <span className="sc-queue__position" data-pt-agent-queue-position={entry.queue_position}>
            {t('chat.queue.position', { position: entry.queue_position })}
          </span>
          <span
            className="sc-queue__text"
            data-pt-agent-queue-locate-message={entry.queue_entry_id}
            title={t('chat.queue.showInConversation')}
            onClick={() => {
              document
                .querySelector(`[data-pt-agent-message-queue-entry="${entry.queue_entry_id}"]`)
                ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }}
          >
            {entry.user_input}
          </span>
          {entry.client_capability_session_id && (
            <PtTag>
              {t('chat.queue.snapshot')}: {entry.client_capability_session_id.slice(0, 10)}
            </PtTag>
          )}
          <PtTooltip label={t('chat.queue.edit')}>
            <PtButton
              actionId={`queue-edit-${entry.queue_entry_id}`}
              className="sc-queue__icon"
              data-pt-agent-queue-edit={entry.queue_entry_id}
              emphasis="quiet"
              density="compact"
              leading={<Pencil size={13} />}
              aria-label={t('chat.queue.edit')}
              availability={!hydrated
                ? { kind: 'disabled', reason: t('chat.queue.draftsLoading') } : undefined}
              onActivate={() => {
                beginEdit(entry, queue!.conversation_version);
                requestAnimationFrame(() => {
                  document.querySelector<HTMLTextAreaElement>(
                    `[data-pt-agent-queue-edit-input="${CSS.escape(entry.queue_entry_id)}"]`,
                  )?.focus();
                });
              }}
            />
          </PtTooltip>
          <PtTooltip label={t('chat.queue.cancel')}>
            <PtButton
              actionId={`queue-cancel-${entry.queue_entry_id}`}
              className="sc-queue__icon"
              data-pt-agent-queue-cancel={entry.queue_entry_id}
              emphasis="quiet"
              density="compact"
              leading={<X size={13} />}
              aria-label={t('chat.queue.cancel')}
              onActivate={() => {
                setCancelError(null);
                void cancelQueuedTurn(currentSessionKey, entry.queue_entry_id)
                  .catch(() => setCancelError(entry.queue_entry_id));
              }}
            />
          </PtTooltip>
        </div>
      ))}
      {cancelError && <p role="alert">{t('chat.queue.cancelFailed')}</p>}
      {localDrafts.map((draft) => {
        const key = queueEditKey(currentSessionKey, draft.entryId);
        const pending = draft.phase === 'saving';
        const unavailable = draft.phase === 'unavailable';
        const stale = draft.phase === 'stale';
        return (
          <div key={key} data-pt-agent-queue-editor={draft.entryId}
            data-pt-agent-queue-edit-state={draft.phase}>
            <PtTextArea
              data-pt-agent-queue-edit-input={draft.entryId}
              aria-label={t('chat.queue.edit')}
              value={draft.text}
              disabled={pending}
              minimumRows={2}
              maximumRows={6}
              autoGrow
              onValueChange={(text) => setEditText(currentSessionKey, draft.entryId, text)}
            />
            <p role={draft.errorKey ? 'alert' : 'status'}>
              {t(draft.errorKey ?? 'chat.queue.unsubmitted')}
            </p>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <PtButton
                actionId={`queue-save-${draft.entryId}`}
                data-pt-agent-queue-edit-save={draft.entryId}
                density="compact"
                execution={pending ? 'pending' : 'idle'}
                availability={!hydrated || pending || unavailable || stale || !draft.text.trim()
                  ? { kind: 'disabled', reason: t(!hydrated ? 'chat.queue.draftsLoading'
                    : unavailable ? 'chat.queue.noLongerPending'
                    : stale ? 'chat.queue.editConflict' : pending ? 'chat.queue.saving' : 'chat.queue.inputRequired') }
                  : undefined}
                onActivate={() => {
                  void submitEdit(currentSessionKey, draft.entryId).then((response) => {
                    if (response) void useChatStore.getState().syncTurnQueue(currentSessionKey);
                  });
                }}
              >
                {t('chat.queue.saveEdit')}
              </PtButton>
              {(stale || draft.phase === 'failed') && (
                <PtButton
                  actionId={`queue-rebase-${draft.entryId}`}
                  data-pt-agent-queue-edit-rebase={draft.entryId}
                  emphasis="quiet"
                  density="compact"
                  onActivate={() => { void rebaseEdit(currentSessionKey, draft.entryId); }}
                >
                  {t('chat.queue.readLatest')}
                </PtButton>
              )}
              <PtButton
                actionId={`queue-discard-${draft.entryId}`}
                emphasis="quiet"
                density="compact"
                availability={pending ? { kind: 'disabled', reason: t('chat.queue.saving') } : undefined}
                onActivate={() => discardEdit(currentSessionKey, draft.entryId)}
              >
                {t('chat.queue.discardEdit')}
              </PtButton>
            </div>
          </div>
        );
      })}
    </div>
  );
}
