import { describe, expect, it } from 'vitest';
import { emptyDraft, type ConversationSession } from './composer-state';
import { admitQueued, beginQueueEdit, changeActiveDraft, finishQueueEdit, reorderQueue } from './queue-state';
import { createWorkspace, restoreWorkspace, sessionKey } from './workspace-state';

const fixture = (): ConversationSession => ({
  messages: [{ id: 'running', turnId: 'original', role: 'assistant', status: 'streaming', timestamp: 'now', content: 'partial output' }],
  paused: false, running: { id: 'running', draft: emptyDraft([]) },
  draft: { ...emptyDraft(['unsent-skill']), text: 'unsent', attachments: [
    { id: 'unsent-file', name: 'unsent.md', kind: 'file', sizeLabel: '1 KB' },
  ] },
  queue: ['first', 'second', 'third'].map(id => ({
    id, draft: { ...emptyDraft([`${id}-skill`]), text: id, modelId: `${id}-model`,
      resources: [{ id: `${id}-resource`, name: `${id}-directory`, kind: 'directory',
        sourceId: 'resource-project', detail: `${id}/` }], fullAccess: true, attachments: [
        { id: `${id}-file`, name: `${id}.md`, kind: 'file', sizeLabel: '1 KB' },
      ] },
  })),
});

describe('queue snapshot editing and ordering', () => {
  const labels = { timestamp: 'now', thinking: () => 'thinking', interrupted: 'interrupted', restart: 'restart' };
  it('immediately runs the selected snapshot and preserves interrupted output and remaining order', () => {
    const source = fixture();
    const next = admitQueued(source, 'third', labels, true);
    expect(next.queue.map(item => item.id)).toEqual(['first', 'second']);
    expect(next.running?.id).toBe('assistant-third');
    expect(next.running?.draft).toEqual(source.queue[2].draft);
    expect(next.messages[0]).toMatchObject({ status: 'cancelled', content: 'partial output' });
    expect(next.messages.at(-2)?.requestDraft).toEqual(source.queue[2].draft);
    expect(next.draft).toBe(source.draft);
    expect(next.paused).toBe(false);
  });
  it('run now accepts the first item even while manually paused, retaining pause for the remainder', () => {
    const source = { ...fixture(), paused: true, running: null };
    const next = admitQueued(source, 'first', labels, true);
    expect(next.running?.id).toBe('assistant-first');
    expect(next.paused).toBe(true);
    expect(next.queue.map(item => item.id)).toEqual(['second', 'third']);
  });
  it('run now saves the edited full snapshot, returns the original draft and restores the previous pause', () => {
    const source = fixture();
    const editing = changeActiveDraft(beginQueueEdit(source, 'second'), { text: '  edited  ', modelId: 'edited-model' });
    const next = admitQueued(editing, 'second', labels, true);
    expect(next.running?.draft).toMatchObject({ text: 'edited', modelId: 'edited-model', attachments: source.queue[1].draft.attachments });
    expect(next.queueEdit).toBeUndefined();
    expect(next.draft).toBe(source.draft);
    expect(next.paused).toBe(false);
  });
  it('empty edited run and repeated or missing IDs cannot interrupt or duplicate a turn', () => {
    const source = fixture();
    const empty = changeActiveDraft(beginQueueEdit(source, 'first'), { text: ' ' });
    expect(admitQueued(empty, 'first', labels, true)).toBe(empty);
    expect(admitQueued(source, 'missing', labels, true)).toBe(source);
    const next = admitQueued(source, 'first', labels, true);
    expect(admitQueued(next, 'first', labels, true)).toBe(next);
  });
  it('normal admission waits for running, paused or edited state; explicit other-item run retains the editor', () => {
    const source = fixture();
    expect(admitQueued(source, 'first', labels)).toBe(source);
    const editing = beginQueueEdit({ ...source, running: null }, 'second');
    expect(admitQueued(editing, 'first', labels)).toBe(editing);
    const next = admitQueued(editing, 'first', labels, true);
    expect(next.queueEdit).toBe(editing.queueEdit);
    expect(next.paused).toBe(true);
    const idle = { ...source, running: null };
    expect(admitQueued(idle, 'first', labels).running?.id).toBe('assistant-first');
  });

  it('rejects partial, duplicate and stale permutations without dropping newly queued objects', () => {
    const source = fixture();
    for (const ids of [['first'], ['first', 'first', 'third'], ['first', 'second', 'removed']]) {
      expect(reorderQueue(source, ids)).toBe(source);
    }
    expect(reorderQueue(source, ['third', 'second', 'first']).queue[2]).toBe(source.queue[0]);
  });

  it('edits the entire send-time snapshot and retains the unsent draft and queued identity', () => {
    const source = fixture();
    let next = beginQueueEdit(source, 'second');
    expect(next.paused).toBe(true);
    expect(next.queueEdit?.draft).toEqual(source.queue[1].draft);
    expect(next.queueEdit?.draft).not.toBe(source.queue[1].draft);
    next = changeActiveDraft(next, { text: 'updated', modelId: 'edited-model', fullAccess: false });
    next = finishQueueEdit(next, true);
    expect(next.queue.map(item => item.id)).toEqual(['first', 'second', 'third']);
    expect(next.queue[1].draft).toMatchObject({
      text: 'updated', modelId: 'edited-model', fullAccess: false,
      resources: [{ name: 'second-directory' }], extensionIds: ['second-skill'], attachments: [{ name: 'second.md' }],
    });
    expect(next.draft).toBe(source.draft);
    expect(next.paused).toBe(false);
    expect(next.running).toBe(source.running);
  });

  it('cancel restores both snapshot and prior pause state after reordering during editing', () => {
    const source = { ...fixture(), paused: true };
    let next = changeActiveDraft(beginQueueEdit(source, 'second'), { text: 'discard this' });
    next = reorderQueue(next, ['second', 'first', 'third']);
    next = finishQueueEdit(next, false);
    expect(next.queue[0]).toBe(source.queue[1]);
    expect(next.draft).toBe(source.draft);
    expect(next.paused).toBe(true);
    expect(next.queueEdit).toBeUndefined();
  });

  it('empty save and stale edit never consume or append queue entries', () => {
    const source = fixture();
    expect(beginQueueEdit(source, 'gone')).toBe(source);
    const editing = changeActiveDraft(beginQueueEdit(source, 'first'), { text: '  ' });
    expect(finishQueueEdit(editing, true)).toBe(editing);
    expect(editing.queue).toBe(source.queue);
  });

  it('refresh preserves the editor and original draft but never auto-resumes after finishing', () => {
    const workspace = createWorkspace();
    const key = sessionKey('agent-dogfood', 'topic-dogfood');
    workspace.sessions[key] = changeActiveDraft(beginQueueEdit(fixture(), 'second'), { text: 'refresh edit' });
    const restored = restoreWorkspace(JSON.stringify(workspace)).sessions[key];
    expect(restored.queueEdit?.draft.text).toBe('refresh edit');
    expect(restored.draft.text).toBe('unsent');
    expect(restored.running).toBeNull();
    expect(finishQueueEdit(restored, true).paused).toBe(true);
    expect(finishQueueEdit(restored, false).paused).toBe(true);
  });
});
