import type { MobileAgentModel } from './mobile-agent.types';
import { mobileAgentTopicVisible } from './mobile-agent-access';

/** Project reader placement onto current, accessible topics without reviving removed objects. */
export function mobileAgentTaskGroups(model: MobileAgentModel) {
  const topics = model.topics.filter(topic => mobileAgentTopicVisible(topic, model) && !topic.archived);
  const entries = new Map(topics.map(topic => [topic.id, topic]));
  const pinnedIds = new Set(model.taskOrder.pinned);
  const ordered = (ids: string[]) => [...new Set(ids)].flatMap(id => {
    const topic = entries.get(id);
    return topic ? [topic] : [];
  });
  const unpinned = ordered(model.taskOrder.unpinned.filter(id => !pinnedIds.has(id)));
  const known = new Set([...pinnedIds, ...unpinned.map(topic => topic.id)]);
  return {
    pinned: ordered(model.taskOrder.pinned),
    unpinned: [...unpinned, ...topics.filter(topic => !known.has(topic.id)).sort((a, b) => b.updatedAt - a.updatedAt)],
  };
}
