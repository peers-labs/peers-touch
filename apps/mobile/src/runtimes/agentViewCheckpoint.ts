import { clone } from '@bufbuild/protobuf';

import { AgentVisibility, type Agent, type Conversation } from '../gen/proto/domain/agent/agent_pb';
import {
  AgentViewCheckpointSchema, type AgentViewCheckpoint, type AgentViewLocation,
} from '../gen/proto/domain/mobile/reliability_pb';

const pages = new Set(['home', 'conversation', 'profile', 'topics', 'files', 'reminders', 'outcomes']);

/** A local location cannot grant access to a former or foreign resource. */
export function validateAgentViewCheckpoint(
  value: AgentViewCheckpoint,
  agents: readonly Agent[],
  conversations: readonly Conversation[],
  actorPtid: string,
): AgentViewCheckpoint {
  const result = clone(AgentViewCheckpointSchema, value);
  const visibleAgents = new Set(agents.filter(agent =>
    agent.ownerActorPtid === actorPtid || agent.visibility === AgentVisibility.WORKSPACE).map(agent => agent.agentId));
  const visibleConversations = new Map(conversations.filter(conversation =>
    (conversation.actorPtid || conversation.ptid) === actorPtid && visibleAgents.has(conversation.agentId)
    && conversation.status !== 'deleted').map(conversation => [conversation.conversationId, conversation]));
  const valid = (entry: AgentViewLocation) => pages.has(entry.page)
    && (!entry.agentId || visibleAgents.has(entry.agentId))
    && (!entry.profileAgentId || visibleAgents.has(entry.profileAgentId))
    && (!entry.conversationId || visibleConversations.get(entry.conversationId)?.agentId === entry.agentId)
    && (entry.page !== 'profile' || !!entry.profileAgentId)
    && (!['conversation', 'files'].includes(entry.page) || !!entry.conversationId);
  if (!result.current || !valid(result.current)) {
    result.current = undefined;
    result.backStack = [];
    result.activePrimary = false;
  } else {
    result.backStack = result.backStack.filter(valid).slice(-4);
  }
  if (!['tasks', 'agents'].includes(result.homePane)) result.homePane = 'agents';
  if (!result.managementOrigin || !valid(result.managementOrigin)) {
    result.managementOrigin = undefined;
    result.managementBackStack = [];
  } else {
    result.managementBackStack = result.managementBackStack.filter(valid).slice(-4);
  }
  return result;
}
