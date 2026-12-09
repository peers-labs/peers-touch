import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const selectedAgent = vi.hoisted(() => ({
  id: 'agent-canonical-id',
  name: 'Agent Display Name',
}));

const agentState = vi.hoisted(() => ({
  agents: [selectedAgent],
  selectedAgent: selectedAgent.name,
}));

const currentSession = vi.hoisted(() => ({
  id: 'current-session',
  key: 'current-session',
  agent_name: selectedAgent.id,
  title: 'Current session',
  message_count: 1,
  created_at: '2026-08-28T00:00:00.000Z',
  updated_at: '2026-08-28T00:00:00.000Z',
  version: 4,
}));

const firstTopic = vi.hoisted(() => ({
  id: 'first-topic',
  key: 'first-topic',
  agent_name: selectedAgent.id,
  title: 'First topic',
  message_count: 0,
  created_at: '2026-08-27T00:00:00.000Z',
  updated_at: '2026-08-27T00:00:00.000Z',
  version: 4,
  titleState: 'manual' as const,
}));

const loadTopicsForAgent = vi.hoisted(() => vi.fn());
const mergeSessions = vi.hoisted(() => vi.fn());
const bootstrapSession = vi.hoisted(() => vi.fn());
const syncMessages = vi.hoisted(() => vi.fn());
const syncTurnQueue = vi.hoisted(() => vi.fn());
const selectSession = vi.hoisted(() => vi.fn());
const ensureDraftTopic = vi.hoisted(() => vi.fn());
const subscribe = vi.hoisted(() => vi.fn());
const subscribeTopics = vi.hoisted(() => vi.fn((
  _listener: (
    state: { topicsByAgentId: Record<string, typeof firstTopic[]> },
    previous: { topicsByAgentId: Record<string, typeof firstTopic[]> },
  ) => void,
) => vi.fn()));
const subscribeChat = vi.hoisted(() => vi.fn((
  _listener: (state: { currentSessionKey: string }, previous: { currentSessionKey: string }) => void,
) => vi.fn()));
const chatSelection = vi.hoisted(() => ({ key: 'current-session' }));
const closePortal = vi.hoisted(() => vi.fn());
const sessionState = vi.hoisted(() => ({
  currentUser: { actorPtid: 'ptid:actor' },
  stationPeerId: 'station-1',
  sessionEpoch: 1,
}));
vi.mock('../store/session', () => ({ useSessionStore: { getState: () => sessionState } }));
vi.mock('../store/portal', () => ({ usePortalStore: { getState: () => ({ close: closePortal }) } }));
const artifacts = vi.hoisted(() => ({
  openArtifactId: null as string | null,
  openConversationId: null as string | null,
  loadArtifacts: vi.fn(),
  loadDetail: vi.fn(),
  reset: vi.fn(),
}));

vi.mock('../store/taskArtifacts', () => ({
  useTaskArtifactStore: { getState: () => artifacts },
}));
vi.mock('../store/chatArtifacts', () => ({
  useChatArtifactStore: { getState: () => ({ load: vi.fn().mockResolvedValue([]), clear: vi.fn() }) },
}));

vi.mock('../store/agent', () => ({
  useAgentStore: {
    getState: () => agentState,
    subscribe,
  },
}));

vi.mock('../store/agentTopics', () => ({
  useAgentTopicStore: {
    subscribe: subscribeTopics,
    getState: () => ({
      loadTopicsForAgent,
      ensureDraftTopic,
      resetProjection: vi.fn(),
      upsertTopics: vi.fn(),
    }),
  },
}));

vi.mock('../store/chat', () => ({
  useChatStore: {
    subscribe: subscribeChat,
    getState: () => ({
      sessions: [currentSession],
      currentSessionKey: chatSelection.key,
      mergeSessions,
      bootstrapSession,
      syncMessages,
      syncTurnQueue,
      selectSession,
      newSession: vi.fn(),
    }),
  },
}));

vi.mock('../store/sessionGroups', () => ({
  useSessionGroupStore: {
    getState: () => ({ loadGroups: vi.fn() }),
  },
}));

vi.mock('../utils/logger', () => ({
  log: {
    info: vi.fn(),
    warn: vi.fn(),
  },
}));

import { agentTopicRuntime } from './agentTopicRuntime';
import { eventBus } from '../kernel/events/bus';
import { EVENT } from '../kernel/events/catalog';

function invalidateTopic(overrides = {}) {
  eventBus.publish(EVENT.AGENT_TOPIC_PROJECTION_INVALIDATED, {
    actorPtid: sessionState.currentUser.actorPtid,
    stationPeerId: sessionState.stationPeerId,
    sessionEpoch: sessionState.sessionEpoch,
    agentId: selectedAgent.id,
    event: 'agent.turn.completed',
    conversationId: currentSession.key,
    ...overrides,
  });
}

describe('agentTopicRuntime', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('window', new EventTarget());
    agentState.agents = [selectedAgent];
    agentState.selectedAgent = selectedAgent.name;
    sessionState.sessionEpoch = 1;
    sessionState.currentUser.actorPtid = 'ptid:actor';
    sessionState.stationPeerId = 'station-1';
    currentSession.version = 4;
    chatSelection.key = currentSession.key;
    loadTopicsForAgent.mockReset().mockResolvedValue([firstTopic]);
    bootstrapSession.mockResolvedValue(undefined);
    syncMessages.mockResolvedValue(undefined);
    syncTurnQueue.mockResolvedValue(undefined);
    selectSession.mockResolvedValue(undefined);
    ensureDraftTopic.mockReturnValue(firstTopic);
    artifacts.openArtifactId = null;
    artifacts.openConversationId = null;
    artifacts.loadArtifacts.mockResolvedValue([]);
    artifacts.loadDetail.mockResolvedValue(undefined);
  });

  afterEach(() => {
    agentTopicRuntime.teardown?.();
    vi.unstubAllGlobals();
  });

  it('preserves and synchronizes the current canonical Agent session during reconcile', async () => {
    await agentTopicRuntime.reconcile?.('test');

    expect(loadTopicsForAgent).toHaveBeenCalledWith(selectedAgent.id, 'test');
    expect(mergeSessions).toHaveBeenCalledWith([firstTopic]);
    expect(bootstrapSession).not.toHaveBeenCalled();
    expect(syncMessages).toHaveBeenCalledOnce();
    expect(syncTurnQueue).toHaveBeenCalledWith(currentSession.key);
    expect(selectSession).not.toHaveBeenCalled();
  });

  it('bootstraps the cached history only on cold entry', async () => {
    await agentTopicRuntime.bootstrap('actor');
    expect(bootstrapSession).toHaveBeenCalledOnce();
    expect(syncMessages).toHaveBeenCalledOnce();
  });

  it('recovers current Topic artifacts and open version feedback through periodic reconciliation', async () => {
    artifacts.openArtifactId = 'artifact-1';
    artifacts.openConversationId = currentSession.key;
    await agentTopicRuntime.reconcile?.('periodic');
    expect(artifacts.loadArtifacts).toHaveBeenCalledWith(currentSession.key);
    expect(artifacts.loadDetail).toHaveBeenCalledWith('artifact-1');
    expect(bootstrapSession).not.toHaveBeenCalled();
  });

  it('coalesces concurrent topic reconciliation into one authoritative history read', async () => {
    let accept!: (topics: typeof firstTopic[]) => void;
    loadTopicsForAgent.mockReturnValueOnce(new Promise((resolve) => { accept = resolve; }));
    const first = agentTopicRuntime.reconcile?.('periodic');
    const second = agentTopicRuntime.reconcile?.('agent-selection');
    accept([firstTopic]);
    await Promise.all([first, second]);
    expect(loadTopicsForAgent).toHaveBeenCalledOnce();
    expect(syncMessages).toHaveBeenCalledOnce();
    expect(bootstrapSession).not.toHaveBeenCalled();
  });

  it('does not create a draft when authoritative topic loading fails', async () => {
    const unavailableError = new Error('station unavailable');
    loadTopicsForAgent.mockRejectedValueOnce(unavailableError);

    await expect(agentTopicRuntime.reconcile?.('retry')).resolves.toBeUndefined();

    expect(mergeSessions).not.toHaveBeenCalled();
    expect(ensureDraftTopic).not.toHaveBeenCalled();
    expect(selectSession).not.toHaveBeenCalled();
  });

  it('does not reload history when selected Agent metadata changes', () => {
    agentTopicRuntime.install?.();
    const listener = subscribe.mock.calls[0][0];
    listener(
      { ...agentState, agents: [{ ...selectedAgent, title: 'Updated by Station' }] },
      agentState,
    );
    expect(loadTopicsForAgent).not.toHaveBeenCalled();
  });

  function publishRevision(overrides = {}) {
    const previous = { ...firstTopic, ...currentSession, titleState: 'manual' as const };
    const next = { ...previous, version: 5, ...overrides };
    subscribeTopics.mock.calls[subscribeTopics.mock.calls.length - 1][0](
      { topicsByAgentId: { [selectedAgent.id]: [next] } },
      { topicsByAgentId: { [selectedAgent.id]: [previous] } },
    );
    return next;
  }

  it('immediately projects an accepted model revision without replaying history', () => {
    agentTopicRuntime.install?.();
    const next = publishRevision();
    expect(mergeSessions).toHaveBeenCalledWith([next]);
    expect(loadTopicsForAgent).not.toHaveBeenCalled();
    expect(syncMessages).not.toHaveBeenCalled();
    expect(bootstrapSession).not.toHaveBeenCalled();
  });

  it.each([
    { version: 4 },
    { version: 3 },
    { agent_name: 'foreign-agent' },
    { key: 'other-topic' },
  ])('ignores nonadvancing or foreign Topic revisions: %j', (overrides) => {
    agentTopicRuntime.install?.();
    publishRevision(overrides);
    expect(mergeSessions).not.toHaveBeenCalled();
  });

  it('retains a more recent chat revision and ignores retired subscriptions', () => {
    agentTopicRuntime.install?.();
    currentSession.version = 6;
    publishRevision({ version: 5 });
    expect(mergeSessions).not.toHaveBeenCalled();
    const retired = subscribeTopics.mock.calls[0][0];
    agentTopicRuntime.teardown?.();
    agentTopicRuntime.install?.();
    retired(
      { topicsByAgentId: { [selectedAgent.id]: [{ ...firstTopic, ...currentSession, version: 7 }] } },
      { topicsByAgentId: { [selectedAgent.id]: [{ ...firstTopic, ...currentSession }] } },
    );
    expect(mergeSessions).not.toHaveBeenCalled();
  });

  it('supports authentication after install while refusing unauthenticated revisions', () => {
    sessionState.currentUser.actorPtid = '';
    agentTopicRuntime.install?.();
    publishRevision();
    expect(mergeSessions).not.toHaveBeenCalled();
    sessionState.currentUser.actorPtid = 'ptid:actor';
    publishRevision();
    expect(mergeSessions).toHaveBeenCalledOnce();
  });

  it('discards a pending topic read after runtime teardown', async () => {
    let accept!: (topics: typeof firstTopic[]) => void;
    loadTopicsForAgent.mockReturnValueOnce(new Promise((resolve) => { accept = resolve; }));
    const pending = agentTopicRuntime.reconcile?.('periodic');
    agentTopicRuntime.teardown?.();
    accept([firstTopic]);
    await pending;
    expect(mergeSessions).not.toHaveBeenCalled();
    expect(syncMessages).not.toHaveBeenCalled();
  });

  it('discards a pending topic read after the selected Agent changes', async () => {
    let accept!: (topics: typeof firstTopic[]) => void;
    loadTopicsForAgent.mockReturnValueOnce(new Promise((resolve) => { accept = resolve; }));
    const pending = agentTopicRuntime.reconcile?.('periodic');
    agentState.selectedAgent = 'another Agent';
    accept([firstTopic]);
    await pending;
    expect(mergeSessions).not.toHaveBeenCalled();
    expect(syncMessages).not.toHaveBeenCalled();
  });

  it('discovers a background reply immediately without a user operation or timer tick', async () => {
    agentTopicRuntime.install?.();
    invalidateTopic();
    await vi.waitFor(() => expect(syncMessages).toHaveBeenCalledOnce());
    expect(loadTopicsForAgent).toHaveBeenCalledWith(selectedAgent.id, 'turn-event');
    expect(bootstrapSession).not.toHaveBeenCalled();
    expect(selectSession).not.toHaveBeenCalled();
  });

  it('performs a trailing read when completion arrives during a previous history read', async () => {
    agentTopicRuntime.install?.();
    let accept!: (topics: typeof firstTopic[]) => void;
    loadTopicsForAgent.mockReturnValueOnce(new Promise((resolve) => { accept = resolve; }));
    invalidateTopic({ event: 'agent.turn.started' });
    invalidateTopic();
    invalidateTopic();
    accept([firstTopic]);
    await vi.waitFor(() => expect(syncMessages).toHaveBeenCalledTimes(2));
    expect(loadTopicsForAgent).toHaveBeenCalledTimes(2);
  });

  it.each([
    { actorPtid: 'ptid:other' },
    { stationPeerId: 'other-station' },
    { sessionEpoch: 0 },
    { agentId: 'other-agent' },
  ])('ignores invalidation outside the current projection: %j', (other) => {
    agentTopicRuntime.install?.();
    invalidateTopic(other);
    expect(loadTopicsForAgent).not.toHaveBeenCalled();
  });

  it('refreshes another Topic of the selected Agent without changing the current reading', async () => {
    agentTopicRuntime.install?.();
    invalidateTopic({ conversationId: 'other-topic' });
    await vi.waitFor(() => expect(loadTopicsForAgent).toHaveBeenCalledWith(selectedAgent.id, 'turn-event'));
    expect(selectSession).not.toHaveBeenCalled();
  });

  it('refreshes another Agent without selecting its Topic or reading its messages', async () => {
    agentState.agents = [selectedAgent, { id: 'agent-7', name: 'Seventh Agent' }];
    agentTopicRuntime.install?.();
    invalidateTopic({ agentId: 'agent-7', conversationId: 'other-topic' });
    await vi.waitFor(() => expect(loadTopicsForAgent).toHaveBeenCalledWith('agent-7', 'turn-event'));
    expect(selectSession).not.toHaveBeenCalled();
    expect(syncMessages).not.toHaveBeenCalled();
  });

  it('ignores retired callbacks after teardown and retains periodic missed-event recovery', async () => {
    vi.useFakeTimers();
    try {
      agentTopicRuntime.install?.();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(syncMessages).toHaveBeenCalledOnce();
      agentTopicRuntime.teardown?.();
      invalidateTopic();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(syncMessages).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it('discards a pending notification read after replacing the authenticated session', async () => {
    agentTopicRuntime.install?.();
    let accept!: (topics: typeof firstTopic[]) => void;
    loadTopicsForAgent.mockReturnValueOnce(new Promise((resolve) => { accept = resolve; }));
    invalidateTopic();
    sessionState.sessionEpoch += 1;
    accept([firstTopic]);
    await Promise.resolve();
    await Promise.resolve();
    expect(mergeSessions).not.toHaveBeenCalled();
    expect(syncMessages).not.toHaveBeenCalled();
  });

  it('does not resume the original Agent read after selecting away and back', async () => {
    agentTopicRuntime.install?.();
    let accept!: (topics: typeof firstTopic[]) => void;
    loadTopicsForAgent.mockReturnValueOnce(new Promise((resolve) => { accept = resolve; }));
    const pending = agentTopicRuntime.reconcile?.('periodic');
    const listener = subscribe.mock.calls[0][0];
    const original = { ...agentState };
    agentState.selectedAgent = 'other';
    listener(agentState, original);
    const away = { ...agentState };
    agentState.selectedAgent = selectedAgent.name;
    listener(agentState, away);
    await vi.waitFor(() => expect(syncMessages).toHaveBeenCalledOnce());
    accept([firstTopic]);
    await pending;
    expect(syncMessages).toHaveBeenCalledOnce();
  });

  it('discards the original Topic read after switching away and back to the same key', async () => {
    agentTopicRuntime.install?.();
    let accept!: (topics: typeof firstTopic[]) => void;
    loadTopicsForAgent.mockReturnValueOnce(new Promise((resolve) => { accept = resolve; }));
    const pending = agentTopicRuntime.reconcile?.('periodic');
    const listener = subscribeChat.mock.calls[0][0];
    chatSelection.key = 'other-topic';
    listener({ currentSessionKey: chatSelection.key }, { currentSessionKey: currentSession.key });
    chatSelection.key = currentSession.key;
    listener({ currentSessionKey: chatSelection.key }, { currentSessionKey: 'other-topic' });
    accept([firstTopic]);
    await pending;
    expect(mergeSessions).not.toHaveBeenCalled();
    expect(syncMessages).not.toHaveBeenCalled();
  });
});
