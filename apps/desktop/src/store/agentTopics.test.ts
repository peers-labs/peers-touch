import { beforeEach, describe, expect, it, vi } from 'vitest';

const listAgentSessions = vi.hoisted(() => vi.fn());
const getAgentConversation = vi.hoisted(() => vi.fn());
const updateAgentConversation = vi.hoisted(() => vi.fn());
const pinAgentConversation = vi.hoisted(() => vi.fn());
const deleteSessions = vi.hoisted(() => vi.fn());
const renameSession = vi.hoisted(() => vi.fn());
const identity = vi.hoisted(() => ({ sessionEpoch: 1 }));
vi.mock('./session', () => ({ useSessionStore: { getState: () => identity } }));

vi.mock('../services/desktop_api', () => ({
  api: { getAgentConversation, updateAgentConversation, pinAgentConversation },
}));

vi.mock('../services/chat-service', () => ({
  chatService: {
    listAgentSessions,
    deleteSessions,
    renameSession,
    projectConversation: (conversation: Record<string, unknown>) => ({
      ...acceptedTopic, key: conversation.conversation_id, id: conversation.conversation_id,
      version: conversation.version, pinned: (conversation.meta as Record<string, string>).pinned === 'true',
    }),
  },
}));

vi.mock('../i18n/index', () => ({
  resolveI18nValue: (value: string) => value,
}));

vi.mock('./agent', () => ({
  useAgentStore: {
    getState: () => ({ agents: [], selectedAgent: '' }),
  },
}));

vi.mock('../utils/logger', () => ({
  log: {
    error: vi.fn(),
    info: vi.fn(),
  },
}));

import { useAgentTopicStore } from './agentTopics';

const acceptedTopic = {
  id: 'topic',
  key: 'topic',
  agent_name: 'agent-1',
  title: 'Accepted topic',
  message_count: 1,
  created_at: '2026-09-28T00:00:00.000Z',
  updated_at: '2026-09-28T00:00:00.000Z',
  version: 4,
  titleState: 'manual' as const,
};

describe('agentTopics authoritative load failure', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    identity.sessionEpoch = 1;
    updateAgentConversation.mockImplementation(async (input) => ({
      version: input.expected_version + 1,
      updated_at: '2026-12-02T00:00:00.000Z',
      model_name: input.model_name,
      provider_id: input.provider_id,
    }));
    useAgentTopicStore.getState().resetProjection();
    useAgentTopicStore.setState({
      topicsByAgentId: { 'agent-1': [acceptedTopic] },
    });
  });

  it('retains accepted Topic rows and array on an unchanged background read', async () => {
    listAgentSessions.mockResolvedValue([structuredClone(acceptedTopic)]);
    const accepted = await useAgentTopicStore.getState().loadTopicsForAgent('agent-1', 'bootstrap');
    const reloaded = await useAgentTopicStore.getState().loadTopicsForAgent('agent-1', 'periodic');
    expect(reloaded).toBe(accepted);
    expect(reloaded[0]).toBe(accepted[0]);
  });

  it('shows loading only for the first projection and keeps it idle on background refresh', async () => {
    listAgentSessions.mockResolvedValue([structuredClone(acceptedTopic)]);
    await useAgentTopicStore.getState().loadTopicsForAgent('agent-1', 'bootstrap');
    expect(useAgentTopicStore.getState().loadingAgentIds['agent-1']).toBe(false);

    let resolveRefresh!: (value: typeof acceptedTopic[]) => void;
    listAgentSessions.mockReturnValueOnce(new Promise((resolve) => {
      resolveRefresh = resolve;
    }));
    const refresh = useAgentTopicStore.getState().loadTopicsForAgent('agent-1', 'periodic');
    // The in-flight background refetch must not flip the established rail into
    // its loading surface (which inserts an in-flow status row and shifts rows).
    expect(useAgentTopicStore.getState().loadingAgentIds['agent-1']).not.toBe(true);
    resolveRefresh([structuredClone(acceptedTopic)]);
    await refresh;
    expect(useAgentTopicStore.getState().loadingAgentIds['agent-1']).not.toBe(true);
  });

  it('marks a never-loaded Agent as loading while its first read is pending', async () => {
    let resolveFirst!: (value: typeof acceptedTopic[]) => void;
    listAgentSessions.mockReturnValueOnce(new Promise((resolve) => {
      resolveFirst = resolve;
    }));
    const first = useAgentTopicStore.getState().loadTopicsForAgent('agent-fresh', 'bootstrap');
    expect(useAgentTopicStore.getState().loadingAgentIds['agent-fresh']).toBe(true);
    resolveFirst([]);
    await first;
    expect(useAgentTopicStore.getState().loadingAgentIds['agent-fresh']).toBe(false);
  });

  it('rolls back only its unchanged title after failure and preserves another topic update', async () => {
    let fail!: (error: Error) => void;
    renameSession.mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }));
    const pending = useAgentTopicStore.getState().renameTopic('topic', 'New title');
    const rejected = expect(pending).rejects.toThrow('original version conflict');
    useAgentTopicStore.getState().upsertTopics('other', [{ ...acceptedTopic, key: 'other', id: 'other' }]);
    fail(new Error('original version conflict'));
    await rejected;
    expect(useAgentTopicStore.getState().topicsByAgentId['agent-1'][0].title).toBe(acceptedTopic.title);
    expect(useAgentTopicStore.getState().topicsByAgentId.other[0].key).toBe('other');
  });

  it('does not roll a failed old rename into a replacement account projection', async () => {
    let fail!: (error: Error) => void;
    renameSession.mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }));
    const pending = useAgentTopicStore.getState().renameTopic('topic', 'Old title');
    const rejected = expect(pending).rejects.toThrow('original version conflict');
    identity.sessionEpoch++;
    useAgentTopicStore.getState().resetProjection();
    useAgentTopicStore.getState().upsertTopics('agent-1', [{ ...acceptedTopic, title: 'Replacement' }]);
    fail(new Error('original version conflict'));
    await rejected;
    expect(useAgentTopicStore.getState().topicsByAgentId['agent-1'][0].title).toBe('Replacement');
  });

  it('retains a newer original projection when an older pin receipt arrives', async () => {
    getAgentConversation.mockResolvedValueOnce({
      conversation_id: 'topic', agent_id: 'agent-1', ptid: 'alice', version: 4,
    });
    let accept!: (value: unknown) => void;
    pinAgentConversation.mockReturnValueOnce(new Promise(resolve => { accept = resolve; }));
    const pending = useAgentTopicStore.getState().pinTopic('topic', true);
    await vi.waitFor(() => expect(pinAgentConversation).toHaveBeenCalledOnce());
    useAgentTopicStore.getState().upsertTopics('agent-1', [{ ...acceptedTopic, version: 6, title: 'Newer title', pinned: false }]);
    accept({ conversation_id: 'topic', agent_id: 'agent-1', ptid: 'alice', version: 5, meta: { pinned: 'true' } });
    await pending;
    expect(useAgentTopicStore.getState().topicsByAgentId['agent-1'][0]).toMatchObject({
      version: 6, title: 'Newer title', pinned: false,
    });
    expect(pinAgentConversation).toHaveBeenCalledWith('topic', 4, true);
    expect(updateAgentConversation).not.toHaveBeenCalled();
  });

  it('preserves unrelated updates and exposes an original placement failure', async () => {
    getAgentConversation.mockResolvedValueOnce({
      conversation_id: 'topic', agent_id: 'agent-1', ptid: 'alice', version: 4,
    });
    let fail!: (error: Error) => void;
    pinAgentConversation.mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }));
    const pending = useAgentTopicStore.getState().pinTopic('topic', true);
    await vi.waitFor(() => expect(pinAgentConversation).toHaveBeenCalledOnce());
    useAgentTopicStore.getState().upsertTopics('other', [{ ...acceptedTopic, key: 'other', id: 'other', agent_name: 'other' }]);
    fail(new Error('original version conflict'));
    await expect(pending).rejects.toThrow('original version conflict');
    expect(useAgentTopicStore.getState().topicsByAgentId.other[0].key).toBe('other');
    expect(useAgentTopicStore.getState().topicsByAgentId['agent-1'][0].pinned).toBeUndefined();
    expect(useAgentTopicStore.getState().lastError).toBe('original version conflict');
  });

  it('does not publish a receipt after the account epoch changes', async () => {
    getAgentConversation.mockResolvedValueOnce({
      conversation_id: 'topic', agent_id: 'agent-1', ptid: 'alice', version: 4,
    });
    let accept!: (value: unknown) => void;
    pinAgentConversation.mockReturnValueOnce(new Promise(resolve => { accept = resolve; }));
    const pending = useAgentTopicStore.getState().pinTopic('topic', true);
    await vi.waitFor(() => expect(pinAgentConversation).toHaveBeenCalledOnce());
    identity.sessionEpoch++;
    useAgentTopicStore.getState().resetProjection();
    accept({ conversation_id: 'topic', agent_id: 'agent-1', ptid: 'alice', version: 5, meta: { pinned: 'true' } });
    await pending;
    expect(useAgentTopicStore.getState().topicsByAgentId).toEqual({});
  });

  it('preserves all topics on batch rejection and preserves concurrent unrelated changes', async () => {
    let reject!: (error: Error) => void;
    deleteSessions.mockReturnValueOnce(new Promise((_, fail) => { reject = fail; }));
    const pending = useAgentTopicStore.getState().deleteTopics([acceptedTopic.key, 'second']);
    useAgentTopicStore.getState().upsertTopics('other', [{
      ...acceptedTopic, id: 'unrelated', key: 'unrelated', agent_name: 'other',
    }]);
    reject(new Error('active dependency'));
    await expect(pending).rejects.toThrow('active dependency');
    expect(useAgentTopicStore.getState().topicsByAgentId['agent-1']).toHaveLength(1);
    expect(useAgentTopicStore.getState().topicsByAgentId.other[0].key).toBe('unrelated');
    expect(deleteSessions).toHaveBeenCalledOnce();
    expect(deleteSessions).toHaveBeenCalledWith([acceptedTopic.key, 'second']);
  });

  it('removes selected topics only after one successful batch command', async () => {
    deleteSessions.mockResolvedValueOnce({ ok: true });
    await useAgentTopicStore.getState().deleteTopics([acceptedTopic.key]);
    expect(useAgentTopicStore.getState().topicsByAgentId['agent-1']).toHaveLength(0);
  });

  it('does not resurrect deleted Agent topics when an older load completes', async () => {
    let accept!: (value: typeof acceptedTopic[]) => void;
    listAgentSessions.mockReturnValueOnce(new Promise((resolve) => { accept = resolve; }));
    const pending = useAgentTopicStore.getState().loadTopicsForAgent('agent-1', 'deletion-race');
    await vi.waitFor(() => expect(listAgentSessions).toHaveBeenCalledOnce());
    useAgentTopicStore.setState({
      loadErrorsByAgentId: { 'agent-1': {
        message: 'previous failure', reason: 'test', failedAt: '', retryable: true,
      } },
      generatingTitleKeys: { topic: true },
      titleHistoryByKey: { topic: {
        previousTitle: '', generatedTitle: 'old title', generatedAt: '',
      } },
    });
    useAgentTopicStore.getState().discardAgentProjection('agent-1');
    accept([acceptedTopic]);
    await expect(pending).resolves.toEqual([]);
    const state = useAgentTopicStore.getState();
    expect(state.topicsByAgentId['agent-1']).toBeUndefined();
    expect(state.loadingAgentIds['agent-1']).toBeUndefined();
    expect(state.loadErrorsByAgentId['agent-1']).toBeUndefined();
    expect(state.generatingTitleKeys.topic).toBeUndefined();
    expect(state.titleHistoryByKey.topic).toBeUndefined();
    expect(state.activeAgentId).toBe('');
  });

  it('preserves accepted topics and exposes a retryable per-Agent error', async () => {
    const unavailableError = new Error('station unavailable');
    listAgentSessions.mockRejectedValueOnce(unavailableError);

    await expect(
      useAgentTopicStore.getState().loadTopicsForAgent('agent-1', 'test'),
    ).rejects.toThrow('station unavailable');

    expect(useAgentTopicStore.getState().topicsByAgentId['agent-1']).toEqual([
      acceptedTopic,
    ]);
    expect(useAgentTopicStore.getState().loadErrorsByAgentId['agent-1'])
      .toMatchObject({
        message: 'station unavailable',
        reason: 'test',
        retryable: true,
      });
  });

  it('commits a composite Topic override without writing an Agent profile', async () => {
    getAgentConversation.mockResolvedValueOnce({ version: 4 });
    await useAgentTopicStore.getState().setTopicModel('topic', 'default', 'cli-two');
    expect(updateAgentConversation).toHaveBeenCalledWith({
      conversation_id: 'topic', expected_version: 4,
      model_name: 'default', provider_id: 'cli-two',
    });
    expect(useAgentTopicStore.getState().getTopicsForAgent('agent-1')[0])
      .toMatchObject({
        model_override: 'default', provider_override: 'cli-two',
        version: 5, updated_at: '2026-12-02T00:00:00.000Z', title: acceptedTopic.title,
      });
  });

  it('preserves the accepted override when authority rejects a mutation', async () => {
    useAgentTopicStore.setState({
      topicsByAgentId: { 'agent-1': [{
        ...acceptedTopic, model_override: 'default', provider_override: 'cli-one',
      }] },
    });
    getAgentConversation.mockResolvedValueOnce({ version: 4 });
    updateAgentConversation.mockRejectedValueOnce(new Error('version conflict'));
    await expect(useAgentTopicStore.getState().setTopicModel('topic', 'default', 'cli-two'))
      .rejects.toThrow('version conflict');
    expect(useAgentTopicStore.getState().getTopicsForAgent('agent-1')[0])
      .toMatchObject({ model_override: 'default', provider_override: 'cli-one' });
  });

  it('rejects incomplete identities before accessing authority', async () => {
    await expect(useAgentTopicStore.getState().setTopicModel('topic', 'default', ''))
      .rejects.toThrow('both Provider and model');
    expect(getAgentConversation).not.toHaveBeenCalled();
  });

  it('rejects a vanished Topic before mutating Station', async () => {
    await expect(useAgentTopicStore.getState().setTopicModel('missing', 'default', 'cli-one'))
      .rejects.toThrow('no longer available');
    expect(getAgentConversation).not.toHaveBeenCalled();
  });

  it('keeps concurrent changes to one Topic behind the same authority mutation', async () => {
    let accept!: (value: object) => void;
    getAgentConversation.mockResolvedValueOnce({ version: 4 });
    updateAgentConversation.mockReturnValueOnce(new Promise((resolve) => { accept = resolve; }));
    const first = useAgentTopicStore.getState().setTopicModel('topic', 'default', 'cli-one');
    await vi.waitFor(() => expect(updateAgentConversation).toHaveBeenCalledTimes(1));
    await expect(useAgentTopicStore.getState().setTopicModel('topic', 'default', 'cli-two'))
      .rejects.toThrow('already being saved');
    accept({ version: 5, model_name: 'default', provider_id: 'cli-one', updated_at: acceptedTopic.updated_at });
    await first;
    expect(useAgentTopicStore.getState().getTopicsForAgent('agent-1')[0])
      .toMatchObject({ model_override: 'default', provider_override: 'cli-one' });
  });

  it('clears both override fields with the original Conversation CAS', async () => {
    getAgentConversation.mockResolvedValueOnce({ version: 5 });
    await useAgentTopicStore.getState().setTopicModel('topic', '', '');
    expect(updateAgentConversation).toHaveBeenCalledWith({
      conversation_id: 'topic', expected_version: 5, model_name: '', provider_id: '',
    });
    expect(useAgentTopicStore.getState().getTopicsForAgent('agent-1')[0])
      .toMatchObject({ model_override: undefined, provider_override: undefined });
  });

  it('does not send a model mutation after account teardown while reading its CAS version', async () => {
    let accept!: (value: object) => void;
    getAgentConversation.mockReturnValueOnce(new Promise((resolve) => { accept = resolve; }));
    const pending = useAgentTopicStore.getState().setTopicModel('topic', 'shared', 'a');
    identity.sessionEpoch += 1;
    accept({ version: 5 });
    await pending;
    expect(updateAgentConversation).not.toHaveBeenCalled();
    expect(useAgentTopicStore.getState().getTopicsForAgent('agent-1')[0]).toEqual(acceptedTopic);
  });

  it('rejects an old reply after reset without retiring the new same-Topic mutation', async () => {
    let oldAccept!: (value: object) => void;
    let newAccept!: (value: object) => void;
    getAgentConversation.mockResolvedValue({ version: 5 });
    updateAgentConversation.mockReturnValueOnce(new Promise((resolve) => { oldAccept = resolve; }));
    const old = useAgentTopicStore.getState().setTopicModel('topic', 'shared', 'a');
    await vi.waitFor(() => expect(updateAgentConversation).toHaveBeenCalledOnce());
    useAgentTopicStore.getState().resetProjection();
    useAgentTopicStore.setState({ topicsByAgentId: { 'agent-1': [acceptedTopic] } });
    updateAgentConversation.mockReturnValueOnce(new Promise((resolve) => { newAccept = resolve; }));
    const current = useAgentTopicStore.getState().setTopicModel('topic', 'shared', 'b');
    await vi.waitFor(() => expect(updateAgentConversation).toHaveBeenCalledTimes(2));
    oldAccept({});
    await old;
    await expect(useAgentTopicStore.getState().setTopicModel('topic', 'shared', 'a'))
      .rejects.toThrow('already being saved');
    newAccept({ version: 6, model_name: 'shared', provider_id: 'b', updated_at: acceptedTopic.updated_at });
    await current;
    expect(useAgentTopicStore.getState().getTopicsForAgent('agent-1')[0])
      .toMatchObject({ model_override: 'shared', provider_override: 'b' });
  });

  it('preserves a newer authoritative Topic when a model-save reply arrives late', async () => {
    let accept!: (value: object) => void;
    getAgentConversation.mockResolvedValueOnce({ version: 4 });
    updateAgentConversation.mockReturnValueOnce(new Promise((resolve) => { accept = resolve; }));
    const pending = useAgentTopicStore.getState().setTopicModel('topic', 'old', 'a');
    await vi.waitFor(() => expect(updateAgentConversation).toHaveBeenCalledOnce());
    const newer = { ...acceptedTopic, version: 6, model_override: 'new', provider_override: 'b' };
    useAgentTopicStore.getState().upsertTopics('agent-1', [newer]);
    accept({ version: 5, model_name: 'old', provider_id: 'a', updated_at: acceptedTopic.updated_at });
    await pending;
    expect(useAgentTopicStore.getState().getTopicsForAgent('agent-1')[0]).toMatchObject(newer);
  });

  it('does not publish a successful model-save reply into a replacement account', async () => {
    let accept!: (value: object) => void;
    getAgentConversation.mockResolvedValueOnce({ version: 4 });
    updateAgentConversation.mockReturnValueOnce(new Promise((resolve) => { accept = resolve; }));
    const pending = useAgentTopicStore.getState().setTopicModel('topic', 'old', 'a');
    await vi.waitFor(() => expect(updateAgentConversation).toHaveBeenCalledOnce());
    identity.sessionEpoch += 1;
    accept({ version: 5, model_name: 'old', provider_id: 'a', updated_at: acceptedTopic.updated_at });
    await pending;
    expect(useAgentTopicStore.getState().getTopicsForAgent('agent-1')[0]).toEqual(acceptedTopic);
  });
});
