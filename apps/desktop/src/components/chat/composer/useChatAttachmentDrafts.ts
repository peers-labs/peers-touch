import { useCallback, useEffect, useRef, useState } from 'react';
import { convertFileSrc } from '@tauri-apps/api/core';
import {
  chatMediaKindFromMimeFilename,
  type ChatMediaTransferStatus,
} from '@peers-touch/client-chat-core';

import { imServiceV1 } from '../../../services/im-service';
import type { MessagingLocalAttachmentIntent } from '../../../services/im-service-contract';
import { log } from '../../../utils/logger';
import type { LocalAttachmentDraft } from '../../../messaging/optimisticOutbound';
import { useSessionStore } from '../../../store/session';

export type ChatDraftStatus = Exclude<ChatMediaTransferStatus, 'queued'>;

export interface ChatDraftAttachment {
  id: string;
  attempt: number;
  file?: File;
  filePath?: string;
  name: string;
  mimeType: string;
  contentKind: 'file' | 'voice_note';
  size: number;
  durationSeconds?: number;
  previewUrl: string | null;
  ownsPreviewUrl: boolean;
  status: ChatDraftStatus;
  managedSource: boolean;
  attachment?: MessagingLocalAttachmentIntent;
}

interface UseChatAttachmentDraftsOptions {
  conversationId: string;
  disabled: boolean;
  editing: boolean;
  fallbackName: string;
  onUploadFailed: () => void;
}

function nextDraftId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

export interface ChatAttachmentPreview {
  previewUrl: string | null;
  ownsPreviewUrl: boolean;
}

export function createChatAttachmentPreview(
  mimeType: string,
  filename: string,
  source: File | string,
): ChatAttachmentPreview {
  const mediaKind = chatMediaKindFromMimeFilename(mimeType, filename);
  if (mediaKind !== 'image' && mediaKind !== 'video') {
    return { previewUrl: null, ownsPreviewUrl: false };
  }
  if (typeof source === 'string') {
    return { previewUrl: convertFileSrc(source), ownsPreviewUrl: false };
  }
  return { previewUrl: URL.createObjectURL(source), ownsPreviewUrl: true };
}

export function revokeChatAttachmentPreview(preview: ChatAttachmentPreview): void {
  if (preview.ownsPreviewUrl && preview.previewUrl?.startsWith('blob:')) {
    URL.revokeObjectURL(preview.previewUrl);
  }
}

interface AddDraftFilesOptions {
  durationSeconds?: number;
}

function createDraftAttachment(
  file: File,
  fallbackName: string,
  options?: AddDraftFilesOptions,
): ChatDraftAttachment {
  const mimeType = file.type || 'application/octet-stream';
  return {
    id: nextDraftId(),
    attempt: 0,
    file,
    name: file.name || fallbackName,
    mimeType,
    contentKind: 'file',
    size: file.size,
    durationSeconds: options?.durationSeconds,
    ...createChatAttachmentPreview(mimeType, file.name, file),
    status: 'uploading',
    managedSource: false,
  };
}

export function createPickedDraftAttachment(
  attachment: MessagingLocalAttachmentIntent,
  fallbackName: string,
): ChatDraftAttachment {
  const name = attachment.filename || fallbackName;
  const mimeType = attachment.mimeType || 'application/octet-stream';
  const valid = Boolean(attachment.filePath) && (attachment.size ?? 0) > 0;
  return {
    id: nextDraftId(),
    attempt: 0,
    filePath: attachment.filePath,
    name,
    mimeType,
    contentKind: attachment.contentKind,
    size: attachment.size ?? 0,
    durationSeconds: attachment.durationMs > 0 ? attachment.durationMs / 1000 : undefined,
    ...createChatAttachmentPreview(mimeType, name, attachment.filePath),
    status: valid ? 'ready' : 'failed',
    managedSource: valid,
    attachment: valid ? attachment : undefined,
  };
}

export function useChatAttachmentDrafts({
  conversationId,
  disabled,
  editing,
  fallbackName,
  onUploadFailed,
}: UseChatAttachmentDraftsOptions) {
  const draftsRef = useRef<ChatDraftAttachment[]>([]);
  const [drafts, setDrafts] = useState<ChatDraftAttachment[]>([]);
  const epoch = useSessionStore(state => state.sessionEpoch);
  const scopeRef = useRef({ key: `${epoch}:${conversationId}`, generation: 0 });
  if (scopeRef.current.key !== `${epoch}:${conversationId}`) {
    scopeRef.current = { key: `${epoch}:${conversationId}`, generation: scopeRef.current.generation + 1 };
  }
  const getInputScope = useCallback(() => (
    `${useSessionStore.getState().sessionEpoch}:${scopeRef.current.key}:${scopeRef.current.generation}`
  ), []);

  const patchDraft = useCallback((id: string, patch: Partial<ChatDraftAttachment>) => {
    setDrafts((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  }, []);

  const discardManagedSource = useCallback((item: ChatDraftAttachment) => {
    if (!item.managedSource || !item.attachment?.filePath) return;
    imServiceV1.messaging.discardAttachmentSource(item.attachment.filePath).catch((error) => {
      log.warn('chat', 'discard staged attachment source failed', error);
    });
  }, []);

  const clearDrafts = useCallback((discardSources = true) => {
    scopeRef.current.generation += 1;
    setDrafts((prev) => {
      prev.forEach((item) => {
        revokeChatAttachmentPreview(item);
        if (discardSources) discardManagedSource(item);
      });
      return [];
    });
  }, [discardManagedSource]);

  const stageDraft = useCallback(async (
    item: ChatDraftAttachment,
  ): Promise<MessagingLocalAttachmentIntent | undefined> => {
    if (item.status === 'ready' && item.attachment) return item.attachment;
    if (!item.file && !item.filePath) return;
    patchDraft(item.id, {
      attempt: item.attempt + 1,
      status: 'uploading',
    });
    if (item.filePath && item.size <= 0) {
      patchDraft(item.id, { status: 'failed', attachment: undefined });
      onUploadFailed();
      return;
    }
    try {
      const filePath = item.filePath ?? await imServiceV1.messaging.stageAttachmentSource(
        item.name,
        new Uint8Array(await item.file!.arrayBuffer()),
      );
      const attachment: MessagingLocalAttachmentIntent = {
        filePath,
        filename: item.name,
        mimeType: item.mimeType,
        contentKind: item.contentKind,
        durationMs: Math.max(0, Math.round((item.durationSeconds ?? 0) * 1000)),
      };
      patchDraft(item.id, {
        status: 'ready',
        attachment,
        managedSource: !item.filePath,
      });
      return attachment;
    } catch (error) {
      log.error('chat', 'composer attachment staging failed', error);
      patchDraft(item.id, { status: 'failed' });
      onUploadFailed();
    }
  }, [onUploadFailed, patchDraft]);

  const addFiles = useCallback((files: File[], options?: AddDraftFilesOptions) => {
    if (editing || disabled || files.length === 0) return;
    const nextItems = files.map((file) => createDraftAttachment(file, fallbackName, options));
    setDrafts((prev) => [...prev, ...nextItems]);
    nextItems.forEach((item) => {
      stageDraft(item).catch((error) => {
        log.error('chat', 'composer attachment staging task failed', error);
      });
    });
  }, [disabled, editing, fallbackName, stageDraft]);

  // Snapshot local descriptors for an optimistic message. Blob ownership moves
  // to the optimistic row, so these URLs must not be revoked by the composer.
  const describeDrafts = useCallback((): LocalAttachmentDraft[] => {
    return draftsRef.current.map((item) => ({
      localId: item.id,
      previewUrl: item.previewUrl,
      ownsPreviewUrl: item.ownsPreviewUrl,
      filename: item.name,
      mimeType: item.mimeType,
      size: item.size,
      isImage: chatMediaKindFromMimeFilename(item.mimeType, item.name) === 'image',
      durationSeconds: item.durationSeconds,
    }));
  }, []);

  // Resolve every current draft to a sendable intent, staging raw File picks in
  // the background. Already-staged intents resolve immediately.
  const stageAll = useCallback(async (): Promise<MessagingLocalAttachmentIntent[]> => {
    const results = await Promise.all(draftsRef.current.map((item) => stageDraft(item)));
    return results
      .filter((item): item is MessagingLocalAttachmentIntent => Boolean(item));
  }, [stageDraft]);

  // Drop composer draft state without revoking previews or discarding staged
  // sources; ownership has moved to the optimistic outbound message.
  const detachDrafts = useCallback((ids: readonly string[]) => {
    const accepted = new Set(ids);
    // Transfer before yielding; unmount cleanup must no longer own these previews.
    draftsRef.current = draftsRef.current.filter((item) => !accepted.has(item.id));
    setDrafts((current) => current.filter((item) => !accepted.has(item.id)));
  }, []);

  const appendReadyAttachment = useCallback((attachment: MessagingLocalAttachmentIntent) => {
    setDrafts((prev) => [
      ...prev,
      {
        id: nextDraftId(),
        attempt: 0,
        name: attachment.filename || fallbackName,
        mimeType: attachment.mimeType || 'application/octet-stream',
        contentKind: attachment.contentKind,
        size: attachment.size ?? 0,
        durationSeconds: attachment.durationMs > 0 ? attachment.durationMs / 1000 : undefined,
        ...createChatAttachmentPreview(
          attachment.mimeType,
          attachment.filename,
          attachment.filePath,
        ),
        status: 'ready',
        managedSource: false,
        attachment,
      },
    ]);
  }, [fallbackName]);

  const appendPickedAttachment = useCallback((attachment: MessagingLocalAttachmentIntent) => {
    const item = createPickedDraftAttachment(attachment, fallbackName);
    setDrafts((prev) => [...prev, item]);
    if (item.status === 'failed') onUploadFailed();
  }, [fallbackName, onUploadFailed]);

  const removeDraft = useCallback((id: string) => {
    setDrafts((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target) {
        revokeChatAttachmentPreview(target);
        discardManagedSource(target);
      }
      return prev.filter((item) => item.id !== id);
    });
  }, [discardManagedSource]);

  const retryDraft = useCallback((id: string) => {
    const item = draftsRef.current.find((draft) => draft.id === id);
    if (item) {
      stageDraft(item).catch((error) => {
        log.error('chat', 'composer attachment staging retry failed', error);
      });
    }
  }, [stageDraft]);

  useEffect(() => {
    draftsRef.current = drafts;
  }, [drafts]);

  useEffect(() => () => {
    scopeRef.current.generation += 1;
    draftsRef.current.forEach((item) => {
      revokeChatAttachmentPreview(item);
      discardManagedSource(item);
    });
  }, [discardManagedSource]);

  useEffect(() => {
    clearDrafts();
  }, [clearDrafts, conversationId]);

  const readyAttachments = drafts
    .map((item) => item.attachment)
    .filter((item): item is MessagingLocalAttachmentIntent => Boolean(item));
  const uploading = drafts.some((item) => item.status === 'uploading');
  const failed = drafts.some((item) => item.status === 'failed');

  return {
    drafts,
    readyAttachments,
    uploading,
    failed,
    addFiles,
    getInputScope,
    appendPickedAttachment,
    appendReadyAttachment,
    clearDrafts,
    removeDraft,
    retryDraft,
    describeDrafts,
    stageAll,
    detachDrafts,
  };
}
