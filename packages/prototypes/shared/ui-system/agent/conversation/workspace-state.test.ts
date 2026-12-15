import { describe, expect, it } from 'vitest';
import { carryDraftResources, emptyDraft, returnDirectionToDraft, submitResourceDirection } from './composer-state';
import {
  bindExecutionSpace, createTopic, createWorkspace, discardTopics, forkTopic, relatedTopics, restoreWorkspace, selectTopic, sessionKey,
} from './workspace-state';

const agentId = 'agent-dogfood';
const topicId = 'topic-dogfood';
const key = sessionKey(agentId, topicId);
const active = (state: ReturnType<typeof createWorkspace>) =>
  state.sessions[sessionKey(agentId, state.selectedByAgent[agentId]!)];

function fixture() {
  const state = createWorkspace();
  state.sessions[key] = {
    ...state.sessions[key], draft: { ...emptyDraft(['current']), text: 'source unsent draft' },
    queue: [{ id: 'pending', draft: { ...emptyDraft([]), text: 'source pending' } }],
    running: { id: 'a2', draft: emptyDraft([]) },
    messages: [
      { id: 'u1', turnId: 't1', role: 'user', status: 'completed', timestamp: '10:00', content: 'first' },
      { id: 'a1', turnId: 't1', role: 'assistant', status: 'completed', timestamp: '10:01', content: 'first answer',
        tools: [{ id: 'tool', kind: 'shell', title: 'test', status: 'completed',
          lines: [{ id: 'line', stream: 'stdout', text: 'ok' }] }] },
      { id: 'u2', turnId: 't2', role: 'user', status: 'completed', timestamp: '10:02', content: 'second',
        attachments: [{ id: 'att', name: 'notes.md', kind: 'file', sizeLabel: '1 KB', path: '/notes.md' }],
        requestDraft: { ...emptyDraft(['sent-skill']), text: 'second',
          resources: [{ id: 'sent-resource', name: 'docs', kind: 'directory', sourceId: 'resource-docs', detail: 'docs/' }],
          fullAccess: true, modelId: 'sent-model' } },
      { id: 'a2', turnId: 't2', role: 'assistant', status: 'streaming', timestamp: '10:03', content: 'second answer' },
    ],
  };
  return state;
}

describe('independent conversation forks', () => {
  it('excludes the selected user and all later messages, restoring send-time context', () => {
    const state = fixture();
    const next = forkTopic(state, agentId, topicId, 'u2');
    const child = active(next);
    expect(child.messages.map(message => message.content)).toEqual(['first', 'first answer']);
    expect(child.draft).toMatchObject({
      text: 'second', resources: [{ name: 'docs' }], modelId: 'sent-model', fullAccess: true,
      extensionIds: ['sent-skill'], attachments: [{ name: 'notes.md', path: '/notes.md' }],
    });
    expect(child.queue).toEqual([]);
    expect(child.running).toBeNull();
    expect(child.paused).toBe(false);
    expect(next.sessions[key]).toBe(state.sessions[key]);
  });

  it('forking before the first prompt creates an empty conversation without seed fallback', () => {
    const next = forkTopic(fixture(), agentId, topicId, 'u1');
    expect(active(next).messages).toEqual([]);
    expect(active(next).draft.text).toBe('first');
    expect(restoreWorkspace(JSON.stringify(next)).sessions).toHaveProperty(sessionKey(agentId, next.selectedByAgent[agentId]!));
  });

  it('copies full history with new coherent message/turn/tool/line identities and no shared payloads', () => {
    const state = fixture();
    const next = forkTopic(state, agentId, topicId);
    const copied = active(next).messages;
    expect(copied).toHaveLength(4);
    expect(copied[0].id).not.toBe('u1');
    expect(copied[0].turnId).toBe(copied[1].turnId);
    expect(copied[0].turnId).not.toBe('t1');
    expect(copied[1].tools![0].id).not.toBe('tool');
    expect(copied[1].tools![0].lines![0].id).not.toBe('line');
    copied[1].tools![0].lines![0].text = 'changed';
    copied[2].attachments![0].name = 'changed.md';
    expect(state.sessions[key].messages[1].tools![0].lines![0].text).toBe('ok');
    expect(state.sessions[key].messages[2].attachments![0].name).toBe('notes.md');
    expect(copied[3].status).toBe('cancelled');
    expect(active(next).draft.text).toBe('');
  });

  it('keeps nested forks in one family even when their source is removed', () => {
    let state = forkTopic(fixture(), agentId, topicId, 'u2');
    const childId = state.selectedByAgent[agentId]!;
    state = forkTopic(state, agentId, childId, active(state).messages[0].id);
    const nestedId = state.selectedByAgent[agentId]!;
    expect(relatedTopics(state, nestedId)).toHaveLength(3);
    state = discardTopics(state, [], [childId, topicId]);
    expect(state.selectedByAgent[agentId]).toBe(nestedId);
    expect(active(state).draft.text).toBe('first');
    expect(relatedTopics(state, nestedId).map(topic => topic.id)).toEqual([nestedId]);
  });

  it('switches complete sessions without altering either draft, queue or history', () => {
    const state = fixture();
    const fork = forkTopic(state, agentId, topicId, 'u2');
    const child = active(fork);
    const source = selectTopic(fork, agentId, topicId);
    expect(active(source).draft.text).toBe('source unsent draft');
    expect(active(source).queue[0].draft.text).toBe('source pending');
    expect(active(selectTopic(source, agentId, fork.selectedByAgent[agentId]!))).toBe(child);
    expect(selectTopic(source, 'agent-assistant', topicId)).toBe(source);
  });

  it('deletes only the selected conversation and returns to its surviving source', () => {
    const state = forkTopic(fixture(), agentId, topicId, 'u2');
    const childId = state.selectedByAgent[agentId]!;
    const deleted = discardTopics(state, [], [childId]);
    expect(deleted.selectedByAgent[agentId]).toBe(topicId);
    expect(deleted.sessions[sessionKey(agentId, childId)]).toBeUndefined();
    expect(deleted.sessions[key]).toBe(state.sessions[key]);
  });

  it('refresh restores history, selection, attachments and drafts but pauses pending operations', () => {
    const state = forkTopic(fixture(), agentId, topicId, 'u2');
    const restored = restoreWorkspace(JSON.stringify(state));
    expect(restored.selectedByAgent).toEqual(state.selectedByAgent);
    expect(active(restored)).toEqual(active(state));
    expect(restored.sessions[key].queue).toEqual(state.sessions[key].queue);
    expect(restored.sessions[key].running).toBeNull();
    expect(restored.sessions[key].paused).toBe(true);
    expect(restored.sessions[key].messages[3].status).toBe('cancelled');
  });

  it('rejects invalid boundaries without creating a topic or touching its source', () => {
    const state = fixture();
    expect(forkTopic(state, agentId, topicId, 'a1')).toBe(state);
    expect(forkTopic(state, agentId, topicId, 'missing')).toBe(state);
    expect(forkTopic(state, 'agent-assistant', topicId, 'u1')).toBe(state);
  });

  it('new topics are genuinely empty and invalid stored versions fall back safely', () => {
    const state = createTopic(fixture(), agentId, 'New', emptyDraft(['skill']));
    expect(active(state).messages).toEqual([]);
    expect(active(state).draft.extensionIds).toEqual(['skill']);
    expect(restoreWorkspace('{bad').version).toBe(1);
    expect(restoreWorkspace('{"version":0}').topics).toHaveLength(createWorkspace().topics.length);
  });

  it('binding survives resource edits and cannot be changed after initial confirmation', () => {
    const state = createTopic(fixture(), agentId, 'New', emptyDraft([]));
    const initial = active(state);
    const bound = bindExecutionSpace(initial, 'workspace-sandbox');
    expect(bound.executionSpaceId).toBe('workspace-sandbox');
    expect(bindExecutionSpace(bound, 'workspace-local')).toBe(bound);
    const withResources = { ...bound, draft: { ...bound.draft, resources: [{
      id: 'docs', kind: 'directory' as const, name: 'docs', detail: 'Documents', sourceId: 'resource-docs',
    }] } };
    expect(withResources.executionSpaceId).toBe('workspace-sandbox');
    expect(bindExecutionSpace(withResources, 'workspace-task')).toBe(withResources);
  });

  it('retains an unavailable direction and the original unsent draft when returning to a new turn', () => {
    const state = fixture();
    const session = state.sessions[key];
    session.directionEdit = { turnId: 'a2', draft: { ...emptyDraft([]), text: 'additional instruction',
      resources: [{ id: 'extra', sourceId: 'resource-docs', name: 'spec', detail: 'docs/spec', kind: 'directory' }] } };
    expect(submitResourceDirection(session)).toBe(session);
    const moved = returnDirectionToDraft({ ...session, running: null });
    expect(moved.draft.text).toBe('source unsent draft\nadditional instruction');
    expect(moved.draft.resources.map(item => item.id)).toEqual(['extra']);
    expect(moved.queue).toBe(session.queue);
  });

  it('choosing a target carries resources without rewriting its prompt or removing the original selection', () => {
    const original = { ...emptyDraft([]), text: 'unsent', resources: [
      { id: 'spec', name: 'spec', sourceId: 'resource-docs', detail: 'spec.md', kind: 'file' as const },
    ] };
    const target = { ...emptyDraft([]), text: 'queued' };
    const carried = carryDraftResources(target, original);
    expect(carried.text).toBe('queued');
    expect(carried.resources).toEqual(original.resources);
    expect(original.resources).toHaveLength(1);
    expect(carryDraftResources(carried, original).resources).toHaveLength(1);
  });

  it('accepts only the exact usable direction target and retains its draft across refresh', () => {
    const state = fixture();
    const session = state.sessions[key];
    session.running!.boundary = 'settled';
    session.directionEdit = { turnId: 'a2', draft: { ...emptyDraft([]), text: 'read supplied spec' } };
    const accepted = submitResourceDirection(session);
    expect(accepted.directions?.[0].status).toBe('pending');
    expect(accepted.messages).toBe(session.messages);
    expect(submitResourceDirection({ ...session, running: { ...session.running!, id: 'different' } })).toMatchObject({
      directionEdit: session.directionEdit,
    });
    const restored = restoreWorkspace(JSON.stringify(state)).sessions[key];
    expect(restored.directionEdit).toEqual(session.directionEdit);
    expect(restored.running).toBeNull();
    const old = { ...state, sessions: { ...state.sessions, [key]: accepted } };
    expect(restoreWorkspace(JSON.stringify(old)).sessions[key].directions?.[0].status).toBe('unapplied');
  });
});

describe('seed reconciliation for returning browsers', () => {
  it('re-adds newer seed specimens missing from an older workspace without dropping user topics', () => {
    const state = createWorkspace();
    const seedKey = sessionKey('agent-assistant', 'topic-piano-density');
    state.topics = state.topics.filter(topic => topic.id !== 'topic-piano-density');
    delete state.sessions[seedKey];
    const withUserTopic = createTopic(state, 'agent-assistant', 'My own topic', emptyDraft([]));

    const restored = restoreWorkspace(JSON.stringify(withUserTopic));

    expect(restored.topics.some(topic => topic.id === 'topic-piano-density')).toBe(true);
    expect(restored.sessions[seedKey]?.messages.length).toBeGreaterThan(0);
    const userTopicId = withUserTopic.selectedByAgent['agent-assistant'];
    expect(restored.topics.some(topic => topic.id === userTopicId)).toBe(true);
  });
});
