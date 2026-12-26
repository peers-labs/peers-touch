import { ArrowDown, ArrowUp, Ban, Clock3, Pause, Pencil, Play, X, Zap } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button as PtButton, Tag as PtTag, TextArea as PtTextArea, Tooltip as PtTooltip } from '@peers-touch/ui';
import { useChatStore } from '../../store/chat';
import { queueEditKey, useChatQueueEditStore } from '../../store/chatQueueEdits';

const PENDING_STATUS = 'TURN_QUEUE_STATUS_PENDING';

export function TurnQueueTray() {
  const { t } = useTranslation('chat');
  const currentSessionKey = useChatStore((state) => state.currentSessionKey);
  const queue = useChatStore((state) => state.turnQueues[state.currentSessionKey]);
  const cancelQueuedTurn = useChatStore((state) => state.cancelQueuedTurn);
  const controlTurnQueue = useChatStore((state) => state.controlTurnQueue);
  const drafts = useChatQueueEditStore((state) => state.drafts);
  const hydrated = useChatQueueEditStore((state) => state.hydrated);
  const beginEdit = useChatQueueEditStore((state) => state.begin);
  const setEditText = useChatQueueEditStore((state) => state.setText);
  const submitEdit = useChatQueueEditStore((state) => state.submit);
  const rebaseEdit = useChatQueueEditStore((state) => state.rebase);
  const discardEdit = useChatQueueEditStore((state) => state.discard);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [controlError, setControlError] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [confirmStopAll, setConfirmStopAll] = useState(false);
  const entries = queue?.entries ?? [];
  const paused = queue?.paused === true;
  const localDrafts = Object.values(drafts).filter((draft) => draft.conversationId === currentSessionKey);
  if (entries.length === 0 && localDrafts.length === 0) return null;

  // Reorder only the still-pending slice; the Station requires the complete
  // pending order and reuses its sequence slots.
  const pendingEntries = entries.filter((entry) => entry.status === PENDING_STATUS);
  const pendingIndexById = new Map(pendingEntries.map((entry, index) => [entry.queue_entry_id, index]));

  const runControl = async (actionKey: string, operation: () => Promise<void>): Promise<boolean> => {
    setControlError(false);
    setBusyAction(actionKey);
    try {
      await operation();
      return true;
    } catch {
      setControlError(true);
      return false;
    } finally {
      setBusyAction(null);
    }
  };

  const moveEntry = (queueEntryId: string, direction: -1 | 1) => {
    const index = pendingIndexById.get(queueEntryId);
    if (index === undefined) return;
    const target = index + direction;
    if (target < 0 || target >= pendingEntries.length) return;
    const next = [...pendingEntries];
    [next[index], next[target]] = [next[target], next[index]];
    void runControl(`reorder-${queueEntryId}`, () =>
      controlTurnQueue(currentSessionKey, 'reorder', {
        orderedQueueEntryIds: next.map((entry) => entry.queue_entry_id),
      }));
  };

  return (
    <div
      className="sc-queue"
      data-pt-agent-turn-queue={currentSessionKey}
      aria-label={t('chat.queue.title', { count: entries.length })}
      tabIndex={-1}
    >
      <div className="sc-queue__head">
        <div className="sc-queue__title">
          <Clock3 aria-hidden size={14} />
          <span>{t('chat.queue.title', { count: entries.length })}</span>
          {paused && <PtTag data-pt-agent-queue-paused>{t('chat.queue.pausedBadge')}</PtTag>}
        </div>
        {entries.length > 0 && (
          <div className="sc-queue__controls" data-pt-agent-queue-controls>
            <PtTooltip label={paused ? t('chat.queue.resume') : t('chat.queue.pause')}>
              <PtButton
                actionId="queue-toggle-pause"
                className="sc-queue__control"
                data-pt-agent-queue-pause-toggle={paused ? 'resume' : 'pause'}
                emphasis="quiet"
                density="compact"
                leading={paused ? <Play size={13} /> : <Pause size={13} />}
                execution={busyAction === 'pause' || busyAction === 'resume' ? 'pending' : 'idle'}
                availability={busyAction
                  ? { kind: 'disabled', reason: t('chat.queue.busy') } : undefined}
                aria-label={paused ? t('chat.queue.resume') : t('chat.queue.pause')}
                onActivate={() =>
                  void runControl(paused ? 'resume' : 'pause', () =>
                    controlTurnQueue(currentSessionKey, paused ? 'resume' : 'pause'))}
              >
                {paused ? t('chat.queue.resume') : t('chat.queue.pause')}
              </PtButton>
            </PtTooltip>
            <PtButton
              actionId="queue-stop-all"
              className="sc-queue__control sc-queue__control--danger"
              data-pt-agent-queue-stop-all
              emphasis="quiet"
              density="compact"
              leading={<Ban size={13} />}
              aria-label={t('chat.queue.stopAll')}
              availability={busyAction
                ? { kind: 'disabled', reason: t('chat.queue.busy') } : undefined}
              onActivate={() => setConfirmStopAll(true)}
            >
              {t('chat.queue.stopAll')}
            </PtButton>
          </div>
        )}
      </div>

      {confirmStopAll && (
        <div className="sc-queue__confirm" data-pt-agent-queue-stop-all-confirm role="group">
          <span>{t('chat.queue.stopAllConfirm')}</span>
          <PtButton
            actionId="queue-stop-all-confirm"
            data-pt-agent-queue-stop-all-confirm-action
            density="compact"
            execution={busyAction === 'stop_all' ? 'pending' : 'idle'}
            onActivate={async () => {
              const ok = await runControl('stop_all', () =>
                controlTurnQueue(currentSessionKey, 'stop_all'));
              if (ok) setConfirmStopAll(false);
            }}
          >
            {t('chat.queue.stopAllConfirmAction')}
          </PtButton>
          <PtButton
            actionId="queue-stop-all-cancel"
            data-pt-agent-queue-stop-all-confirm-cancel
            emphasis="quiet"
            density="compact"
            availability={busyAction === 'stop_all'
              ? { kind: 'disabled', reason: t('chat.queue.stopAllConfirmAction') } : undefined}
            onActivate={() => setConfirmStopAll(false)}
          >
            {t('chat.queue.cancelControl')}
          </PtButton>
        </div>
      )}

      {entries.map((entry) => {
        const pendingIndex = pendingIndexById.get(entry.queue_entry_id);
        const isPending = pendingIndex !== undefined;
        return (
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
            role="button"
            tabIndex={0}
            aria-label={t('chat.queue.showInConversation')}
            onClick={() => {
              document
                .querySelector(`[data-pt-agent-message-queue-entry="${entry.queue_entry_id}"]`)
                ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' && event.key !== ' ') return;
              event.preventDefault();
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
          {isPending && (
            <span className="sc-queue__order">
              <PtTooltip label={t('chat.queue.runNowHint')}>
                <PtButton
                  actionId={`queue-run-now-${entry.queue_entry_id}`}
                  className="sc-queue__icon"
                  data-pt-agent-queue-run-now={entry.queue_entry_id}
                  emphasis="quiet"
                  density="compact"
                  leading={<Zap size={13} />}
                  aria-label={t('chat.queue.runNow')}
                  availability={busyAction?.startsWith('run-now-')
                    ? { kind: 'disabled', reason: t('chat.queue.busy') } : undefined}
                  onActivate={() =>
                    void runControl(`run-now-${entry.queue_entry_id}`, () =>
                      controlTurnQueue(currentSessionKey, 'run_now', {
                        queueEntryId: entry.queue_entry_id,
                        expectedEntryRevision: entry.revision,
                      }))}
                />
              </PtTooltip>
              <PtTooltip label={t('chat.queue.moveUp')}>
                <PtButton
                  actionId={`queue-move-up-${entry.queue_entry_id}`}
                  className="sc-queue__icon"
                  data-pt-agent-queue-move-up={entry.queue_entry_id}
                  emphasis="quiet"
                  density="compact"
                  leading={<ArrowUp size={13} />}
                  aria-label={t('chat.queue.moveUp')}
                  availability={pendingIndex === 0 || busyAction?.startsWith('reorder-')
                    ? { kind: 'disabled', reason: t('chat.queue.moveUp') } : undefined}
                  onActivate={() => moveEntry(entry.queue_entry_id, -1)}
                />
              </PtTooltip>
              <PtTooltip label={t('chat.queue.moveDown')}>
                <PtButton
                  actionId={`queue-move-down-${entry.queue_entry_id}`}
                  className="sc-queue__icon"
                  data-pt-agent-queue-move-down={entry.queue_entry_id}
                  emphasis="quiet"
                  density="compact"
                  leading={<ArrowDown size={13} />}
                  aria-label={t('chat.queue.moveDown')}
                  availability={pendingIndex === pendingEntries.length - 1 || busyAction?.startsWith('reorder-')
                    ? { kind: 'disabled', reason: t('chat.queue.moveDown') } : undefined}
                  onActivate={() => moveEntry(entry.queue_entry_id, 1)}
                />
              </PtTooltip>
            </span>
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
        );
      })}
      {controlError && <p role="alert" data-pt-agent-queue-control-error>{t('chat.queue.controlFailed')}</p>}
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
