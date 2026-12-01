import { useCallback, useEffect, useRef, useState, type ClipboardEvent } from 'react';

import {
  deleteAgentAttachment,
  uploadAgentAttachmentFile,
} from '../../services/agentAttachments';
import type { AgentAttachmentRefInput, AgentAttachmentSourceInput } from '../../services/desktop_api';
import { conversationIdFromAgentDraftKey } from '../../store/agentDraft';
import { log } from '../../utils/logger';
import { useSessionStore } from '../../store/session';

export type AgentDraftStatus = 'uploading' | 'ready' | 'failed' | 'rejected';

export interface AgentAttachmentDraft {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  previewUrl: string | null;
  status: AgentDraftStatus;
  progress: number;
  error?: string;
  attachment?: AgentAttachmentRefInput;
  // Present for locally picked files. TW-D2 rehydrated drafts carry only
  // the Station-owned ref, so the binary is intentionally absent.
  file?: File;
  source?: AgentAttachmentSourceInput;
}

// #region debug-point A-D:foundation-attachment-upload
function reportFoundationAttachmentUploadDebug(
  hypothesisId: string,
  stage: string,
  data: Record<string, unknown> = {},
): Promise<void> {
  return fetch('http://127.0.0.1:7787/event', {
    method: 'POST',
    body: JSON.stringify({
      sessionId: 'foundation-attachment-timeout',
      runId: 'post-fix',
      hypothesisId,
      location: 'useAgentAttachmentDrafts.ts',
      msg: `[DEBUG] ${stage}`,
      data,
      ts: Date.now(),
    }),
  }).then(() => undefined).catch(() => undefined);
}
// #endregion

interface UseAgentAttachmentDraftsOptions {
  conversationId: string;
  disabled: boolean;
  fallbackName: string;
  /**
   * TW-D2: durable ready refs to rehydrate when the conversation becomes
   * active (task switch back, renderer reload). Read lazily inside the
   * switch effect so it always sees the current persisted snapshot.
   */
  hydrateReadyAttachments?: () => AgentAttachmentRefInput[];
  /**
   * TW-D2: notifies whenever the ready-ref list changes (staging completed,
   * removed, sent, or rehydrated) so the owner can persist the draft.
   */
  onReadyAttachmentsChange?: (refs: AgentAttachmentRefInput[]) => void;
  onPasteError?: (errorKey: string) => void;
  stagedAttachments?: AgentAttachmentRefInput[];
}

/** Reconstruct a composer chip from a durable Station-owned attachment ref. */
function createRehydratedDraftAttachment(
  ref: AgentAttachmentRefInput,
): AgentAttachmentDraft {
  return {
    id: nextDraftId(),
    name: ref.filename,
    mimeType: ref.mime_type,
    size: ref.size_bytes,
    previewUrl: null,
    status: 'ready',
    progress: 100,
    attachment: ref,
    source: ref.source,
  };
}

function nextDraftId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

function revokePreviewUrl(draft: AgentAttachmentDraft): void {
  if (draft.previewUrl) URL.revokeObjectURL(draft.previewUrl);
}

function deleteUploadedAttachment(draft: AgentAttachmentDraft): void {
  // Rehydrated references may already be consumed by historical requests.
  // Detaching their chips cannot delete the original Station material.
  if (!draft.attachment || !draft.file) return;
  deleteAgentAttachment(draft.attachment).catch((error) => {
    log.warn('agentChat', 'attachment cleanup failed', {
      attachmentId: draft.attachment?.attachment_id,
      error: String(error),
    });
  });
}

export function agentAttachmentDraftsBlockSend(
  drafts: readonly Pick<AgentAttachmentDraft, 'status'>[],
): boolean {
  return drafts.some(
    (draft) =>
      draft.status === 'uploading'
      || draft.status === 'failed'
      || draft.status === 'rejected',
  );
}

/** File types accepted by the agent attachment flow. */
export const AGENT_ATTACHMENT_ACCEPT = 'image/png,application/pdf,text/plain,.md,.markdown,.csv,.tsv,.json,.jsonl,.ndjson,.yaml,.yml,.toml,.xml,.go,.rs,.js,.jsx,.ts,.tsx,.mjs,.cjs,.py,.rb,.java,.kt,.swift,.c,.h,.cpp,.hpp,.cs,.sh,.bash,.sql,.css,.scss,.html,.htm,.vue,.svelte,.ini,.conf,.log';

export function useAgentAttachmentDrafts({
  conversationId,
  disabled,
  fallbackName,
  hydrateReadyAttachments,
  onReadyAttachmentsChange,
  onPasteError,
  stagedAttachments,
}: UseAgentAttachmentDraftsOptions) {
  const draftsRef = useRef<AgentAttachmentDraft[]>([]);
  const activeConversationRef = useRef(conversationId);
  activeConversationRef.current = conversationId;
  const [drafts, setDrafts] = useState<AgentAttachmentDraft[]>([]);
  const epoch = useSessionStore((state) => state.sessionEpoch);
  const scopeRef = useRef({ key: `${epoch}:${conversationId}`, generation: 0 });
  if (scopeRef.current.key !== `${epoch}:${conversationId}`) {
    scopeRef.current = { key: `${epoch}:${conversationId}`, generation: scopeRef.current.generation + 1 };
  }
  const getInputScope = useCallback(() => (
    `${useSessionStore.getState().sessionEpoch}:${scopeRef.current.key}:${scopeRef.current.generation}`
  ), []);
  const [clipboardReads, setClipboardReads] = useState({ generation: -1, count: 0 });
  const onPasteErrorRef = useRef(onPasteError);
  onPasteErrorRef.current = onPasteError;
  const hydrateReadyAttachmentsRef = useRef(hydrateReadyAttachments);
  const onReadyAttachmentsChangeRef = useRef(onReadyAttachmentsChange);
  useEffect(() => {
    hydrateReadyAttachmentsRef.current = hydrateReadyAttachments;
  });
  useEffect(() => {
    onReadyAttachmentsChangeRef.current = onReadyAttachmentsChange;
  });

  const patchDraft = useCallback((id: string, patch: Partial<AgentAttachmentDraft>) => {
    const next = draftsRef.current.map((item) => (item.id === id ? { ...item, ...patch } : item));
    draftsRef.current = next;
    setDrafts(next);
  }, []);

  const clearDrafts = useCallback((deleteUploaded = true) => {
    scopeRef.current.generation += 1;
    const current = draftsRef.current;
    draftsRef.current = [];
    setDrafts([]);
    current.forEach((draft) => {
      if (deleteUploaded) {
        revokePreviewUrl(draft);
        deleteUploadedAttachment(draft);
      }
    });
  }, []);

  const acceptDrafts = useCallback((key: string, accepted: AgentAttachmentRefInput[]) => {
    const active = activeConversationRef.current;
    if (active !== key && conversationIdFromAgentDraftKey(active) !== key) return;
    const removed = draftsRef.current.filter((draft) => accepted.some((ref) => (
      ref.attachment_id === draft.attachment?.attachment_id
      && ref.object_ref === draft.attachment.object_ref
    )));
    if (!removed.length) return;
    draftsRef.current = draftsRef.current.filter((draft) => !removed.includes(draft));
    setDrafts(draftsRef.current);
    removed.forEach(revokePreviewUrl);
  }, []);

  const removeDraft = useCallback((id: string) => {
    const target = draftsRef.current.find((draft) => draft.id === id);
    draftsRef.current = draftsRef.current.filter((draft) => draft.id !== id);
    setDrafts(draftsRef.current);
    if (!target) return;
    revokePreviewUrl(target);
    deleteUploadedAttachment(target);
  }, []);

  const rejectDraft = useCallback((attachmentId: string, error: string) => {
    const target = draftsRef.current.find(
      (draft) => draft.attachment?.attachment_id === attachmentId,
    );
    if (!target) return;
    patchDraft(target.id, {
      status: 'rejected',
      progress: 100,
      error,
    });
  }, [patchDraft]);

  const uploadDraft = useCallback((draft: AgentAttachmentDraft) => {
    // Rehydrated (TW-D2) drafts carry only the Station ref; they are
    // already staged and never re-upload from a missing local binary.
    if (!draft.file) return;
    patchDraft(draft.id, { status: 'uploading', progress: 10, error: undefined });
    const attachmentConversationId =
      conversationIdFromAgentDraftKey(conversationId) ?? conversationId;
    const generation = scopeRef.current.generation;
    const uploadEpoch = useSessionStore.getState().sessionEpoch;
    const current = () => scopeRef.current.generation === generation
      && uploadEpoch === useSessionStore.getState().sessionEpoch;
    void reportFoundationAttachmentUploadDebug('A-D', 'upload-started', {
      draftId: draft.id,
      conversationIdPresent: attachmentConversationId.length > 0,
      conversationUsesDraftKey: attachmentConversationId !== conversationId,
      mimeType: draft.file.type,
      sizeBytes: draft.file.size,
    });
    uploadAgentAttachmentFile({
      conversationId: attachmentConversationId,
      assertCurrent: () => { if (!current()) throw new Error('chat.input.workspaceChanged'); },
    }, draft.file, draft.source)
      .then((attachment) => {
        const draftRetained = draftsRef.current.some((item) => item.id === draft.id);
        void reportFoundationAttachmentUploadDebug('A-B', 'upload-resolved', {
          draftId: draft.id,
          draftRetained,
          attachmentIdPresent: Boolean(attachment.attachment_id),
          objectRefPresent: Boolean(attachment.object_ref),
        });
        if (!current() || !draftRetained) {
          if (uploadEpoch === useSessionStore.getState().sessionEpoch) void deleteAgentAttachment(attachment);
          return;
        }
        patchDraft(draft.id, { status: 'ready', progress: 100, attachment });
      })
      .catch((error) => {
        if (!current()) return;
        log.error('agentChat', 'attachment upload failed', error);
        const errorMessage = error instanceof Error ? error.message : 'upload_failed';
        void reportFoundationAttachmentUploadDebug('A-D', 'upload-rejected', {
          draftId: draft.id,
          draftRetained: draftsRef.current.some((item) => item.id === draft.id),
          errorName: error instanceof Error ? error.name : typeof error,
          errorMessage,
        });
        patchDraft(draft.id, { status: 'failed', progress: 0, error: errorMessage });
      });
  }, [conversationId, patchDraft]);

  const addFiles = useCallback((files: File[], source?: AgentAttachmentSourceInput) => {
    void reportFoundationAttachmentUploadDebug('A-C', 'files-selected', {
      disabled,
      fileCount: files.length,
      mimeTypes: files.map((file) => file.type),
      sizes: files.map((file) => file.size),
      conversationIdPresent: conversationId.length > 0,
    });
    if (disabled || files.length === 0) return;
    if (source && files.length !== 1) throw new Error('chat.input.invalidLineRange');
    const added = files.map<AgentAttachmentDraft>((file) => ({
      id: nextDraftId(),
      name: file.name || fallbackName,
      mimeType: file.type || 'application/octet-stream',
      size: file.size,
      previewUrl: file.type.startsWith('image/') ? URL.createObjectURL(file) : null,
      status: 'uploading',
      progress: 0,
      file,
      source,
    }));
    draftsRef.current = [...draftsRef.current, ...added];
    setDrafts(draftsRef.current);
    added.forEach((draft) => {
      uploadDraft(draft);
    });
  }, [disabled, fallbackName, uploadDraft]);

  const handlePaste = useCallback((event: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = Array.from(event.clipboardData.files);
    if (files.length) {
      event.preventDefault();
      addFiles(files);
      return;
    }
    // WebKit on Linux can deliver an empty DataTransfer for an image-only
    // clipboard. Read during that original gesture, without replacing the
    // platform clipboard or interfering with ordinary text/rich-text paste.
    if (disabled || !event.nativeEvent.isTrusted
      || event.clipboardData.types.length || event.clipboardData.items.length
      || !navigator.clipboard?.read) return;
    const generation = scopeRef.current.generation;
    const pasteEpoch = useSessionStore.getState().sessionEpoch;
    const current = () => scopeRef.current.generation === generation
      && useSessionStore.getState().sessionEpoch === pasteEpoch;
    setClipboardReads((previous) => ({
      generation, count: previous.generation === generation ? previous.count + 1 : 1,
    }));
    void (async () => {
      try {
        const items = await navigator.clipboard.read();
        if (!current()) return;
        const images = await Promise.all(items.filter((item) => item.types.includes('image/png'))
          .map((item) => item.getType('image/png')));
        if (!current()) return;
        addFiles(images.map((image) => new File([image], `${fallbackName}.png`, { type: 'image/png' })));
      } catch {
        if (current()) onPasteErrorRef.current?.('chat.input.clipboardReadFailed');
      } finally {
        if (current()) setClipboardReads((previous) => (
          previous.generation === generation
            ? { generation, count: Math.max(0, previous.count - 1) } : previous
        ));
      }
    })();
  }, [addFiles, disabled, fallbackName]);

  const retryDraft = useCallback((id: string) => {
    const draft = draftsRef.current.find((item) => item.id === id);
    if (draft?.status === 'failed') uploadDraft(draft);
  }, [uploadDraft]);

  useEffect(() => {
    draftsRef.current = drafts;
  }, [drafts]);

  // TW-D2: detach revokes local previews and reclaims only uploads that
  // never became a durable-ready ref. Ready refs remain staged in Station
  // OSS under the persisted draft; if a draft is truly abandoned (never
  // rehydrated), the Station OSS TTL sweeper is the final reclaimer.
  const detachDrafts = useCallback(() => {
    const current = draftsRef.current;
    draftsRef.current = [];
    setDrafts([]);
    current.forEach((draft) => {
      revokePreviewUrl(draft);
      if (draft.status !== 'ready') deleteUploadedAttachment(draft);
    });
  }, []);

  // Switching tasks detaches the outgoing draft WITHOUT deleting its ready
  // refs, then rehydrates the incoming draft from its durable refs.
  useEffect(() => {
    detachDrafts();
    const restored = (hydrateReadyAttachmentsRef.current?.() ?? [])
      .map(createRehydratedDraftAttachment);
    if (restored.length > 0) {
      draftsRef.current = restored;
      setDrafts(restored);
    }
  }, [conversationId, epoch, detachDrafts]);

  // History/version inputs are references in the same draft owner. Merge them
  // into the chip projection without re-uploading or deleting consumed objects.
  useEffect(() => {
    if (!stagedAttachments) return;
    const ready = draftsRef.current.filter((draft) => draft.status === 'ready');
    if (ready.length === stagedAttachments.length && ready.every((draft, index) => (
      draft.attachment?.attachment_id === stagedAttachments[index]?.attachment_id
      && draft.attachment.object_ref === stagedAttachments[index]?.object_ref
    ))) return;
    const pending = draftsRef.current.filter((draft) => draft.status !== 'ready');
    const restored = stagedAttachments.map((ref) => ready.find((draft) => (
      draft.attachment?.attachment_id === ref.attachment_id && draft.attachment.object_ref === ref.object_ref
    )) ?? createRehydratedDraftAttachment(ref));
    ready.filter((draft) => !restored.includes(draft)).forEach(revokePreviewUrl);
    draftsRef.current = [...restored, ...pending];
    setDrafts(draftsRef.current);
  }, [stagedAttachments]);

  // Closing the page keeps ready refs staged for the next launch.
  useEffect(() => () => {
    scopeRef.current.generation += 1;
    detachDrafts();
  }, [detachDrafts]);

  // Mirror the ready-ref list to the durable-draft owner. Identity is
  // guarded in the store action, so rehydration cannot start a write loop.
  useEffect(() => {
    // A switch/acceptance effect may already have replaced this rendered list.
    if (drafts !== draftsRef.current) return;
    const readyRefs = drafts
      .map((draft) => draft.attachment)
      .filter((attachment): attachment is AgentAttachmentRefInput => Boolean(attachment));
    onReadyAttachmentsChangeRef.current?.(readyRefs);
  }, [drafts]);

  return {
    drafts,
    readyAttachments: drafts
      .filter((draft) => draft.status === 'ready')
      .map((draft) => draft.attachment)
      .filter((attachment): attachment is AgentAttachmentRefInput => Boolean(attachment)),
    uploading: (clipboardReads.generation === scopeRef.current.generation && clipboardReads.count > 0)
      || drafts.some((draft) => draft.status === 'uploading'),
    failed: drafts.some(
      (draft) => draft.status === 'failed' || draft.status === 'rejected',
    ),
    addFiles,
    getInputScope,
    handlePaste,
    clearDrafts,
    acceptDrafts,
    rejectDraft,
    removeDraft,
    retryDraft,
  };
}
