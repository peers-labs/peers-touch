import type { MobileAgentIdentity, MobileAgentModel, MobileAgentTopic } from './mobile-agent.types';

/** Mirrors original Agent visibility; it never grants access to another actor's work. */
export const mobileAgentVisible = (agent: MobileAgentIdentity, actorId: string) =>
  !!actorId && (agent.ownerId === actorId || agent.visibility === 'workspace');

export const mobileAgentTopicVisible = (topic: MobileAgentTopic, model: MobileAgentModel) =>
  (!topic.actorId || topic.actorId === model.actor.id)
  && model.agents.some(agent => agent.id === topic.agentId && mobileAgentVisible(agent, model.actor.id));
