import type {
  MessagingAttachmentStageProjection,
  MessagingVoiceNoteMetadata,
} from '../../services/mobileCommands';

export type ChatAttachmentDraftStatus =
  | 'uploading'
  | 'ready'
  | 'failed'
  | 'submitted';

export interface MobileChatAttachmentDraft {
  readonly id: string;
  readonly file?: File;
  readonly filename: string;
  readonly mimeType: string;
  readonly previewUrl: string;
  readonly attempt: number;
  readonly status: ChatAttachmentDraftStatus;
  readonly voiceNote?: MessagingVoiceNoteMetadata;
  readonly attachment?: MessagingAttachmentStageProjection;
  readonly previewHandle?: string;
}

export function patchChatAttachmentDraft(
  drafts: readonly MobileChatAttachmentDraft[],
  id: string,
  patch: Partial<MobileChatAttachmentDraft>,
): MobileChatAttachmentDraft[] {
  return drafts.map((draft) => (
    draft.id === id ? { ...draft, ...patch } : draft
  ));
}

export function readyChatAttachmentStages(
  drafts: readonly MobileChatAttachmentDraft[],
): MessagingAttachmentStageProjection[] {
  return drafts.flatMap((draft) => (
    draft.status === 'ready' && draft.attachment
      ? [draft.attachment]
      : []
  ));
}

export function markChatAttachmentDraftsSubmitted(
  drafts: readonly MobileChatAttachmentDraft[],
): MobileChatAttachmentDraft[] {
  return drafts.map((draft) => (
    draft.status === 'ready'
      ? { ...draft, status: 'submitted', attachment: undefined }
      : draft
  ));
}

export function markSubmittedChatAttachmentDraftsFailed(
  drafts: readonly MobileChatAttachmentDraft[],
): MobileChatAttachmentDraft[] {
  return drafts.map((draft) => (
    draft.status === 'submitted'
      ? { ...draft, status: 'failed' }
      : draft
  ));
}

/** Retain composer intent while replacing grants recovered for its native stage. */
export function rebindRecoveredChatAttachmentDrafts(
  current: readonly MobileChatAttachmentDraft[],
  recovered: readonly MobileChatAttachmentDraft[],
  discardedIds: ReadonlySet<string>,
): { drafts: MobileChatAttachmentDraft[]; released: MobileChatAttachmentDraft[] } {
  const pending = new Map(recovered.map(item => [item.id, item]));
  const released: MobileChatAttachmentDraft[] = [];
  const releaseReplaced = (previous: MobileChatAttachmentDraft, retained: MobileChatAttachmentDraft) => {
    const previewUrl = previous.previewUrl === retained.previewUrl ? '' : previous.previewUrl;
    const previewHandle = previous.previewHandle === retained.previewHandle
      ? undefined : previous.previewHandle;
    if (previewUrl || previewHandle) released.push({ ...previous, previewUrl, previewHandle });
  };
  const drafts = current.map(item => {
    const stageId = item.attachment?.stageId ?? item.id;
    const fresh = pending.get(stageId);
    if (!fresh) return item;
    pending.delete(stageId);
    // In-flight uploads and submitted intents belong to their original operation.
    if (item.status === 'uploading' || item.status === 'submitted') {
      releaseReplaced(fresh, item);
      return item;
    }
    releaseReplaced(item, fresh);
    return {
      ...item, ...fresh, id: item.id, file: item.file, attempt: item.attempt,
      previewHandle: fresh.previewHandle,
    };
  });
  for (const fresh of pending.values()) {
    if (discardedIds.has(fresh.id)) released.push(fresh);
    else drafts.push(fresh);
  }
  return { drafts, released };
}
