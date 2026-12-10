import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, type AgentTurnQueueEntry } from '../services/desktop_api';
import { useSessionStore } from './session';
import { flushChatQueueEditPersistence, queueEditKey, useChatQueueEditStore } from './chatQueueEdits';

const storage = vi.hoisted(() => ({
  values: new Map<string, unknown>(),
  read: vi.fn(),
  write: vi.fn(),
}));
vi.mock('../storage/desktopClientStorage', () => ({
  createDesktopClientStorageRuntime: (scope: { ptid: string; stationPeerId: string }) => ({
    repositories: {
      agentComposerDrafts: {
        readValue: async (key: string) => {
          const scopedKey = JSON.stringify([scope.ptid, scope.stationPeerId, key]);
          await storage.read(scopedKey);
          return storage.values.get(scopedKey);
        },
        write: async (key: string, value: unknown) => {
          const scopedKey = JSON.stringify([scope.ptid, scope.stationPeerId, key]);
          await storage.write(scopedKey, value);
          storage.values.set(scopedKey, structuredClone(value));
        },
      },
    },
  }),
}));

const entry: AgentTurnQueueEntry = {
  conversation_id: 'topic-1', queue_entry_id: 'queue-1', agent_id: 'agent-1',
  client_idempotency_key: 'enqueue-1', queue_sequence: 2, queue_position: 1,
  admitted_turn_id: 'turn-1', user_input: 'original', revision: 1,
};
const key = queueEditKey(entry.conversation_id, entry.queue_entry_id);

function activate(actorPtid = 'ptid:actor-1', epoch = 1, stationPeerId = 'station-1') {
  useSessionStore.setState({
    currentUser: { actorPtid } as never, authenticated: true, sessionEpoch: epoch, stationPeerId,
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { resolve, promise };
}

describe('pending queue edits', () => {
  beforeEach(async () => {
    vi.restoreAllMocks();
    useChatQueueEditStore.getState().teardown();
    await flushChatQueueEditPersistence();
    storage.values.clear();
    storage.read.mockReset();
    storage.write.mockReset();
    activate();
    await useChatQueueEditStore.getState().bootstrap();
    useChatQueueEditStore.getState().begin(entry, 3);
  });
  afterEach(() => {
    useChatQueueEditStore.getState().teardown();
    vi.restoreAllMocks();
  });

  it('retains an unconfirmed command and reuses its exact CAS and key on transport retry', async () => {
    const response = { entry: { ...entry, user_input: 'edited', revision: 2 }, conversation_version: 4, replayed: true };
    const edit = vi.spyOn(api, 'editQueuedAgentTurn')
      .mockRejectedValueOnce(new Error('connection lost'))
      .mockResolvedValueOnce(response);
    const cancel = vi.spyOn(api, 'cancelQueuedAgentTurn');
    useChatQueueEditStore.getState().setText('topic-1', 'queue-1', 'edited');
    expect(await useChatQueueEditStore.getState().submit('topic-1', 'queue-1')).toBeNull();
    const failed = useChatQueueEditStore.getState().drafts[key];
    expect(failed.text).toBe('edited');
    expect(failed.phase).toBe('failed');
    expect(await useChatQueueEditStore.getState().submit('topic-1', 'queue-1')).toEqual(response);
    expect(edit.mock.calls[1][0]).toEqual(edit.mock.calls[0][0]);
    expect(edit.mock.calls[0][0]).toMatchObject({
      expected_entry_revision: 1, expected_conversation_version: 3,
      conversation_id: 'topic-1', queue_entry_id: 'queue-1', user_input: 'edited',
    });
    expect(cancel).not.toHaveBeenCalled();
    expect(useChatQueueEditStore.getState().drafts[key]).toBeUndefined();
  });

  it('requires explicit rebase after stale CAS and preserves the edited text', async () => {
    const error = Object.assign(new Error('stale'), { typedError: {
      error_type: 'LIFECYCLE_STALE_VERSION', locale_key: 'agent.errors.lifecycleStaleVersion',
      retryable: true, terminal: true,
      details: { resource_id: 'queue-1', expected_revision: '1', actual_revision: '2' },
    } });
    const edit = vi.spyOn(api, 'editQueuedAgentTurn').mockRejectedValue(error);
    useChatQueueEditStore.getState().setText('topic-1', 'queue-1', 'kept edit');
    await useChatQueueEditStore.getState().submit('topic-1', 'queue-1');
    expect(useChatQueueEditStore.getState().drafts[key].phase).toBe('stale');
    await useChatQueueEditStore.getState().submit('topic-1', 'queue-1');
    expect(edit).toHaveBeenCalledTimes(1);
    vi.spyOn(api, 'listAgentTurnQueue').mockResolvedValue({
      entries: [{ ...entry, user_input: 'other device', revision: 2 }], conversation_version: 5, queue_capacity: 8, paused: false,
    });
    await useChatQueueEditStore.getState().rebase('topic-1', 'queue-1');
    expect(useChatQueueEditStore.getState().drafts[key]).toMatchObject({
      text: 'kept edit', entryRevision: 2, conversationVersion: 5, phase: 'unsubmitted', command: undefined,
    });
  });

  it('keeps an orphaned edit visible without submitting it to a promoted request', async () => {
    vi.spyOn(api, 'listAgentTurnQueue').mockResolvedValue({
      entries: [], conversation_version: 4, queue_capacity: 8, paused: false,
    });
    const edit = vi.spyOn(api, 'editQueuedAgentTurn');
    useChatQueueEditStore.getState().setText('topic-1', 'queue-1', 'preserved after promotion');
    await useChatQueueEditStore.getState().rebase('topic-1', 'queue-1');
    expect(useChatQueueEditStore.getState().drafts[key]).toMatchObject({
      phase: 'unavailable', text: 'preserved after promotion',
    });
    await useChatQueueEditStore.getState().submit('topic-1', 'queue-1');
    expect(edit).not.toHaveBeenCalled();
  });

  it('drops late completions from a previous account or session epoch', async () => {
    const result = deferred<{ entry: AgentTurnQueueEntry; conversation_version: number; replayed: boolean }>();
    vi.spyOn(api, 'editQueuedAgentTurn').mockReturnValue(result.promise);
    const operation = useChatQueueEditStore.getState().submit('topic-1', 'queue-1');
    activate('ptid:actor-2', 2);
    useChatQueueEditStore.getState().teardown();
    await useChatQueueEditStore.getState().bootstrap();
    useChatQueueEditStore.getState().begin({ ...entry, user_input: 'actor two draft' }, 9);
    result.resolve({ entry: { ...entry, revision: 2 }, conversation_version: 4, replayed: false });
    expect(await operation).toBeNull();
    expect(useChatQueueEditStore.getState().drafts[key].text).toBe('actor two draft');
  });

  it('restores offline text after reopening only for its original actor and Station', async () => {
    useChatQueueEditStore.getState().setText('topic-1', 'queue-1', 'offline draft');
    await vi.waitFor(() => expect(storage.write).toHaveBeenCalledWith(
      JSON.stringify(['ptid:actor-1', 'station-1', 'pending-queue-edits']),
      expect.objectContaining({ [key]: expect.objectContaining({ text: 'offline draft' }) }),
    ));
    const edit = vi.spyOn(api, 'editQueuedAgentTurn');
    useChatQueueEditStore.getState().teardown();
    activate('ptid:actor-2', 2);
    await useChatQueueEditStore.getState().bootstrap();
    expect(useChatQueueEditStore.getState().drafts).toEqual({});
    useChatQueueEditStore.getState().teardown();
    activate('ptid:actor-1', 3, 'station-2');
    await useChatQueueEditStore.getState().bootstrap();
    expect(useChatQueueEditStore.getState().drafts).toEqual({});
    useChatQueueEditStore.getState().teardown();
    activate('ptid:actor-1', 4);
    await useChatQueueEditStore.getState().bootstrap();
    expect(useChatQueueEditStore.getState().drafts[key]).toMatchObject({
      text: 'offline draft', phase: 'unsubmitted',
    });
    expect(edit).not.toHaveBeenCalled();
  });

  it('mints a new edit intent only after the failed command text changes', async () => {
    const edit = vi.spyOn(api, 'editQueuedAgentTurn').mockRejectedValue(new Error('offline'));
    await useChatQueueEditStore.getState().submit('topic-1', 'queue-1');
    useChatQueueEditStore.getState().setText('topic-1', 'queue-1', 'new text');
    await useChatQueueEditStore.getState().submit('topic-1', 'queue-1');
    expect(edit.mock.calls[1][0].idempotency_key).not.toBe(edit.mock.calls[0][0].idempotency_key);
    expect(edit.mock.calls[1][0].user_input).toBe('new text');
  });

  it('does not replace an unread draft or dispatch before hydration succeeds', async () => {
    await flushChatQueueEditPersistence();
    const savedKey = JSON.stringify(['ptid:actor-1', 'station-1', 'pending-queue-edits']);
    storage.values.set(savedKey, {
      [queueEditKey('topic-old', 'queue-old')]: {
        conversationId: 'topic-old', entryId: 'queue-old', text: 'saved original',
        entryRevision: 1, conversationVersion: 2, phase: 'unsubmitted',
      },
    });
    useChatQueueEditStore.getState().teardown();
    storage.read.mockRejectedValueOnce(new Error('storage cannot be read'));
    await useChatQueueEditStore.getState().bootstrap();
    const edit = vi.spyOn(api, 'editQueuedAgentTurn');
    useChatQueueEditStore.getState().begin(entry, 3);
    useChatQueueEditStore.getState().setText('topic-1', 'queue-1', 'live text');
    await useChatQueueEditStore.getState().submit('topic-1', 'queue-1');
    await flushChatQueueEditPersistence();
    expect(edit).not.toHaveBeenCalled();
    expect(useChatQueueEditStore.getState().drafts).toEqual({});
    expect(storage.values.get(savedKey)).not.toHaveProperty(key);
    await useChatQueueEditStore.getState().bootstrap();
    expect(useChatQueueEditStore.getState().drafts[queueEditKey('topic-old', 'queue-old')].text).toBe('saved original');
  });

  it('does not resurrect an explicitly discarded edit when hydration finishes late', async () => {
    await flushChatQueueEditPersistence();
    useChatQueueEditStore.setState({ hydrated: false });
    const pending = deferred<void>();
    storage.read.mockReturnValueOnce(pending.promise);
    const hydration = useChatQueueEditStore.getState().bootstrap();
    useChatQueueEditStore.getState().discard('topic-1', 'queue-1');
    pending.resolve();
    await hydration;
    expect(useChatQueueEditStore.getState().drafts[key]).toBeUndefined();
  });

  it('persists the exact retry command before any transport dispatch', async () => {
    await flushChatQueueEditPersistence();
    const write = deferred<void>();
    storage.write.mockReturnValueOnce(write.promise);
    const edit = vi.spyOn(api, 'editQueuedAgentTurn').mockRejectedValue(new Error('offline'));
    const operation = useChatQueueEditStore.getState().submit('topic-1', 'queue-1');
    await vi.waitFor(() => expect(storage.write).toHaveBeenCalled());
    expect(edit).not.toHaveBeenCalled();
    const command = useChatQueueEditStore.getState().drafts[key].command;
    write.resolve();
    await operation;
    expect(edit).toHaveBeenCalledWith(command);
    await flushChatQueueEditPersistence();
    expect(storage.values.get(JSON.stringify(['ptid:actor-1', 'station-1', 'pending-queue-edits'])))
      .toMatchObject({ [key]: { command } });
  });

  it('keeps a failed durable write visible and retries the same unsubmitted intent', async () => {
    await flushChatQueueEditPersistence();
    storage.write.mockRejectedValue(new Error('disk full'));
    const edit = vi.spyOn(api, 'editQueuedAgentTurn').mockRejectedValue(new Error('offline'));
    await useChatQueueEditStore.getState().submit('topic-1', 'queue-1');
    const failed = useChatQueueEditStore.getState().drafts[key];
    expect(edit).not.toHaveBeenCalled();
    expect(failed).toMatchObject({ text: 'original', phase: 'failed', errorKey: 'chat.queue.localSaveFailed' });
    storage.write.mockResolvedValue(undefined);
    await useChatQueueEditStore.getState().submit('topic-1', 'queue-1');
    expect(edit).toHaveBeenCalledWith(failed.command);
  });

  it('never dispatches a persisted command after its session was replaced during the write', async () => {
    await flushChatQueueEditPersistence();
    const write = deferred<void>();
    storage.write.mockReturnValueOnce(write.promise);
    const edit = vi.spyOn(api, 'editQueuedAgentTurn');
    const operation = useChatQueueEditStore.getState().submit('topic-1', 'queue-1');
    activate('ptid:actor-2', 2);
    useChatQueueEditStore.getState().teardown();
    write.resolve();
    expect(await operation).toBeNull();
    expect(edit).not.toHaveBeenCalled();
    await useChatQueueEditStore.getState().bootstrap();
    expect(useChatQueueEditStore.getState().drafts).toEqual({});
  });

  it('does not dispatch a command that the durable draft format would omit', async () => {
    const edit = vi.spyOn(api, 'editQueuedAgentTurn');
    const text = 'large edit '.repeat(2000);
    useChatQueueEditStore.getState().setText('topic-1', 'queue-1', text);
    await useChatQueueEditStore.getState().submit('topic-1', 'queue-1');
    expect(edit).not.toHaveBeenCalled();
    expect(useChatQueueEditStore.getState().drafts[key]).toMatchObject({
      text, phase: 'failed', errorKey: 'chat.queue.draftStorageLimit',
    });
  });
});
