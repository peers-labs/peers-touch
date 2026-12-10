import type { ResourceReference } from './composer-data';
import type { AttachmentView, ConversationMessage } from './types';

export interface ComposerDraft {
  text: string;
  resources: ResourceReference[];
  fullAccess: boolean;
  modelId: string;
  attachments: AttachmentView[];
  extensionIds: string[];
  /**
   * Legacy per-draft workspace selector carried by persisted request snapshots.
   * The live conversation owns executionSpaceId; historical requestDraft values
   * must keep the original id so retry regenerates the exact saved snapshot.
   */
  workspaceId?: string;
}

export interface QueuedDraft {
  id: string;
  draft: ComposerDraft;
}

export interface ConversationSession {
  /** Initial choice is a Conversation fact, never a mutable Turn input. */
  executionSpaceId?: string;
  messages: readonly ConversationMessage[];
  draft: ComposerDraft;
  queue: QueuedDraft[];
  /** A pending snapshot borrows the composer; the unsent draft stays intact. */
  queueEdit?: { id: string; draft: ComposerDraft; wasPaused: boolean };
  directionEdit?: { turnId: string; draft: ComposerDraft };
  directions?: { id: string; turnId: string; resources: ResourceReference[]; attachments?: AttachmentView[];
    text: string; status: 'pending' | 'applied' | 'unapplied' | 'withdrawn' }[];
  paused: boolean;
  running: { id: string; draft: ComposerDraft; boundary?: 'settled' | 'unavailable' } | null;
}

/** A simulation snapshot is accepted only while its original boundary is usable. */
export function submitResourceDirection(session: ConversationSession): ConversationSession {
  const edit = session.directionEdit;
  if (!edit || session.running?.id !== edit.turnId || session.running.boundary !== 'settled'
    || (!edit.draft.text.trim() && !edit.draft.resources.length && !edit.draft.attachments.length)) return session;
  return { ...session, directionEdit: undefined, directions: [...session.directions ?? [], {
    id: draftId(), turnId: edit.turnId, text: edit.draft.text,
    resources: structuredClone(edit.draft.resources), attachments: structuredClone(edit.draft.attachments), status: 'pending',
  }] };
}

export function returnDirectionToDraft(session: ConversationSession): ConversationSession {
  const edit = session.directionEdit;
  if (!edit) return session;
  return { ...session, directionEdit: undefined, draft: { ...session.draft,
    text: [session.draft.text, edit.draft.text].filter(Boolean).join('\n'),
    resources: [...session.draft.resources, ...edit.draft.resources.filter(resource =>
      !session.draft.resources.some(existing => existing.id === resource.id))],
    attachments: [...session.draft.attachments, ...edit.draft.attachments.filter(item =>
      !session.draft.attachments.some(existing => existing.id === item.id))],
  } };
}

export function emptyDraft(extensionIds: string[]): ComposerDraft {
  return {
    text: '', resources: [], fullAccess: false,
    modelId: '', attachments: [], extensionIds,
  };
}

/** Selecting a target carries chosen resources, while retaining the source draft. */
export function carryDraftResources(target: ComposerDraft, source: ComposerDraft): ComposerDraft {
  return { ...target,
    resources: [...target.resources, ...source.resources.filter(item => !target.resources.some(existing => existing.id === item.id))],
    attachments: [...target.attachments, ...source.attachments.filter(item => !target.attachments.some(existing => existing.id === item.id))],
  };
}

/** The remote preview runs over HTTP, where randomUUID may be unavailable. */
export function draftId(): string {
  return globalThis.crypto?.randomUUID?.()
    ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}
