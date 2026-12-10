import { describe, expect, it } from 'vitest';
import { mobileAgentMessageReason, mobileAgentTurnMarkdown, type MobileAgentMessageIntent, type MobileAgentModel } from '@peers-touch/ui-composite';
import { createMobileAgentModel } from './agent-model';
import { mobileAgentReducer as reduce } from './agent-state';

function selected() {
  let state = createMobileAgentModel('agent-complete');
  state = reduce(state, { type: 'draft', value: '我正在写的下一条请求' });
  state = reduce(state, { type: 'attach', attachment: { id: 'draft-file', name: '草稿附件.md', size: 2, status: 'ready' } });
  return reduce(state, { type: 'select-message', id: 'turn-writing' });
}
function act(state: MobileAgentModel, intent: MobileAgentMessageIntent, targetAgentId?: string) {
  if (!('actorId' in state.overlay)) throw new Error('Expected a selected message');
  return reduce(state, { type: 'message-action', ...state.overlay, intent, targetAgentId });
}
const source = (state: MobileAgentModel) => state.topics.find(item => item.id === 'mobile-writing')!;

describe('Mobile answer menu sample semantics', () => {
  it('regenerates using the original request, model and submitted materials without consuming the draft', () => {
    let state = selected();
    const topic = source(state);
    const turn = topic.turns[0];
    turn.attachments = [{ id: 'submitted', name: '提交材料.md', size: 3, status: 'ready', contentSnapshot: '旧材料' }];
    const before = structuredClone(topic);
    state = act(state, 'regenerate');
    const after = source(state);
    expect(after.turns[0]).toEqual(before.turns[0]);
    expect(after.turns[1]).toMatchObject({ request: turn.request, modelId: turn.modelId, attachments: turn.attachments, phase: 'running' });
    expect(after.turns[1].id).not.toBe(turn.id);
    expect(after.draft).toBe(before.draft);
    expect(after.attachments).toEqual(before.attachments);
    expect(state.overlay.kind).toBe('none');
  });

  it('continues the selected answer with its own context and keeps existing queue order and pause state', () => {
    const state = selected();
    const topic = source(state);
    topic.queued = [{ id: 'already-queued', text: '先执行这项', modelId: state.defaultModel, attachments: [] }];
    topic.queuePaused = true;
    const next = act(state, 'continue');
    const after = source(next);
    expect(after.turns).toBe(topic.turns);
    expect(after.queuePaused).toBe(true);
    expect(after.queued[0]).toBe(topic.queued[0]);
    expect(after.queued[1].text).toContain(topic.turns[0].output);
    expect(after.queued[1].text).toContain(topic.turns[0].request);
    expect(after.draft).toBe(topic.draft);
    expect(after.attachments).toBe(topic.attachments);
  });

  it('forks only through the selected answer, gives the branch independent IDs, and returns to the intact source', () => {
    const state = selected();
    const topic = source(state);
    topic.turns.push({ ...structuredClone(topic.turns[0]), id: 'later-answer', request: '后面的请求' });
    const before = structuredClone(topic);
    let next = act(state, 'fork');
    const branch = next.topics.find(item => item.id === next.topicId)!;
    expect(branch.agentId).toBe(topic.agentId);
    expect(branch.origin).toEqual({ kind: 'fork', topicId: topic.id, turnId: topic.turns[0].id });
    expect(branch.turns).toHaveLength(1);
    expect(branch.turns[0].id).not.toBe(topic.turns[0].id);
    expect(branch.turns[0].output).toBe(topic.turns[0].output);
    expect(branch.draft).toBe('');
    expect(branch.attachments).toEqual([]);
    expect(source(next)).toEqual(before);
    next = reduce(next, { type: 'draft', value: '仅修改分支' });
    next = reduce(next, { type: 'back' });
    expect(next.topicId).toBe(topic.id);
    expect(source(next)).toEqual(before);
    expect(next.topics.find(item => item.id === branch.id)!.draft).toBe('仅修改分支');
  });

  it('forwards into another owned Agent’s new conversation without changing either existing conversation', () => {
    let state = selected();
    if (!('actorId' in state.overlay)) throw new Error('Missing selection');
    state = reduce(state, { type: 'overlay', value: { ...state.overlay, kind: 'forward-message' } });
    const before = structuredClone(state.topics);
    const next = act(state, 'forward', 'agent-reviewer');
    expect(next.agentId).toBe('agent-reviewer');
    expect(before.some(item => item.id === next.topicId)).toBe(false);
    expect(next.topics.filter(item => item.id !== next.topicId)).toEqual(before);
    const destination = next.topics.find(item => item.id === next.topicId)!;
    expect(destination.title).toBe(`来自${source(state).title}`);
    expect(destination.turns).toHaveLength(1);
    expect(destination.turns[0].phase).toBe('running');
    expect(destination.turns[0].request).toContain(source(state).turns[0].output);
    expect(destination.turns[0].attachments).toEqual([]);
    expect(destination.origin?.kind).toBe('forward');
  });

  it('requires a confirmation to delete and retains request, artifacts, process, later turns and draft', () => {
    let state = selected();
    expect(act(state, 'delete')).toBe(state);
    if (!('actorId' in state.overlay)) throw new Error('Missing selection');
    state = reduce(state, { type: 'overlay', value: { ...state.overlay, kind: 'delete-message' } });
    const before = structuredClone(source(state));
    const next = act(state, 'delete');
    expect(source(next).turns[0]).toEqual({ ...before.turns[0], output: '', answerDeleted: true });
    expect(source(next).draft).toBe(before.draft);
    expect(source(next).attachments).toEqual(before.attachments);
    expect(act(state, 'delete').retainedArtifacts).toBe(state.retainedArtifacts);
  });

  it('rejects stale topic, actor generation, missing turns, foreign ownership and a repeated activation', () => {
    const state = selected();
    for (const stale of [
      { ...state, topicId: 'mobile-research' },
      { ...state, actor: { ...state.actor, generation: 2 } },
      { ...state, topics: state.topics.map(item => item.id === state.topicId ? { ...item, turns: [] } : item) },
      { ...state, agents: state.agents.map(item => item.id === state.agentId ? { ...item, ownerId: 'other' } : item) },
    ]) expect(act(stale, 'regenerate')).toBe(stale);
    const next = act(state, 'regenerate');
    if (!('actorId' in state.overlay)) throw new Error('Missing selection');
    expect(reduce(next, { type: 'message-action', ...state.overlay, intent: 'regenerate' })).toBe(next);
    expect(reduce(state, { type: 'select-message', id: 'missing' })).toBe(state);
  });

  it.each(['regenerate', 'continue', 'fork', 'forward', 'delete'] as const)('guards %s against offline, uncertain, archived and busy work', intent => {
    const state = selected();
    const topic = source(state);
    for (const blocked of [
      { ...state, offline: true }, { ...state, confirming: true },
      { ...state, topics: state.topics.map(item => item.id === topic.id ? { ...item, archived: true } : item) },
      { ...state, topics: state.topics.map(item => item.id === topic.id ? { ...item,
        turns: [...item.turns, { ...item.turns[0], id: 'active', phase: 'running' as const }] } : item) },
    ]) expect(act(blocked, intent, 'agent-reviewer')).toBe(blocked);
  });

  it('cannot replay an unavailable model, revoked submitted resource or management write', () => {
    const state = selected();
    const turn = source(state).turns[0];
    turn.modelId = 'removed';
    expect(act(state, 'regenerate')).toBe(state);
    turn.modelId = state.defaultModel;
    turn.attachments = [{ id: 'revoked', name: '私有材料', size: 2, resourceId: 'resource-private-other', status: 'ready' }];
    expect(act(state, 'regenerate')).toBe(state);
    turn.attachments = [];
    turn.change = { actorId: state.actor.id, scopeGeneration: 1, status: 'applied',
      operation: { kind: 'create-agent', name: 'test', description: 'test', instructions: 'test' } };
    expect(act(state, 'regenerate')).toBe(state);
    expect(act(state, 'continue')).toBe(state);
  });

  it('does not forward into self, a foreign/disabled Agent or with an unavailable destination model', () => {
    let state = selected();
    if (!('actorId' in state.overlay)) throw new Error('Missing selection');
    state = reduce(state, { type: 'overlay', value: { ...state.overlay, kind: 'forward-message' } });
    expect(act(state, 'forward', state.agentId)).toBe(state);
    expect(act(state, 'forward', 'missing')).toBe(state);
    for (const agentPatch of [{ enabled: false }, { ownerId: 'foreign' }]) {
      const blocked = { ...state, agents: state.agents.map(item => item.id === 'agent-reviewer' ? { ...item, ...agentPatch } : item) };
      expect(act(blocked, 'forward', 'agent-reviewer')).toBe(blocked);
    }
    const blocked = { ...state, defaultModel: 'removed' };
    expect(act(blocked, 'forward', 'agent-reviewer')).toBe(blocked);
  });

  it('exports ordered full-turn content and never embeds unavailable local artifact contents', () => {
    const state = selected();
    const turn = source(state).turns[0];
    turn.artifacts.push({ id: 'private', version: 1, name: '本地文件', href: '', content: '不应包含的私密内容', localOnly: true });
    const markdown = mobileAgentTurnMarkdown(turn);
    expect(markdown.indexOf('## 请求')).toBeLessThan(markdown.indexOf('## 工作过程'));
    expect(markdown.indexOf('## 工作过程')).toBeLessThan(markdown.indexOf('## 回答'));
    expect(markdown.indexOf('## 回答')).toBeLessThan(markdown.indexOf('## 成果'));
    expect(markdown).toContain(turn.output);
    expect(markdown).toContain('· v2');
    expect(markdown).not.toContain('不应包含的私密内容');
    if (!('actorId' in state.overlay)) throw new Error('Missing selection');
    expect(mobileAgentMessageReason(state, state.overlay, 'regenerate')).toBe('');
  });
});
