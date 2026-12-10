import type { MobileAuthSession } from '../features/auth/authSession';
import { AgentVisibility, type Agent, type Conversation } from '../gen/proto/domain/agent/agent_pb';
import type { AgentGateway } from '../services/gateways/agentGateway';

/** Original directory reads; the session Runtime remains their only owner. */
export async function readAgentDirectory(active: {
  session: MobileAuthSession; gateway: AgentGateway; signal: AbortSignal;
}) {
  const [ensured, models, defaults] = await Promise.all([
    active.gateway.ensurePersonalAssistant(active.signal),
    active.gateway.listModels(active.signal), active.gateway.getRuntimeDefault(active.signal),
  ]);
  const agents: Agent[] = [];
  for (let page = 1; page <= 100; page += 1) {
    const result = await active.gateway.listAgents({ page, pageSize: 50 }, active.signal);
    agents.push(...result.agents);
    if (agents.length >= result.total || result.agents.length < 50) break;
    if (page === 100) throw new Error('mobile.agent.directoryPageLimit');
  }
  const personal = ensured.agent;
  if (!personal || personal.builtinKey !== 'peer' || personal.ownerActorPtid !== active.session.actorRef.ptid) {
    throw new Error('mobile.agent.invalidPersonalAssistant');
  }
  if (!agents.some(item => item.agentId === personal.agentId)) agents.unshift(personal);
  const visibleAgents = agents.filter(agent => agent.ownerActorPtid === active.session.actorRef.ptid
    || agent.visibility === AgentVisibility.WORKSPACE);
  const conversations: Conversation[] = [];
  const seen = new Set<string>();
  for (const agent of visibleAgents) {
    let acquired = 0;
    for (let page = 1; page <= 100; page += 1) {
      active.signal.throwIfAborted();
      const result = await active.gateway.listConversations({ agentId: agent.agentId, page, pageSize: 50 }, active.signal);
      acquired += result.conversations.length;
      for (const item of result.conversations) {
        if (!item.conversationId || seen.has(item.conversationId)) throw new Error('mobile.agent.directoryChanged');
        seen.add(item.conversationId);
        if (item.agentId === agent.agentId && (item.actorPtid || item.ptid) === active.session.actorRef.ptid
          && item.status !== 'deleted') conversations.push(item);
      }
      if (!result.hasMore && (result.total ? acquired >= result.total : result.conversations.length < 50)) break;
      if (!result.conversations.length) throw new Error('mobile.agent.directoryChanged');
      if (page === 100) throw new Error('mobile.agent.directoryPageLimit');
    }
  }
  return { personal, agents: visibleAgents, conversations, models: models.models, runtimeDefault: defaults.runtimeDefault };
}
