import { describe, expect, it } from 'vitest';
import { resultFileChanges, requestForResult } from './result-state';
import { createWorkspace, forkTopic, restoreWorkspace, sessionKey } from './workspace-state';
import type { ConversationMessage, ToolCallView } from './types';

const write = (id: string, patch: Partial<ToolCallView> = {}): ToolCallView => ({
  id, title: 'edit', kind: 'file-write', status: 'completed', path: 'a.md',
  diffBefore: 'one\n', diffAfter: 'two\n', ...patch,
});

describe('result ownership', () => {
  it('aggregates repeated completed paths from first before to last after, excluding failed and running tools', () => {
    const changes = resultFileChanges([
      write('first'), write('last', { diffBefore: 'two\n', diffAfter: 'three\n' }),
      write('failed', { status: 'failed', path: 'failed.md' }),
      write('running', { status: 'running', path: 'running.md' }),
      write('read', { kind: 'file-read', path: 'read.md' }),
    ]);
    expect(changes).toEqual([{ path: 'a.md', before: 'one\n', after: 'three\n', kind: 'modified', partial: false }]);
  });
  it('keeps missing or truncated diffs explicit and understands added and deleted empty sides', () => {
    const changes = resultFileChanges([
      write('added', { changeType: 'added', diffBefore: undefined }),
      write('deleted', { path: 'gone.md', changeType: 'deleted', diffAfter: undefined }),
      write('missing', { path: 'unknown.md', diffBefore: undefined }),
      write('partial', { path: 'partial.md', diffTruncated: true }),
    ]);
    expect(changes[0]).toMatchObject({ before: '', kind: 'added', partial: false });
    expect(changes[1]).toMatchObject({ after: '', kind: 'deleted', partial: false });
    expect(changes[2]).toMatchObject({ before: undefined, partial: true });
    expect(changes[3].partial).toBe(true);
  });
  it('retry resolves only its original turn and result fork includes the answer without inheriting pending work', () => {
    const state = createWorkspace(), key = sessionKey('agent-dogfood', 'topic-dogfood');
    const source = state.sessions[key];
    const request = requestForResult(source.messages, 'm-assistant-1');
    expect(request?.id).toBe('m-user-1');
    expect(requestForResult(source.messages, 'm-assistant-3')).toBeUndefined();
    source.draft.text = 'unsent';
    source.queue.push({ id: 'pending', draft: structuredClone(source.draft) });
    const next = forkTopic(state, 'agent-dogfood', 'topic-dogfood', 'm-assistant-1', 'after');
    const fork = next.sessions[sessionKey('agent-dogfood', next.selectedByAgent['agent-dogfood']!)];
    expect(fork.messages).toHaveLength(2);
    expect(fork.messages[1].content).toBe(source.messages[1].content);
    expect(fork.messages[1].id).not.toBe('m-assistant-1');
    expect(fork.queue).toEqual([]);
    expect(fork.draft.text).toBe('');
    expect(source.draft.text).toBe('unsent');
    expect(source.queue).toHaveLength(1);
  });
  it('refresh updates only exact legacy seed, preserving user edits, feedback, draft and queue', () => {
    const state = createWorkspace();
    const topic = state.topics.find(item => item.id !== 'topic-dogfood')!;
    const key = sessionKey(topic.agentId, topic.id), session = state.sessions[key];
    const legacy: ConversationMessage = { id: 'm-short-2', turnId: 'turn-s1', role: 'assistant',
      status: 'completed', timestamp: '昨天', model: 'Seed2.1-Pro',
      content: '结论已按证据、决定、待办三段归档，可继续追问或要求导出。' };
    session.messages = [session.messages[0], legacy];
    session.draft.text = 'keep draft';
    session.queue = [{ id: 'keep', draft: structuredClone(session.draft) }];
    const next = restoreWorkspace(JSON.stringify(state)).sessions[key];
    expect(next.messages[1].tools).toHaveLength(3);
    expect(next.draft.text).toBe('keep draft');
    expect(next.queue[0].id).toBe('keep');
    session.messages = [session.messages[0], { ...legacy, content: 'my edited result', feedback: 'up' }];
    const retained = restoreWorkspace(JSON.stringify(state)).sessions[key].messages[1];
    expect(retained).toMatchObject({ content: 'my edited result', feedback: 'up' });
    expect(retained.tools).toBeUndefined();
  });
});
