import { SEED_TOPICS } from '../agent-data';
import type { TopicRecord } from '../types';
import { refreshSeedMessage, seedForTopic } from './conversation-data';
import { draftId, emptyDraft, type ComposerDraft, type ConversationSession } from './composer-state';
import type { ConversationMessage } from './types';
import { WORKSPACE_CHOICES } from './composer-data';

export const CONVERSATION_STORAGE_KEY = 'peers.ui-system.agent.conversations.1';

export interface ConversationWorkspace {
  version: 1;
  topics: readonly TopicRecord[];
  sessions: Record<string, ConversationSession>;
  selectedByAgent: Record<string, string | null>;
}

export const sessionKey = (agentId: string, topicId: string) => `${agentId}:${topicId}`;
const clone = <T,>(value: T): T => structuredClone(value);

function createSeedSession(topic: TopicRecord): ConversationSession {
  return {
    messages: clone(seedForTopic(topic.id).filter(message => message.status !== 'queued')),
    executionSpaceId: WORKSPACE_CHOICES[0].id,
    draft: { ...emptyDraft([]), text: topic.draft },
    queue: [], paused: false, running: null,
  };
}

export function createWorkspace(): ConversationWorkspace {
  return {
    version: 1,
    topics: SEED_TOPICS.map(topic => ({ ...topic, createdAt: topic.createdAt ?? topic.updatedAt })),
    selectedByAgent: {},
    sessions: Object.fromEntries(SEED_TOPICS.map(topic => [sessionKey(topic.agentId, topic.id), createSeedSession(topic)])),
  };
}

/**
 * Returning browsers restore a persisted workspace that predates newer seed
 * specimens. Append any seed topics/sessions the stored workspace is missing
 * so new review samples stay visible; user topics and edits are untouched.
 */
function reconcileSeedTopics(state: ConversationWorkspace): ConversationWorkspace {
  const present = new Set(state.topics.map(topic => sessionKey(topic.agentId, topic.id)));
  const missing = SEED_TOPICS.filter(topic => !present.has(sessionKey(topic.agentId, topic.id)));
  if (missing.length === 0) return state;
  const sessions = { ...state.sessions };
  for (const topic of missing) sessions[sessionKey(topic.agentId, topic.id)] = createSeedSession(topic);
  return {
    ...state,
    topics: [...state.topics, ...missing.map(topic => ({ ...topic, createdAt: topic.createdAt ?? topic.updatedAt }))],
    sessions,
  };
}

/** Optional review deep link: ?topic=<seedTopicId> pins that topic on load. */
function deepLinkedTopicId(): string | null {
  try {
    return new URLSearchParams(window.location.search).get('topic');
  } catch {
    return null;
  }
}

function applyDeepLinkSelection(state: ConversationWorkspace): ConversationWorkspace {
  const topicId = deepLinkedTopicId();
  if (!topicId) return state;
  const topic = state.topics.find(item => item.id === topicId);
  if (!topic) return state;
  return selectTopic(state, topic.agentId, topic.id);
}

export function selectTopic(state: ConversationWorkspace, agentId: string, topicId: string) {
  if (!state.topics.some(topic => topic.id === topicId && topic.agentId === agentId)) return state;
  return { ...state, selectedByAgent: { ...state.selectedByAgent, [agentId]: topicId } };
}

export function createTopic(state: ConversationWorkspace, agentId: string, title: string, draft: ComposerDraft) {
  const id = `topic-${draftId()}`;
  const topic: TopicRecord = {
    id, agentId, title, updatedAt: new Date().toISOString(), createdAt: new Date().toISOString(),
    messageCount: 0, draft: '',
  };
  return selectTopic({
    ...state, topics: [topic, ...state.topics],
    sessions: { ...state.sessions, [sessionKey(agentId, id)]: {
      messages: [], draft: clone(draft), queue: [], paused: false, running: null,
    } },
  }, agentId, id);
}

/** Rewrite identity references together; copied tool/attachment payloads never share objects. */
function cloneHistory(messages: readonly ConversationMessage[]): ConversationMessage[] {
  const turns = new Map<string, string>();
  const id = () => draftId();
  return clone(messages).map(message => {
    if (!turns.has(message.turnId)) turns.set(message.turnId, id());
    return {
      ...message, id: id(), turnId: turns.get(message.turnId)!,
      ...(message.status === 'streaming' ? {
        status: 'cancelled' as const, thinkingDone: true,
      } : {}),
      attachments: message.attachments?.map(attachment => ({ ...attachment, id: id() })),
      tools: message.tools?.map(tool => ({
        ...tool, id: id(), lines: tool.lines?.map(line => ({ ...line, id: id() })),
      })),
      attribution: message.attribution?.map(item => ({ ...item, id: id() })),
      parts: message.parts?.map(part => ({
        ...part, id: id(),
        ...(part.kind === 'tool' ? { tool: { ...part.tool, id: id(),
          lines: part.tool.lines?.map(line => ({ ...line, id: id() })) } } : {}),
        ...(part.kind === 'references' ? { entries: part.entries.map(entry => ({ ...entry, id: id() })) } : {}),
      })),
    };
  });
}

/**
 * OpenCode semantics: before excludes the selected user turn. Its prompt and
 * attachments enter a new draft; copying history never executes or cancels the source.
 */
export function forkTopic(
  state: ConversationWorkspace, agentId: string, topicId: string, messageId?: string, boundary: 'before' | 'after' = 'before',
): ConversationWorkspace {
  const source = state.topics.find(topic => topic.id === topicId && topic.agentId === agentId);
  const session = state.sessions[sessionKey(agentId, topicId)];
  if (!source || !session) return state;
  const found = messageId === undefined ? session.messages.length
    : session.messages.findIndex(message => message.id === messageId
      && message.role === (boundary === 'after' ? 'assistant' : 'user'));
  if (found < 0) return state;
  const index = messageId && boundary === 'after' ? found + 1 : found;
  const selected = boundary === 'before' ? session.messages[index] : undefined;
  const context = normalizeDraft(selected?.requestDraft ?? session.draft);
  const draft = clone({
    ...context, text: selected?.content ?? '',
    attachments: selected?.attachments ?? [],
  });
  const id = `topic-${draftId()}`;
  const createdAt = new Date().toISOString();
  const existingTitles = new Set(state.topics.map(topic => topic.title));
  let number = 1;
  while (existingTitles.has(`${source.title} (fork #${number})`)) number++;
  const history = cloneHistory(session.messages.slice(0, index));
  const topic: TopicRecord = {
    id, agentId, title: `${source.title} (fork #${number})`,
    updatedAt: createdAt, createdAt, messageCount: history.length, draft: draft.text,
    fork: {
      sourceTopicId: source.id, sourceTitle: source.title,
      beforeMessageId: boundary === 'before' ? messageId : undefined,
      afterMessageId: boundary === 'after' ? messageId : undefined,
      prompt: selected?.content ?? '', rootTopicId: source.fork?.rootTopicId ?? source.id, createdAt,
    },
  };
  return selectTopic({
    ...state, topics: [topic, ...state.topics],
    sessions: { ...state.sessions, [sessionKey(agentId, id)]: {
      messages: history, draft, executionSpaceId: session.executionSpaceId, queue: [], paused: false, running: null,
    } },
  }, agentId, id);
}

export function relatedTopics(state: ConversationWorkspace, topicId: string | null): readonly TopicRecord[] {
  const selected = state.topics.find(topic => topic.id === topicId);
  if (!selected) return [];
  const root = selected.fork?.rootTopicId ?? selected.id;
  return state.topics.filter(topic => topic.agentId === selected.agentId
    && (topic.id === root || topic.fork?.rootTopicId === root))
    .sort((a, b) => (a.id === root ? -1 : b.id === root ? 1 : b.updatedAt.localeCompare(a.updatedAt)));
}

export function discardTopics(state: ConversationWorkspace, agentIds: readonly string[], topicIds: readonly string[]) {
  const removed = state.topics.filter(topic => agentIds.includes(topic.agentId) || topicIds.includes(topic.id));
  const topics = state.topics.filter(topic => !removed.includes(topic));
  const removedKeys = new Set(removed.map(topic => sessionKey(topic.agentId, topic.id)));
  const selectedByAgent = { ...state.selectedByAgent };
  for (const [agentId, selectedId] of Object.entries(selectedByAgent)) {
    if (agentIds.includes(agentId)) delete selectedByAgent[agentId];
    else if (selectedId && removed.some(topic => topic.id === selectedId)) {
      const source = removed.find(topic => topic.id === selectedId)?.fork?.sourceTopicId;
      selectedByAgent[agentId] = topics.some(topic => topic.id === source) ? source! : null;
    }
  }
  return {
    ...state, topics, selectedByAgent,
    sessions: Object.fromEntries(Object.entries(state.sessions).filter(([key]) => !removedKeys.has(key))),
  };
}

/** Refresh interrupts simulation, never replays queued or running operations automatically. */
export function restoreWorkspace(serialized: string | null): ConversationWorkspace {
  if (!serialized) return applyDeepLinkSelection(createWorkspace());
  try {
    const state: ConversationWorkspace = JSON.parse(serialized);
    if (state.version !== 1 || !Array.isArray(state.topics) || !state.sessions || !state.selectedByAgent
      || !state.topics.every(topic => typeof topic.id === 'string' && typeof topic.agentId === 'string'
        && typeof topic.title === 'string' && typeof topic.updatedAt === 'string'
        && validSession(state.sessions[sessionKey(topic.agentId, topic.id)]))) return createWorkspace();
    const restored: ConversationWorkspace = {
      ...state,
      selectedByAgent: Object.fromEntries(Object.entries(state.selectedByAgent).map(([agentId, topicId]) =>
        [agentId, state.topics.some(topic => topic.id === topicId && topic.agentId === agentId) ? topicId : null])),
      sessions: Object.fromEntries(Object.entries(state.sessions).map(([key, session]) => [key, {
        ...session, running: null, paused: session.paused || !!session.running || session.queue.length > 0,
        executionSpaceId: session.executionSpaceId ?? ('workspaceId' in session.draft
          && typeof session.draft.workspaceId === 'string'
          && WORKSPACE_CHOICES.some(space => 'workspaceId' in session.draft && space.id === session.draft.workspaceId)
          ? session.draft.workspaceId : session.messages.length ? WORKSPACE_CHOICES[0].id : undefined),
        draft: normalizeDraft(session.draft),
        queue: session.queue.map(item => ({ ...item, draft: normalizeDraft(item.draft) })),
        directionEdit: session.directionEdit ? { ...session.directionEdit, draft: normalizeDraft(session.directionEdit.draft) } : undefined,
        directions: session.directions?.map(direction => direction.status === 'pending'
          ? { ...direction, status: 'unapplied' as const } : direction),
        queueEdit: session.queueEdit ? { ...session.queueEdit, draft: normalizeDraft(session.queueEdit.draft), wasPaused: true } : undefined,
        messages: session.messages.map(message => {
          if (message.requestDraft) message = { ...message, requestDraft: normalizeDraft(message.requestDraft) };
          const topic = state.topics.find(item => sessionKey(item.agentId, item.id) === key);
          const seeded = topic && SEED_TOPICS.some(item => item.id === topic.id && item.agentId === topic.agentId);
          return message.status === 'streaming'
            ? { ...message, status: 'cancelled', thinkingDone: true }
            : seeded ? refreshSeedMessage(topic.id, message) : message;
        }),
      }])),
    };
    return applyDeepLinkSelection(reconcileSeedTopics(restored));
  } catch {
    return createWorkspace();
  }
}

function validSession(session: ConversationSession | undefined): boolean {
  return !!session && Array.isArray(session.messages) && Array.isArray(session.queue)
    && validDraft(session.draft)
    && session.queue.every(item => typeof item.id === 'string' && validDraft(item.draft))
    && (!session.queueEdit || (typeof session.queueEdit.wasPaused === 'boolean'
      && session.queue.some(item => item.id === session.queueEdit?.id) && validDraft(session.queueEdit.draft)));
}

function validDraft(draft: ComposerDraft | undefined): boolean {
  return !!draft && typeof draft.text === 'string'
    && typeof draft.modelId === 'string' && typeof draft.fullAccess === 'boolean'
    && Array.isArray(draft.attachments) && Array.isArray(draft.extensionIds);
}

function normalizeDraft(draft: ComposerDraft): ComposerDraft {
  // Preserve the optional legacy workspace selector: historical requestDraft
  // snapshots must survive restoration verbatim for result retry.
  return { text: draft.text, resources: draft.resources ?? [], fullAccess: draft.fullAccess,
    modelId: draft.modelId, attachments: draft.attachments, extensionIds: draft.extensionIds,
    ...(draft.workspaceId !== undefined ? { workspaceId: draft.workspaceId } : {}) };
}

/** Initial confirmation is the only write to this Conversation's space. */
export function bindExecutionSpace(session: ConversationSession, id: string): ConversationSession {
  if (session.executionSpaceId || !WORKSPACE_CHOICES.some(choice => choice.id === id)) return session;
  return { ...session, executionSpaceId: id };
}
