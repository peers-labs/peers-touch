import type { MobileAgentModel, MobileAgentTopic } from './mobile-agent.types';
import { mobileAgentVisible, mobileAgentTopicVisible } from './mobile-agent-access';

export interface MobileAgentSearchHit {
  id: string;
  topic: Pick<MobileAgentTopic, 'id' | 'title' | 'agentId' | 'archived'>;
  turnId?: string;
  snippet: string;
  source: '话题' | '请求' | '回答';
  remote?: boolean;
}

function snippet(content: string, query: string) {
  const index = content.toLocaleLowerCase().indexOf(query);
  const start = Math.max(0, index - 48);
  const end = Math.min(content.length, index + query.length + 48);
  return `${start ? '…' : ''}${content.slice(start, end)}${end < content.length ? '…' : ''}`;
}

/** Searches the supplied actor-scoped projection; it does not fetch or grant access. */
export function searchMobileAgent(model: MobileAgentModel) {
  const query = model.search.trim().toLocaleLowerCase();
  if (model.searchResults) {
    const items = model.searchResults.query.toLocaleLowerCase() === query ? model.searchResults.items : [];
    return {
      agents: items.filter(item => item.kind === 'agent').map(item => ({
        id: item.agentId, name: item.agentName, description: item.snippet,
        initial: item.agentName.slice(0, 1),
      })),
      hits: items.filter(item => item.kind !== 'agent').map(item => ({
        id: item.id, topic: { id: item.topicId, title: item.topicTitle, agentId: item.agentId, archived: item.archived },
        turnId: item.turnId, snippet: item.snippet, source: item.source, remote: true,
      })),
    };
  }
  const ownAgents = model.agents.filter(agent => mobileAgentVisible(agent, model.actor.id));
  const agents = query ? ownAgents.filter(agent => `${agent.name} ${agent.description}`.toLocaleLowerCase().includes(query)) : [];
  const hits: MobileAgentSearchHit[] = [];
  if (query) {
    const topics = model.topics.filter(topic => mobileAgentTopicVisible(topic, model))
      .sort((a, b) => b.updatedAt - a.updatedAt);
    for (const topic of topics) {
      const messages = topic.turns.flatMap(turn => ([
        { content: turn.request, source: '请求' as const, turnId: turn.id },
        { content: turn.output, source: '回答' as const, turnId: turn.id },
      ])).filter(message => message.content.toLocaleLowerCase().includes(query));
      if (messages.length) {
        for (const [index, message] of messages.entries()) hits.push({
          id: `${topic.id}:${message.turnId}:${index}`, topic, turnId: message.turnId,
          snippet: snippet(message.content, query), source: message.source,
        });
      } else if (topic.title.toLocaleLowerCase().includes(query)) {
        hits.push({ id: topic.id, topic, snippet: snippet(topic.title, query), source: '话题' });
      }
    }
  }
  return { agents, hits };
}
