import { describe, expect, it } from 'vitest';
import { mobileAgentVisible, mobileAgentTopicVisible } from './mobile-agent-access';
import { searchMobileAgent } from './mobile-agent-search';
import { mobileAgentTaskGroups } from './mobile-agent-task-order';
import type { MobileAgentIdentity, MobileAgentModel, MobileAgentTopic } from './mobile-agent.types';

describe('Original workspace Agent access projection', () => {
  const shared: MobileAgentIdentity = {
    id: 'shared', name: '团队助手', description: 'shared', ownerId: 'bob', visibility: 'workspace',
    initial: '团', enabled: true, systemOwned: false, soul: '', instructions: '', version: 1, bindings: [],
  };
  const topic = (id: string, actorId: string): MobileAgentTopic => ({
    id, agentId: 'shared', actorId, title: 'shared task', time: '', updatedAt: 1,
    archived: false, modelId: '', draft: '', attachments: [], turns: [], queued: [],
  });
  const own = topic('alice-task', 'alice');
  const foreign = topic('bob-task', 'bob');
  const model = {
    actor: { id: 'alice' }, agents: [shared, { ...shared, id: 'private', visibility: 'private' }],
    topics: [own, foreign], search: 'shared', taskOrder: { pinned: [], unpinned: [] },
  } as unknown as MobileAgentModel;

  it('shows a shared Agent without granting access to its owner’s private tasks', () => {
    expect(mobileAgentVisible(shared, 'alice')).toBe(true);
    expect(mobileAgentVisible({ ...shared, visibility: 'private' }, 'alice')).toBe(false);
    expect(mobileAgentVisible(shared, '')).toBe(false);
    expect(mobileAgentTopicVisible(own, model)).toBe(true);
    expect(mobileAgentTopicVisible(foreign, model)).toBe(false);
    expect(mobileAgentTaskGroups(model).unpinned.map(item => item.id)).toEqual(['alice-task']);
    expect(searchMobileAgent(model).agents.map(item => item.id)).toEqual(['shared']);
    expect(searchMobileAgent(model).hits.map(item => item.topic.id)).toEqual(['alice-task']);
  });
});
