import { describe, expect, it } from 'vitest';
import { resultAnswerText, resultFileChanges, resultTurnExport, requestForResult, resultRetry } from './result-state';
import { INITIAL_PROVIDERS, modelKey } from '../../ai-catalog';
import { emptyDraft } from './composer-state';

import { createWorkspace, forkTopic, restoreWorkspace, sessionKey } from './workspace-state';
import type { ConversationMessage, ToolCallView } from './types';

const write = (id: string, patch: Partial<ToolCallView> = {}): ToolCallView => ({
  id, title: 'edit', kind: 'file-write', status: 'completed', path: 'a.md',
  diffBefore: 'one\n', diffAfter: 'two\n', ...patch,
});

describe('result ownership', () => {
  it('rejects legacy display labels and missing saved pairs instead of borrowing the current default', () => {
    const state = createWorkspace();
    const messages = state.sessions[sessionKey('agent-dogfood', 'topic-dogfood')].messages;
    const catalog = { providers: INITIAL_PROVIDERS, defaultModel: modelKey('openai', 'gpt-5.4') };
    expect(resultRetry(messages, 'm-assistant-1', catalog).unavailable).toBe('missing-context');
    const saved = messages.map(message => message.id === 'm-user-1'
      ? { ...message, requestDraft: { ...emptyDraft([]), text: message.content! } } : message);
    expect(resultRetry(saved, 'm-assistant-1', catalog).unavailable).toBe('unset');
  });
  it('retains the complete saved request and only resumes after its exact pair is restored', () => {
    const state = createWorkspace();
    const messages = state.sessions[sessionKey('agent-dogfood', 'topic-dogfood')].messages;
    const draft = { ...emptyDraft(['original-extension']), text: 'original prompt', fullAccess: true,
      workspaceId: 'original-workspace', modelId: modelKey('anthropic', 'claude-sonnet-4'),
      attachments: [{ id: 'original-file', name: 'evidence.md', kind: 'file' as const, sizeLabel: '1 KB' }] };
    const saved = messages.map(message => message.id === 'm-user-1' ? { ...message, requestDraft: draft } : message);
    const catalog = { providers: structuredClone(INITIAL_PROVIDERS), defaultModel: modelKey('openai', 'gpt-5.4') };
    expect(resultRetry(saved, 'm-assistant-1', catalog)).toEqual({ draft, unavailable: 'disabled' });
    const provider = catalog.providers.find(item => item.id === 'anthropic')!;
    provider.enabled = true;
    expect(resultRetry(saved, 'm-assistant-1', catalog)).toEqual({ draft, unavailable: null });
    provider.models = [];
    expect(resultRetry(saved, 'm-assistant-1', catalog)).toEqual({ draft, unavailable: 'missing' });
    expect(draft.modelId).toBe(modelKey('anthropic', 'claude-sonnet-4'));
  });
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
    // The legacy m-short-2 weekly-report specimen is owned by topic-writing.
    const topic = state.topics.find(item => item.id === 'topic-writing')!;
    const key = sessionKey(topic.agentId, topic.id), session = state.sessions[key];
    const legacy: ConversationMessage = { id: 'm-short-2', turnId: 'turn-s1', role: 'assistant',
      status: 'completed', timestamp: '昨天', model: 'Seed2.1-Pro',
      content: '结论已按证据、决定、待办三段归档，可继续追问或要求导出。' };
    session.messages = [session.messages[0], legacy];
    session.draft.text = 'keep draft';
    session.queue = [{ id: 'keep', draft: structuredClone(session.draft) }];
    const next = restoreWorkspace(JSON.stringify(state)).sessions[key];
    expect(next.messages[1].tools?.filter(tool => tool.kind === 'file-write')).toHaveLength(3);
    expect(next.messages[1].tools?.map(tool => tool.id)).toEqual([
      'short-result-read', 'short-result-report', 'short-result-design', 'short-result-data',
    ]);
    expect(next.draft.text).toBe('keep draft');
    expect(next.queue[0].id).toBe('keep');
    session.messages = [session.messages[0], { ...legacy, content: 'my edited result', feedback: 'up' }];
    const retained = restoreWorkspace(JSON.stringify(state)).sessions[key].messages[1];
    expect(retained).toMatchObject({ content: 'my edited result', feedback: 'up' });
    expect(retained.tools).toBeUndefined();
  });
});

const message: ConversationMessage = {
  id: 'answer', turnId: 'turn', role: 'assistant', status: 'cancelled', timestamp: 'now',
  content: 'stale flattened content',
  parts: [
    { id: 'thought', kind: 'thought', text: 'reasoning marker', done: true },
    { id: 'progress', kind: 'text', phase: 'progress', text: 'progress marker' },
    { id: 'first', kind: 'tool', tool: {
      id: 'first', kind: 'file-write', title: 'first write', path: 'same.md', status: 'completed',
      diffBefore: '', diffAfter: '```markdown\nfirst version\n```', exitCode: 0,
    } },
    { id: 'second', kind: 'tool', tool: {
      id: 'second', kind: 'file-write', title: 'second write', path: 'same.md', status: 'cancelled',
      diffBefore: 'first version', diffAfter: 'partial version', readContent: '',
      errorText: 'stopped marker', stderrTruncated: true,
      lines: [{ id: 'line', stream: 'stderr', text: 'partial stderr marker' }],
    } },
    { id: 'notice', kind: 'notice', text: 'notice marker', tone: 'warning' },
    { id: 'source', kind: 'references', entries: [
      { id: 'source', kind: 'tool', label: 'source marker', state: 'included' },
    ] },
    { id: 'final', kind: 'text', phase: 'answer', text: 'final answer marker' },
  ],
};

it('copies only recorded answer bytes even with missing or different flattened content', () => {
  expect(resultAnswerText(message)).toBe('final answer marker');
  expect(resultAnswerText({ ...message, content: undefined })).toBe('final answer marker');
  expect(resultAnswerText({ ...message, parts: [] })).toBe('');
});

it('exports recorded order, repeated writes and partial receipts without duplicating the answer', () => {
  const output = resultTurnExport(message);
  let cursor = -1;
  for (const marker of ['reasoning marker', 'progress marker', 'first write', 'second write',
    'notice marker', 'source marker', 'final answer marker']) {
    const next = output.indexOf(marker, cursor + 1);
    expect(next).toBeGreaterThan(cursor);
    cursor = next;
  }
  expect(output).not.toContain('stale flattened content');
  expect(output.match(/final answer marker/g)).toHaveLength(1);
  expect(output.match(/"path": "same.md"/g)).toHaveLength(2);
  expect(output).toContain('"exitCode": 0');
  expect(output).toContain('"readContent": ""');
  expect(output).toContain('partial stderr marker');
  expect(output).toContain('"stderrTruncated": true');
  expect(output).toContain('stopped marker');
  expect(output).toContain('````json');
});

it('retains flat prototype facts while explicitly declining to invent event order', () => {
  const flat = { ...message, parts: undefined, thinking: 'flat thought', tools: [
    { id: 'read', kind: 'file-read' as const, title: 'empty read', status: 'completed' as const, readContent: '' },
  ] };
  expect(resultAnswerText(flat)).toBe('stale flattened content');
  const output = resultTurnExport(flat);
  expect(output).toContain('no recorded event order');
  expect(output).toContain('flat thought');
  expect(output).toContain('"readContent": ""');
  expect(output).toContain('stale flattened content');
});
