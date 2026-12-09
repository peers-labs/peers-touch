import type { ResourceRef } from '../gen/proto/domain/search/search_pb';
import type { Navigation } from '../types/navigation';
import { api } from './desktop_api';
import { chatService } from './chat-service';
import { getDesktopAgentChatCache } from '../storage/desktopAgentChatCache';
import { useAgentStore } from '../store/agent';
import { useChatStore } from '../store/chat';
import { useSessionStore } from '../store/session';
import { searchService } from './search';

/** Search already resolved this issued reference through the original owner.
 * Materialize only that exact identity; ordinary reads recheck current access. */
export async function openAgentSearchResource(
  resource: ResourceRef, navigation: Pick<Navigation, 'navigateToAgentSurface'>, current: () => boolean,
): Promise<void> {
  const unavailable = () => { throw new Error('search.error.resourceUnavailable'); };
  const session = useSessionStore.getState();
  const epoch = session.sessionEpoch;
  const actor = session.currentUser?.actorPtid;
  const station = session.stationPeerId;
  const valid = () => current() && useSessionStore.getState().sessionEpoch === epoch
    && useSessionStore.getState().currentUser?.actorPtid === actor
    && useSessionStore.getState().stationPeerId === station;
  const agentId = resource.authorityNamespace.startsWith('agent:')
    ? resource.authorityNamespace.slice(6) : '';
  if (!actor || !station || !agentId || !valid()
    || !['agent', 'conversation', 'message'].includes(resource.kind)) unavailable();
  await useAgentStore.getState().loadAgents();
  if (!valid()) unavailable();
  const agent = useAgentStore.getState().agents.find(item => item.id === agentId);
  if (!agent) return unavailable();
  if (resource.kind === 'agent') {
    if (resource.id !== agentId) unavailable();
    navigation.navigateToAgentSurface(agent.name, 'chat');
    return;
  }
  if (!resource.conversationId || (resource.kind === 'conversation' && resource.id !== resource.conversationId)) unavailable();
  const conversation = await api.getAgentConversation(resource.conversationId);
  if (!valid() || conversation.agent_id !== agentId || conversation.ptid !== actor
    || conversation.status === 'deleted') unavailable();
  const projected = chatService.projectConversation(conversation);
  let locator: { messageId: string; turnId?: string } | undefined;
  if (resource.kind === 'message') {
    const revision = /^([a-f0-9]{64}):([1-9]\d*)$/.exec(resource.contentRevision);
    const seq = Number(revision?.[2]);
    if (!revision || !Number.isSafeInteger(seq) || seq >= Number.MAX_SAFE_INTEGER
      || resource.messageId !== resource.id || resource.anchor?.kind !== 'message'
      || resource.anchor.id !== resource.id) unavailable();
    const cache = getDesktopAgentChatCache();
    if (!cache.locateMessageWindow) return unavailable();
    const window = await cache.locateMessageWindow(resource.conversationId, resource.id, seq, async () => {
      if (!valid()) unavailable();
      // The page read may overlap an edit or branch selection. Recheck the
      // issued hash at the original owner before replacing the accepted cache.
      const qualified = await searchService.resolve(resource, 'station.agent', crypto.randomUUID());
      if (!valid() || qualified.resolverBinding !== 'agent.station.open'
        || qualified.resource?.contentRevision !== resource.contentRevision) unavailable();
    });
    if (!valid()) unavailable();
    const original = window.messages.find(message => message.messageId === resource.id && message.seq === seq);
    if (!original) return unavailable();
    locator = { messageId: original.messageId, turnId: original.turnId };
  }
  if (!valid()) unavailable();
  useAgentStore.getState().setSelectedAgent(agent.name);
  await useChatStore.getState().selectSession(projected.key, projected, !!locator);
  if (!valid() || useChatStore.getState().currentSessionKey !== projected.key) unavailable();
  if (locator) useChatStore.setState({
    messageNavigation: {
      ...locator, conversationId: projected.key, sessionEpoch: epoch,
      requestId: crypto.randomUUID(),
    },
  });
  navigation.navigateToAgentSurface(agent.name, 'chat');
}
