import { createDesktopStore } from './createDesktopStore';
import { useSessionStore } from './session';
import {
  api,
  isAgentLifecycleStaleVersionError,
  isAgentLifecycleTerminalMutationError,
  normalizeAgentTurnStreamError,
  type AgentTurnQueueEditInput,
  type AgentTurnQueueEditOutput,
  type AgentTurnQueueEntry,
} from '../services/desktop_api';
import { createDesktopClientStorageRuntime } from '../storage/desktopClientStorage';

interface QueueEditScope {
  actorPtid: string;
  stationPeerId: string;
  epoch: number;
}

export interface QueueEditDraft {
  conversationId: string;
  entryId: string;
  text: string;
  entryRevision: number;
  conversationVersion: number;
  phase: 'unsubmitted' | 'saving' | 'failed' | 'stale' | 'unavailable';
  errorKey?: string;
  command?: AgentTurnQueueEditInput;
}

interface QueueEditState {
  scope: QueueEditScope | null;
  hydrated: boolean;
  drafts: Record<string, QueueEditDraft>;
  bootstrap: () => Promise<void>;
  teardown: () => void;
  begin: (entry: AgentTurnQueueEntry, conversationVersion: number) => void;
  setText: (conversationId: string, entryId: string, text: string) => void;
  discard: (conversationId: string, entryId: string) => void;
  rebase: (conversationId: string, entryId: string) => Promise<void>;
  submit: (conversationId: string, entryId: string) => Promise<AgentTurnQueueEditOutput | null>;
}

const STORAGE_KEY = 'pending-queue-edits';
const MAX_DRAFTS = 100;
const MAX_TEXT_LENGTH = 16 * 1024;
let persistenceChain: Promise<boolean> = Promise.resolve(true);
const hydrationTouchedKeys = new Set<string>();

export function flushChatQueueEditPersistence(): Promise<unknown> {
  return persistenceChain;
}

export function queueEditKey(conversationId: string, entryId: string): string {
  return JSON.stringify([conversationId, entryId]);
}

function currentScope(): QueueEditScope | null {
  const session = useSessionStore.getState();
  const actorPtid = session.currentUser?.actorPtid;
  return session.authenticated && actorPtid && session.stationPeerId
    ? { actorPtid, stationPeerId: session.stationPeerId, epoch: session.sessionEpoch }
    : null;
}

function scopeIsCurrent(scope: QueueEditScope | null): scope is QueueEditScope {
  const current = currentScope();
  return !!scope && !!current && scope.actorPtid === current.actorPtid
    && scope.stationPeerId === current.stationPeerId && scope.epoch === current.epoch;
}

function repository(scope: QueueEditScope) {
  return createDesktopClientStorageRuntime({
    ptid: scope.actorPtid, stationPeerId: scope.stationPeerId,
  }).repositories.agentComposerDrafts;
}

function parseDrafts(raw: unknown): Record<string, QueueEditDraft> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result: Record<string, QueueEditDraft> = {};
  for (const value of Object.values(raw).slice(0, MAX_DRAFTS)) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
    const draft = value as Partial<QueueEditDraft>;
    if (typeof draft.conversationId !== 'string' || !draft.conversationId
      || typeof draft.entryId !== 'string' || !draft.entryId
      || typeof draft.text !== 'string' || draft.text.length > MAX_TEXT_LENGTH
      || !Number.isSafeInteger(draft.entryRevision) || (draft.entryRevision ?? 0) < 1
      || !Number.isSafeInteger(draft.conversationVersion) || (draft.conversationVersion ?? 0) < 1) continue;
    const command = draft.command;
    const validCommand = command && command.conversation_id === draft.conversationId
      && command.queue_entry_id === draft.entryId && command.user_input === draft.text
      && command.expected_entry_revision === draft.entryRevision
      && command.expected_conversation_version === draft.conversationVersion
      && typeof command.idempotency_key === 'string' && !!command.idempotency_key;
    result[queueEditKey(draft.conversationId, draft.entryId)] = {
      conversationId: draft.conversationId, entryId: draft.entryId, text: draft.text,
      entryRevision: draft.entryRevision!, conversationVersion: draft.conversationVersion!,
      phase: 'unsubmitted', command: validCommand ? command : undefined,
    };
  }
  return result;
}

// chatRuntime owns hydration and teardown. Views only render drafts and issue
// commands; a process reopen never automatically submits an offline edit.
export const useChatQueueEditStore = createDesktopStore<QueueEditState>('chatQueueEdits', (set, get) => ({
  scope: null,
  hydrated: false,
  drafts: {},
  bootstrap: async () => {
    const scope = currentScope();
    if (!scope || (scopeIsCurrent(get().scope) && get().hydrated)) return;
    if (!scopeIsCurrent(get().scope)) {
      hydrationTouchedKeys.clear();
      set({ scope, drafts: {}, hydrated: false });
    }
    const ownedScope = get().scope!;
    await persistenceChain;
    let saved: unknown;
    try {
      saved = await repository(ownedScope).readValue(STORAGE_KEY);
    } catch {
      // Keep local edits and the unread durable document. Reconcile retries
      // hydration before allowing this projection to replace stored drafts.
      return;
    }
    if (!scopeIsCurrent(ownedScope) || get().scope !== ownedScope || get().hydrated) return;
    const restored = parseDrafts(saved);
    for (const key of hydrationTouchedKeys) delete restored[key];
    set((state) => ({ drafts: { ...restored, ...state.drafts }, hydrated: true }));
  },
  teardown: () => {
    hydrationTouchedKeys.clear();
    set({ scope: null, drafts: {}, hydrated: false });
  },
  begin: (entry, conversationVersion) => {
    if (!scopeIsCurrent(get().scope) || !get().hydrated) return;
    const key = queueEditKey(entry.conversation_id, entry.queue_entry_id);
    if (get().drafts[key]) return;
    set((state) => ({
      drafts: {
        ...state.drafts,
        [key]: {
          conversationId: entry.conversation_id, entryId: entry.queue_entry_id,
          text: entry.user_input, entryRevision: entry.revision, conversationVersion,
          phase: 'unsubmitted',
        },
      },
    }));
  },
  setText: (conversationId, entryId, text) => {
    if (!scopeIsCurrent(get().scope)) return;
    const key = queueEditKey(conversationId, entryId);
    const draft = get().drafts[key];
    if (!draft || draft.phase === 'saving' || draft.text === text) return;
    set((state) => ({ drafts: {
      ...state.drafts,
      [key]: { ...draft, text, command: undefined, phase: 'unsubmitted', errorKey: undefined },
    } }));
  },
  discard: (conversationId, entryId) => {
    if (!scopeIsCurrent(get().scope)) return;
    const key = queueEditKey(conversationId, entryId);
    if (get().drafts[key]?.phase === 'saving') return;
    set((state) => {
      const drafts = { ...state.drafts };
      delete drafts[key];
      return { drafts };
    });
  },
  rebase: async (conversationId, entryId) => {
    const scope = get().scope;
    const key = queueEditKey(conversationId, entryId);
    const draft = get().drafts[key];
    if (!scopeIsCurrent(scope) || !get().hydrated || !draft || draft.phase === 'saving') return;
    try {
      const queue = await api.listAgentTurnQueue(conversationId);
      if (!scopeIsCurrent(scope) || get().drafts[key] !== draft) return;
      const entry = queue.entries.find((item) => item.queue_entry_id === entryId);
      set((state) => ({ drafts: {
        ...state.drafts,
        [key]: entry
          ? { ...draft, entryRevision: entry.revision, conversationVersion: queue.conversation_version,
            phase: 'unsubmitted', command: undefined, errorKey: undefined }
          : { ...draft, phase: 'unavailable', errorKey: 'chat.queue.noLongerPending' },
      } }));
    } catch {
      if (scopeIsCurrent(scope) && get().drafts[key] === draft) {
        set((state) => ({ drafts: {
          ...state.drafts, [key]: { ...draft, phase: 'failed', errorKey: 'chat.queue.readFailed' },
        } }));
      }
    }
  },
  submit: async (conversationId, entryId) => {
    const scope = get().scope;
    const key = queueEditKey(conversationId, entryId);
    const draft = get().drafts[key];
    if (!scopeIsCurrent(scope) || !get().hydrated || !draft || !draft.text.trim()
      || draft.phase === 'saving' || draft.phase === 'stale' || draft.phase === 'unavailable') return null;
    const command = draft.command ?? {
      conversation_id: conversationId, queue_entry_id: entryId, user_input: draft.text,
      idempotency_key: `queue-edit:${crypto.randomUUID()}`,
      expected_entry_revision: draft.entryRevision,
      expected_conversation_version: draft.conversationVersion,
    };
    const pending: QueueEditDraft = { ...draft, command, phase: 'saving', errorKey: undefined };
    if (parseDrafts({ ...get().drafts, [key]: pending })[key]?.command !== command) {
      set((state) => ({ drafts: {
        ...state.drafts,
        [key]: { ...pending, phase: 'failed', errorKey: 'chat.queue.draftStorageLimit' },
      } }));
      return null;
    }
    set((state) => ({ drafts: { ...state.drafts, [key]: pending } }));
    // The synchronous subscription captures this exact command and scope.
    // Dispatch only after that write succeeds, so a reopen can retry its key.
    const persisted = await persistenceChain;
    if (!scopeIsCurrent(scope) || get().scope !== scope || get().drafts[key] !== pending) return null;
    if (!persisted) {
      set((state) => ({ drafts: {
        ...state.drafts,
        [key]: { ...pending, phase: 'failed', errorKey: 'chat.queue.localSaveFailed' },
      } }));
      return null;
    }
    try {
      const response = await api.editQueuedAgentTurn(command);
      if (!scopeIsCurrent(scope) || get().drafts[key] !== pending) return null;
      set((state) => {
        const drafts = { ...state.drafts };
        delete drafts[key];
        return { drafts };
      });
      return response;
    } catch (error) {
      if (!scopeIsCurrent(scope) || get().drafts[key] !== pending) return null;
      const typedError = normalizeAgentTurnStreamError(error).typedError;
      const stale = isAgentLifecycleStaleVersionError(typedError);
      const unavailable = isAgentLifecycleTerminalMutationError(typedError);
      set((state) => ({ drafts: {
        ...state.drafts,
        [key]: {
          ...pending, phase: stale ? 'stale' : unavailable ? 'unavailable' : 'failed',
          errorKey: stale ? 'chat.queue.editConflict' : unavailable
            ? 'chat.queue.noLongerPending' : 'chat.queue.editFailed',
        },
      } }));
      return null;
    }
  },
}));

useChatQueueEditStore.subscribe((state, previous) => {
  if (state.scope !== previous.scope || state.drafts === previous.drafts
    || !scopeIsCurrent(state.scope)) return;
  if (!state.hydrated) {
    for (const key of new Set([...Object.keys(state.drafts), ...Object.keys(previous.drafts)])) {
      if (state.drafts[key] !== previous.drafts[key]) hydrationTouchedKeys.add(key);
    }
    return;
  }
  const storage = repository(state.scope);
  const drafts = parseDrafts(state.drafts);
  persistenceChain = persistenceChain
    .then(() => storage.write(STORAGE_KEY, drafts))
    .then(() => true, () => false);
});
