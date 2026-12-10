import { api, type Agent } from './desktop_api';
import { useAgentStore } from '../store/agent';
import { useAgentTopicStore, type AgentTopic } from '../store/agentTopics';
import { useChatStore } from '../store/chat';
import { useSessionStore } from '../store/session';
import { eventBus, EVENT } from '../kernel/events';

/** Open an exact existing source conversation; a hint cannot create or substitute one. */
export async function openExistingAgentConversation(agentId: string, conversationId: string): Promise<void> {
  const source = useSessionStore.getState();
  const current = () => useSessionStore.getState().sessionEpoch === source.sessionEpoch
    && useSessionStore.getState().stationPeerId === source.stationPeerId
    && useSessionStore.getState().currentUser?.actorPtid === source.currentUser?.actorPtid;
  const agent = useAgentStore.getState().agents.find(row => row.id === agentId);
  if (!agent) throw new Error('agent.errors.agentUnavailable');
  const topics = await useAgentTopicStore.getState().loadTopicsForAgent(agent.id, 'open-existing-conversation');
  if (!current()) return;
  const topic = topics.find(row => row.key === conversationId);
  if (!topic) throw new Error('agent.errors.conversationNotFound');
  useAgentStore.getState().setAgentSurface(agent.name, 'chat');
  useAgentStore.getState().setSelectedAgent(agent.name);
  await useChatStore.getState().selectSession(topic.key, topic);
  if (current()) eventBus.publish(EVENT.NAVIGATION_REQUESTED, { resource: 'sessions' });
}

export interface OpenAgentChatSessionOptions {
  forceNew?: boolean;
  forceReload?: boolean;
  draftTitle?: string;
  reason?: string;
}

export async function createStationAgentTopic(
  agent: Agent,
  title: string,
): Promise<AgentTopic> {
  const conversation = await api.createAgentConversation({
    agent_id: agent.id,
    title,
  });
  const topic: AgentTopic = {
    id: conversation.conversation_id,
    key: conversation.conversation_id,
    agent_name: agent.name,
    title: conversation.title,
    message_count: 0,
    version: conversation.version,
    model_override: conversation.model_name,
    provider_override: conversation.provider_id,
    created_at: conversation.created_at,
    updated_at: conversation.updated_at,
    titleState: conversation.title ? 'manual' : 'untitled',
  };
  useAgentTopicStore.getState().upsertTopics(agent.id, [topic]);
  useChatStore.getState().mergeSessions([topic]);
  await useChatStore.getState().selectSession(topic.key, topic);
  return topic;
}

function createDraftForAgent(agent: Agent, draftTitle?: string): AgentTopic {
  const title = draftTitle || agent.title || agent.name;
  return useAgentTopicStore.getState().createDraftTopic(agent.id, agent.name, title);
}

function isStillSelected(agent: Agent): boolean {
  return useAgentStore.getState().selectedAgent === agent.name;
}

export async function openAgentChatSession(
  agent: Agent,
  options: OpenAgentChatSessionOptions = {},
): Promise<AgentTopic | null> {
  const agentStore = useAgentStore.getState();
  const topicStore = useAgentTopicStore.getState();
  const chatStore = useChatStore.getState();

  agentStore.setAgentSurface(agent.name, 'chat');
  agentStore.setSelectedAgent(agent.name);

  if (options.forceNew) {
    const topic = createDraftForAgent(agent, options.draftTitle);
    await chatStore.selectSession(topic.key, topic);
    return topic;
  }

  let topics = topicStore.getTopicsForAgent(agent.id);
  if (options.forceReload || topics.length === 0) {
    try {
      topics = await topicStore.loadTopicsForAgent(
        agent.id,
        options.reason || 'open-agent-chat',
      );
    } catch (error) {
      if (isStillSelected(agent)) {
        const acceptedTopics = topicStore.getTopicsForAgent(agent.id);
        const fallback = acceptedTopics[0] ?? topicStore.ensureDraftTopic(
          agent.id,
          agent.name,
          options.draftTitle || agent.title || agent.name,
        );
        chatStore.mergeSessions([fallback]);
        await chatStore.selectSession(fallback.key, fallback);
      }
      throw error;
    }
  }

  if (!isStillSelected(agent)) return null;

  chatStore.mergeSessions(topics);
  const currentTopic = topics.find(
    (topic) => topic.key === useChatStore.getState().currentSessionKey,
  );
  const topic = currentTopic ?? topics[0];
  if (topic) {
    await chatStore.selectSession(topic.key, topic);
    return topic;
  }

  const draft = useAgentTopicStore
    .getState()
    .ensureDraftTopic(
      agent.id,
      agent.name,
      options.draftTitle || agent.title || agent.name,
    );
  useChatStore.getState().mergeSessions([draft]);
  await useChatStore.getState().selectSession(draft.key, draft);
  return draft;
}
