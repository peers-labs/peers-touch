import { describe, expect, it } from 'vitest';
import { createMobileAgentModel } from './agent-model';
import { mobileAgentReducer as reduce } from './agent-state';
import { searchMobileAgent } from '../../../../../ui/composite/src/mobile-agent/mobile-agent-search';

describe('Mobile Agent primary views', () => {
  it('creates a fresh selected-Agent conversation and preserves every existing draft/material', () => {
    const model = createMobileAgentModel('agent-directory');
    model.topics[2].draft = '不要覆盖原来的请求';
    model.topics[2].attachments = [{ id: 'draft-file', name: '原材料.md', status: 'ready', size: 12 }];
    const picker = reduce(model, { type: 'overlay', value: { kind: 'new-task' } });
    expect(picker.topics).toBe(model.topics);
    const cancelled = reduce(picker, { type: 'back' });
    expect(cancelled.topics).toBe(model.topics);
    const created = reduce(picker, { type: 'start-task', agentId: 'agent-reviewer' });
    const topic = created.topics.find(item => item.id === created.topicId)!;
    expect(topic.agentId).toBe('agent-reviewer');
    expect(topic.turns).toEqual([]);
    expect(topic.draft).toBe('');
    expect(topic.attachments).toEqual([]);
    expect(created.topics.slice(0, -1)).toEqual(model.topics);
    expect(created.tasks).toBe(model.tasks);
    expect(created.topics).toHaveLength(model.topics.length + 1);
    expect(reduce(created, { type: 'start-task', agentId: 'agent-reviewer' })).toBe(created);
  });
  it('rejects stopped, foreign, missing, offline and unconfirmed Agents at the state owner', () => {
    const model = createMobileAgentModel('agent-directory');
    model.agents.push({ ...model.agents[0], id: 'foreign', ownerId: 'other' });
    model.agents[1].enabled = false;
    const picker = reduce(model, { type: 'overlay', value: { kind: 'new-task' } });
    for (const agentId of ['foreign', model.agents[1].id, 'missing']) {
      expect(reduce(picker, { type: 'start-task', agentId })).toBe(picker);
    }
    for (const state of [{ ...picker, offline: true }, { ...picker, confirming: true }]) {
      expect(reduce(state, { type: 'start-task', agentId: model.agents[0].id })).toBe(state);
    }
  });
  it('creates an Agent directly even with no conversation and requires explicit submission', () => {
    let model = createMobileAgentModel('agent-directory');
    model.topics = [];
    const initialAgents = model.agents;
    model = reduce(model, { type: 'overlay', value: { kind: 'new-agent' } });
    model = reduce(model, { type: 'field', field: 'newAgentName', value: '翻译助手' });
    model = reduce(model, { type: 'field', field: 'newAgentDescription', value: '翻译工作文档' });
    expect(reduce(model, { type: 'back' }).agents).toBe(initialAgents);
    const created = reduce(model, { type: 'create-agent' });
    const agent = created.agents.find(item => item.name === '翻译助手')!;
    expect(agent.ownerId).toBe(model.actor.id);
    expect(agent.instructions).toBe('翻译工作文档');
    expect(agent.systemOwned).toBe(false);
    expect(created.topics).toBe(model.topics);
    expect(created.homePane).toBe('agents');
    expect(created.page).toBe('home');
    expect(reduce(created, { type: 'create-agent' })).toBe(created);
    const duplicate = { ...model, agents: created.agents };
    expect(reduce(duplicate, { type: 'create-agent' }).agents).toBe(created.agents);
    expect(reduce({ ...model, offline: true }, { type: 'create-agent' }).agents).toBe(initialAgents);
  });
  it('keeps view and search when returning from a result, then cancels to the same view', () => {
    let model = reduce(createMobileAgentModel('agent-directory'), { type: 'home-pane', value: 'agents' });
    model = reduce(reduce(model, { type: 'toggle-search' }), { type: 'search', value: '摘要' });
    const opened = reduce(model, { type: 'open-topic', id: 'mobile-writing', turnId: 'turn-writing' });
    expect(opened.searchTurnId).toBe('turn-writing');
    const returned = reduce(opened, { type: 'back' });
    expect(returned.search).toBe('摘要');
    expect(returned.homePane).toBe('agents');
    expect(returned.searchOpen).toBe(true);
    const cancelled = reduce(returned, { type: 'toggle-search' });
    expect(cancelled.search).toBe('');
    expect(cancelled.homePane).toBe('agents');
  });
  it('searches request and answer across Agents, includes archives and excludes foreign content', () => {
    const model = createMobileAgentModel('agent-directory');
    model.topics[1].archived = true;
    model.topics[0].turns[0].request = '全局关键词出现在请求';
    model.topics[2].turns[0].output = '全局关键词出现在回答';
    model.agents.push({ ...model.agents[0], id: 'foreign', ownerId: 'other', name: '全局关键词私有 Agent' });
    model.topics.push({ ...model.topics[1], id: 'foreign-topic', agentId: 'foreign' });
    for (const homePane of ['tasks', 'agents'] as const) {
      const results = searchMobileAgent({ ...model, homePane, search: '全局关键词' });
      expect(results.hits.map(hit => hit.source)).toEqual(['请求', '回答']);
      expect(results.hits.map(hit => hit.turnId)).toEqual(['turn-research', 'turn-clarify']);
      expect(results.agents).toEqual([]);
    }
    const archived = searchMobileAgent({ ...model, search: '第 2 版' });
    expect(archived.hits).toHaveLength(1);
    expect(archived.hits[0].topic.id).toBe('mobile-writing');
    expect(archived.hits[0].topic.archived).toBe(true);
    expect(searchMobileAgent({ ...model, search: '   ' }).hits).toEqual([]);
    expect(searchMobileAgent({ ...model, search: 'REVIEW-BOT' }).agents[0].id).toBe('agent-reviewer');
  });
});
