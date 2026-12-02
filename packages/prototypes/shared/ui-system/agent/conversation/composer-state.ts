import { WORKSPACE_CHOICES } from './composer-data';
import type { AttachmentView, ConversationMessage } from './types';

export interface ComposerDraft {
  text: string;
  workspaceId: string;
  fullAccess: boolean;
  modelId: string;
  attachments: AttachmentView[];
  extensionIds: string[];
}

export interface QueuedDraft {
  id: string;
  draft: ComposerDraft;
}

export interface ConversationSession {
  messages: readonly ConversationMessage[];
  draft: ComposerDraft;
  queue: QueuedDraft[];
  /** A pending snapshot borrows the composer; the unsent draft stays intact. */
  queueEdit?: { id: string; draft: ComposerDraft; wasPaused: boolean };
  paused: boolean;
  running: { id: string; draft: ComposerDraft } | null;
}

export function emptyDraft(extensionIds: string[]): ComposerDraft {
  return {
    text: '', workspaceId: WORKSPACE_CHOICES[0].id, fullAccess: false,
    modelId: '', attachments: [], extensionIds,
  };
}

/** The remote preview runs over HTTP, where randomUUID may be unavailable. */
export function draftId(): string {
  return globalThis.crypto?.randomUUID?.()
    ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}
