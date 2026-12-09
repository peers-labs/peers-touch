import type { RuntimeDescriptor } from '../kernel/runtime';
import { eventBus } from '../kernel/events/bus';
import { EVENT } from '../kernel/events/catalog';
import { useAgentStore } from '../store/agent';
import { useAgentTopicStore } from '../store/agentTopics';
import { useChatStore } from '../store/chat';
import { useChatArtifactStore } from '../store/chatArtifacts';
import { useTaskArtifactStore } from '../store/taskArtifacts';
import { useWorkspaceFsStore } from '../store/workspaceFs';
import { useSessionGroupStore } from '../store/sessionGroups';
import { usePortalStore } from '../store/portal';
import { useSessionStore } from '../store/session';
import { log } from '../utils/logger';

const TOPIC_RECONCILE_INTERVAL_MS = 60_000;

let installed = false;
let installationGeneration = 0;
let projectionGeneration = 0;
let topicSelectionGeneration = 0;
let reconcileTimer: ReturnType<typeof setInterval> | null = null;
let unsubscribeAgentSelection: (() => void) | null = null;
let unsubscribeTopicSelection: (() => void) | null = null;
let unsubscribeTopicRevision: (() => void) | null = null;
let unsubscribeInvalidation: (() => void) | null = null;
const topicReconciles = new Map<string, Promise<void>>();
const invalidatedReconciles = new Set<string>();

async function reconcileArtifacts(conversationId: string, generation: number): Promise<void> {
  await useChatArtifactStore.getState().load(conversationId).catch(() => []);
  if (generation !== projectionGeneration) return;
  const versions = useTaskArtifactStore.getState();
  await versions.loadArtifacts(conversationId).catch(() => []);
  if (generation !== projectionGeneration) return;
  const openArtifactId = versions.openArtifactId;
  if (openArtifactId && versions.openConversationId === conversationId) {
    await versions.loadDetail(openArtifactId).catch(() => undefined);
  }
}

function reconcileTopics(reason: string, invalidatedAgentId?: string): Promise<void> {
  const agentState = useAgentStore.getState();
  const agent = agentState.agents.find((item) => invalidatedAgentId
    ? item.id === invalidatedAgentId : item.name === agentState.selectedAgent);
  if (!agent) return Promise.resolve();
  const generation = projectionGeneration;
  const key = `${generation}:${agent.id}`;
  const existing = topicReconciles.get(key);
  if (existing) {
    if (reason === 'turn-event') invalidatedReconciles.add(key);
    return existing;
  }
  const pending = (async () => {
    do {
      invalidatedReconciles.delete(key);
      if (useAgentStore.getState().selectedAgent === agent.name) {
        await reconcileSelectedAgentTopics(agent, reason, generation);
      } else {
        const source = useSessionStore.getState();
        const { sessionEpoch, stationPeerId } = source;
        const actorPtid = source.currentUser?.actorPtid;
        const topics = await useAgentTopicStore.getState().loadTopicsForAgent(agent.id, reason).catch(() => null);
        const latest = useSessionStore.getState();
        if (topics && installed && generation === projectionGeneration
          && latest.sessionEpoch === sessionEpoch && latest.stationPeerId === stationPeerId
          && latest.currentUser?.actorPtid === actorPtid) useChatStore.getState().mergeSessions(topics);
      }
      reason = 'turn-event';
    } while (generation === projectionGeneration && invalidatedReconciles.has(key));
  })();
  topicReconciles.set(key, pending);
  const release = () => {
    if (topicReconciles.get(key) === pending) topicReconciles.delete(key);
    invalidatedReconciles.delete(key);
  };
  void pending.then(release, release);
  return pending;
}

async function reconcileSelectedAgentTopics(
  agent: { id: string; name: string },
  reason: string,
  generation: number,
): Promise<void> {
  const source = useSessionStore.getState();
  const { sessionEpoch, stationPeerId } = source;
  const actorPtid = source.currentUser?.actorPtid;
  const sessionKey = useChatStore.getState().currentSessionKey;
  const topicGeneration = topicSelectionGeneration;
  const isCurrent = (expectedKey = sessionKey, expectedTopicGeneration = topicGeneration) => {
    const current = useSessionStore.getState();
    const selection = useAgentStore.getState();
    return generation === projectionGeneration
      && current.sessionEpoch === sessionEpoch
      && current.currentUser?.actorPtid === actorPtid
      && current.stationPeerId === stationPeerId
      && selection.selectedAgent === agent.name
      && selection.agents.some((item) => item.id === agent.id)
      && topicSelectionGeneration === expectedTopicGeneration
      && useChatStore.getState().currentSessionKey === expectedKey;
  };
  log.info('agentTopicRuntime', 'reconciling agent topic projection', { reason });
  const topics = await useAgentTopicStore
    .getState()
    .loadTopicsForAgent(agent.id, reason)
    .catch(() => null);
  // The store preserves the last accepted projection and exposes retry state.
  if (topics === null) return;

  if (!isCurrent()) return;

  const chatState = useChatStore.getState();
  chatState.mergeSessions(topics);

  const currentSession = useChatStore
    .getState()
    .sessions.find((session) => session.key === useChatStore.getState().currentSessionKey);
  if (
    currentSession
    && (currentSession.agent_name === agent.id || currentSession.agent_name === agent.name)
  ) {
    // Cache bootstrap belongs to cold entry. Steady reconciliation reads
    // Station once instead of publishing cache, background sync and refresh.
    if (reason === 'bootstrap') await useChatStore.getState().bootstrapSession();
    if (!isCurrent()) return;
    await useChatStore.getState().syncMessages();
    if (!isCurrent()) return;
    await useChatStore.getState().syncTurnQueue(currentSession.key);
    if (!isCurrent()) return;
    await reconcileArtifacts(currentSession.key, generation);
    return;
  }
  if (topics[0]) {
    await useChatStore.getState().selectSession(topics[0].key, topics[0]);
    const selectedGeneration = topicGeneration + (sessionKey === topics[0].key ? 0 : 1);
    if (!isCurrent(topics[0].key, selectedGeneration)) return;
    await useChatStore.getState().syncMessages();
    if (!isCurrent(topics[0].key, selectedGeneration)) return;
    await useChatStore.getState().syncTurnQueue(topics[0].key);
    if (!isCurrent(topics[0].key, selectedGeneration)) return;
    await reconcileArtifacts(topics[0].key, generation);
    return;
  }

  const draft = useAgentTopicStore
    .getState()
    .ensureDraftTopic(agent.id, agent.name, '');
  useChatStore.getState().mergeSessions([draft]);
  await useChatStore.getState().selectSession(draft.key, draft);
}

function installTimer(): void {
  if (reconcileTimer != null) return;
  reconcileTimer = setInterval(() => {
    void reconcileTopics('periodic');
  }, TOPIC_RECONCILE_INTERVAL_MS);
}

function clearTimer(): void {
  if (reconcileTimer == null) return;
  clearInterval(reconcileTimer);
  reconcileTimer = null;
}

export const agentTopicRuntime: RuntimeDescriptor = {
  id: 'agent-topic',
  scope: 'session',
  install() {
    if (installed) return;
    installed = true;
    installationGeneration += 1;
    projectionGeneration += 1;
    useSessionGroupStore.getState().loadGroups();
    unsubscribeAgentSelection = useAgentStore.subscribe((state, previous) => {
      const selectedId = state.agents.find((agent) => agent.name === state.selectedAgent)?.id;
      const previousId = previous.agents.find((agent) => agent.name === previous.selectedAgent)?.id;
      if (selectedId === previousId) return;
      projectionGeneration += 1;
      void reconcileTopics('agent-selection');
    });
    unsubscribeTopicSelection = useChatStore.subscribe((state, previous) => {
      if (state.currentSessionKey !== previous.currentSessionKey) {
        topicSelectionGeneration += 1;
        usePortalStore.getState().close();
      }
    });
    const installedGeneration = installationGeneration;
    unsubscribeTopicRevision = useAgentTopicStore.subscribe((state, previous) => {
      if (!installed || installedGeneration !== installationGeneration
        || state.topicsByAgentId === previous.topicsByAgentId) return;
      const source = useSessionStore.getState();
      if (!source.currentUser?.actorPtid || !source.stationPeerId) return;
      const selection = useAgentStore.getState();
      const agent = selection.agents.find((item) => item.name === selection.selectedAgent);
      if (!agent) return;
      const chat = useChatStore.getState();
      const topic = state.topicsByAgentId[agent.id]?.find((item) => item.key === chat.currentSessionKey);
      const previousTopic = previous.topicsByAgentId[agent.id]?.find((item) => item.key === chat.currentSessionKey);
      const session = chat.sessions.find((item) => item.key === chat.currentSessionKey);
      if (!topic || !previousTopic || !session
        || (topic.agent_name !== agent.id && topic.agent_name !== agent.name)
        || (session.agent_name !== agent.id && session.agent_name !== agent.name)
        || (topic.version ?? 0) <= Math.max(previousTopic.version ?? 0, session.version ?? 0)) return;
      chat.mergeSessions([topic]);
    });
    unsubscribeInvalidation = eventBus.subscribe(EVENT.AGENT_TOPIC_PROJECTION_INVALIDATED, (event) => {
      const source = useSessionStore.getState();
      if (!installed || event.actorPtid !== source.currentUser?.actorPtid
        || event.stationPeerId !== source.stationPeerId || event.sessionEpoch !== source.sessionEpoch) return;
      void reconcileTopics('turn-event', event.agentId || undefined).catch((error) => {
        log.warn('agentTopicRuntime', 'Turn event reconciliation failed', { error: String(error) });
      });
    });
    installTimer();
  },
  teardown() {
    installed = false;
    projectionGeneration += 1;
    topicReconciles.clear();
    invalidatedReconciles.clear();
    clearTimer();
    unsubscribeAgentSelection?.();
    unsubscribeAgentSelection = null;
    unsubscribeTopicSelection?.();
    unsubscribeTopicSelection = null;
    unsubscribeTopicRevision?.();
    unsubscribeTopicRevision = null;
    unsubscribeInvalidation?.();
    unsubscribeInvalidation = null;
    useAgentTopicStore.getState().resetProjection();
    useChatArtifactStore.getState().clear();
    useTaskArtifactStore.getState().reset();
    useWorkspaceFsStore.getState().reset();
    usePortalStore.getState().close();
  },
  async bootstrap(actorId) {
    if (!actorId) return;
    await reconcileTopics('bootstrap');
  },
  async reconcile(reason: string) {
    await reconcileTopics(reason);
  },
};
