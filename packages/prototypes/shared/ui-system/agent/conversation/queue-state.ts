import type { ComposerDraft, ConversationSession } from './composer-state';

export const activeDraft = (session: ConversationSession) => session.directionEdit?.draft ?? session.queueEdit?.draft ?? session.draft;

export function changeActiveDraft(session: ConversationSession, patch: Partial<ComposerDraft>): ConversationSession {
  if (session.directionEdit) return { ...session, directionEdit: {
    ...session.directionEdit, draft: { ...session.directionEdit.draft, ...patch },
  } };
  return session.queueEdit
    ? { ...session, queueEdit: { ...session.queueEdit, draft: { ...session.queueEdit.draft, ...patch } } }
    : { ...session, draft: { ...session.draft, ...patch } };
}

export function beginQueueEdit(session: ConversationSession, id: string): ConversationSession {
  const item = session.queue.find(request => request.id === id);
  if (!item || session.queueEdit || session.directionEdit) return session;
  return { ...session, paused: true, queueEdit: {
    id, draft: structuredClone(item.draft), wasPaused: session.paused,
  } };
}

export function finishQueueEdit(session: ConversationSession, save: boolean): ConversationSession {
  const edit = session.queueEdit;
  if (!edit || (save && !edit.draft.text.trim())) return session;
  return {
    ...session, queueEdit: undefined, paused: edit.wasPaused,
    queue: save ? session.queue.map(item => item.id === edit.id
      ? { ...item, draft: structuredClone({ ...edit.draft, text: edit.draft.text.trim() }) } : item) : session.queue,
  };
}

/** Only a complete stable-ID permutation can replace order. Payloads remain owned here. */
export function reorderQueue(session: ConversationSession, ids: readonly string[]): ConversationSession {
  const entries = new Map(session.queue.map(item => [item.id, item]));
  if (ids.length !== entries.size || new Set(ids).size !== entries.size || ids.some(id => !entries.has(id))
    || ids.every((id, index) => session.queue[index].id === id)) return session;
  return { ...session, queue: ids.map(id => entries.get(id)!) };
}

export interface AdmissionLabels {
  timestamp: string;
  thinking: (draft: ComposerDraft) => string;
  interrupted: string;
  restart: string;
}

/** Normal admission and explicit interruption use the same snapshot transition. */
export function admitQueued(
  session: ConversationSession, id: string, labels: AdmissionLabels, runNow = false,
): ConversationSession {
  if (!session.queue.some(item => item.id === id)
    || (!runNow && (session.running || session.paused || session.queueEdit))) return session;
  const current = session.queueEdit?.id === id ? finishQueueEdit(session, true) : session;
  if (current.queueEdit?.id === id) return session;
  const request = current.queue.find(item => item.id === id)!;
  const assistantId = `assistant-${request.id}`;
  return {
    ...current,
    queue: current.queue.filter(item => item.id !== id),
    messages: [
      ...current.messages.map(message => message.id === current.running?.id
        ? { ...message, status: 'cancelled' as const, thinkingDone: true,
          typedError: { errorType: 'LIFECYCLE_INTERRUPTED', text: labels.interrupted,
            resolutionLabel: labels.restart } }
        : message),
      { id: `user-${request.id}`, turnId: request.id, role: 'user', status: 'completed',
        timestamp: labels.timestamp, content: request.draft.text, attachments: structuredClone(request.draft.attachments),
        requestDraft: structuredClone(request.draft) },
      { id: assistantId, turnId: request.id, role: 'assistant', status: 'streaming',
        timestamp: labels.timestamp, model: request.draft.modelId, content: '', thinkingDone: false,
        thinking: labels.thinking(request.draft) },
    ],
    running: { id: assistantId, draft: structuredClone(request.draft), boundary: 'settled' },
  };
}
