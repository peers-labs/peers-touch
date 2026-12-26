import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { agentService } from '../services/agent-service';
import { api, type AgentAttachmentRefInput } from '../services/desktop_api';
import { useAgentStore } from './agent';
import { useAgentTopicStore } from './agentTopics';
import { createAgentDraftKey } from './agentDraft';
import { useChatStore } from './chat';
import { useSessionStore } from './session';

const topic = { id: 'topic', key: 'topic', agent_name: 'assistant', title: '', message_count: 0,
  titleState: 'untitled' as const, created_at: '', updated_at: '' };
const ref = (id: string): AgentAttachmentRefInput => ({
  attachment_id: id, object_ref: `oss://${id}`, filename: id, mime_type: 'text/plain',
  size_bytes: 4, checksum: id, authorization_scope: 'conversation', expires_at: '',
  extracted_content_ref: '',
});

function transport() {
  return vi.spyOn(agentService, 'streamTurn').mockImplementation(() => Object.assign(new AbortController(), {
    streamId: 'stream', streamGeneration: 1, disconnectTransport: async () => undefined,
  }) as never);
}

function delayedModelSave() {
  let read!: (value: Awaited<ReturnType<typeof api.getAgentConversation>>) => void;
  vi.spyOn(api, 'getAgentConversation').mockReturnValueOnce(new Promise((resolve) => { read = resolve; }));
  const update = vi.spyOn(api, 'updateAgentConversation').mockResolvedValue({
    version: 5, model_name: 'shared', provider_id: 'b', updated_at: '2026-12-05T00:00:00Z',
  } as never);
  const save = useAgentTopicStore.getState().setTopicModel('topic', 'shared', 'b');
  return { save, update, accept: () => read({ version: 4 } as never) };
}

describe('Topic send model identity and submitted composer scope', () => {
  beforeEach(() => {
    useChatStore.getState().reset();
    useAgentTopicStore.getState().resetProjection();
    useChatStore.setState({ currentSessionKey: 'topic' });
    useAgentStore.setState({
      selectedAgent: 'assistant', agents: [{ id: 'agent', name: 'assistant' } as never],
      defaultProviderId: 'a', defaultModel: 'shared',
      defaultExecutionSelection: undefined,
      availableModels: ['a', 'b'].map((provider_id) => ({
        id: 'shared', provider_id, enabled: true,
      })) as never,
    });
    useAgentTopicStore.setState({ topicsByAgentId: { agent: [topic] } });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    useChatStore.getState().reset();
    useAgentTopicStore.getState().resetProjection();
  });

  it('sends no override for inherited Topics and drafts, but sends an exact explicit tuple', () => {
    const stream = transport();
    useChatStore.getState().sendMessage('inherited');
    expect(stream.mock.calls[0][0]).toMatchObject({ provider: undefined, model: undefined });
    useAgentTopicStore.setState({
      topicsByAgentId: { agent: [{ ...topic, provider_override: 'b', model_override: 'shared' }] },
    });
    useChatStore.getState().sendMessage('explicit');
    expect(stream.mock.calls[1][0]).toMatchObject({ provider: 'b', model: 'shared' });
    useChatStore.setState({ currentSessionKey: createAgentDraftKey('agent', 'new') });
    useChatStore.getState().sendMessage('draft');
    expect(stream.mock.calls[2][0]).toMatchObject({ provider: undefined, model: undefined });
  });

  it('pins the first enabled catalog model when the account default is unset', () => {
    const stream = transport();
    useAgentStore.setState({ defaultProviderId: '', defaultModel: '' });

    useChatStore.getState().sendMessage('fallback');

    expect(stream.mock.calls[0][0]).toMatchObject({ provider: 'a', model: 'shared' });
  });

  it('sends the selected immutable CLI reference without its display tuple', () => {
    const execution = { kind: 2, record_id: 'original-cli', model_id: '', target_id: 'default' };
    const stream = transport();
    useAgentStore.setState({
      availableModels: [{ id: '', provider_id: 'cli-renamed', enabled: true,
        execution_selection: execution }] as never,
    });
    useAgentTopicStore.setState({ topicsByAgentId: { agent: [
      { ...topic, provider_override: 'old-name', execution_selection: execution },
    ] } });
    useChatStore.getState().sendMessage('native task');
    expect(stream.mock.calls[0][0]).toMatchObject({
      execution_selection: execution, provider: undefined, model: undefined,
    });
    useAgentStore.setState({
      availableModels: [{ id: '', provider_id: 'old-name', enabled: true,
        execution_selection: { ...execution, record_id: 'replacement-cli' } }] as never,
    });
    expect(useChatStore.getState().sendMessage('replacement')).toBe(false);
    expect(stream).toHaveBeenCalledOnce();
  });

  it('waits for the original Topic CAS before dispatching the selected CLI once', async () => {
    const a = { kind: 2, record_id: 'cli-a', model_id: '', target_id: 'default' };
    const b = { ...a, record_id: 'cli-b' };
    const stream = transport();
    let read!: (value: Awaited<ReturnType<typeof api.getAgentConversation>>) => void;
    let accept!: (value: Awaited<ReturnType<typeof api.updateAgentConversation>>) => void;
    vi.spyOn(api, 'getAgentConversation').mockReturnValueOnce(new Promise((resolve) => { read = resolve; }));
    const update = vi.spyOn(api, 'updateAgentConversation')
      .mockReturnValueOnce(new Promise((resolve) => { accept = resolve; }));
    useAgentStore.setState({ availableModels: [
      { id: '', provider_id: 'a', enabled: true, execution_selection: a },
      { id: '', provider_id: 'b', enabled: true, execution_selection: b },
    ] as never });
    useAgentTopicStore.setState({ topicsByAgentId: { agent: [
      { ...topic, provider_override: 'a', execution_selection: a },
    ] } });
    const save = useAgentTopicStore.getState().setTopicModel('topic', '', 'b', b);
    expect(useChatStore.getState().sendMessage('selected B', [], {
      clientIdempotencyKey: 'original-send',
    })).toBe(true);
    expect(useChatStore.getState().sendMessage('selected B')).toBe(false);
    expect(stream).not.toHaveBeenCalled();
    read({ version: 4 } as never);
    await vi.waitFor(() => expect(update).toHaveBeenCalledOnce());
    expect(stream).not.toHaveBeenCalled();
    accept({ version: 5, provider_id: 'b', execution_selection: b,
      updated_at: '2026-12-05T00:00:00Z' } as never);
    await save;
    await vi.waitFor(() => expect(stream).toHaveBeenCalledOnce());
    expect(stream.mock.calls[0][0]).toMatchObject({
      conversation_id: 'topic', agent_id: 'agent', user_input: 'selected B',
      execution_selection: b, provider: undefined, model: undefined,
      client_idempotency_key: 'original-send',
    });
  });

  it('does not dispatch after a failed model save and retains the submitted draft for retry', async () => {
    const stream = transport();
    const rejected = vi.fn();
    let reject!: (reason: Error) => void;
    vi.spyOn(api, 'getAgentConversation')
      .mockReturnValueOnce(new Promise((_, fail) => { reject = fail; }));
    const save = useAgentTopicStore.getState().setTopicModel('topic', 'shared', 'b');
    const failed = expect(save).rejects.toThrow('version conflict');
    useChatStore.getState().setComposerDraft('topic', 'original');
    useChatStore.getState().setComposerAttachments('topic', [ref('original')]);
    expect(useChatStore.getState().sendMessage('original', [], { onRejected: rejected })).toBe(true);
    expect(stream).not.toHaveBeenCalled();
    reject(new Error('version conflict'));
    await failed;
    await vi.waitFor(() => expect(rejected).toHaveBeenCalledOnce());
    expect(stream).not.toHaveBeenCalled();
    expect(useChatStore.getState()).toMatchObject({
      messages: [], composerDrafts: { topic: 'original' },
      composerAttachments: { topic: [ref('original')] },
    });
    expect(useChatStore.getState().sendMessage('original')).toBe(true);
    expect(stream).toHaveBeenCalledOnce();
  });

  it('retains the submitted Topic, revision and attachments across edits and a Topic switch while saving', async () => {
    const stream = transport();
    const { save, accept } = delayedModelSave();
    const accepted = vi.fn();
    useChatStore.getState().setComposerDraft('topic', 'original');
    useChatStore.getState().setComposerAttachments('topic', [ref('original')]);
    const attachments = [{
      cid: 'original', filename: 'original', mime_type: 'text/plain', size: 4,
      attachment: ref('original'),
    }];
    expect(useChatStore.getState().sendMessage('original', attachments, { onAccepted: accepted })).toBe(true);
    attachments.length = 0;
    useChatStore.getState().setComposerDraft('topic', 'later');
    useChatStore.getState().setComposerDraft('topic', 'original');
    useChatStore.getState().setComposerAttachments('topic', [ref('original'), ref('later')]);
    useChatStore.getState().setComposerDraft('other', 'other draft');
    const otherMessages = [{ id: 'other', role: 'user' as const, content: 'other history', timestamp: 1 }];
    useChatStore.setState({ currentSessionKey: 'other', messages: otherMessages });
    accept();
    await save;
    await vi.waitFor(() => expect(stream).toHaveBeenCalledOnce());
    expect(stream.mock.calls[0][0]).toMatchObject({
      conversation_id: 'topic', provider: 'b', model: 'shared',
      user_input: 'original', attachments: [ref('original')],
    });
    expect(useChatStore.getState()).toMatchObject({ currentSessionKey: 'other',
      messages: otherMessages, isStreaming: false });
    stream.mock.calls[0][1]({ event: 'turn_identity', data: { turnId: 'turn', conversationId: 'topic' } });
    expect(accepted).toHaveBeenCalledWith({ sessionKey: 'topic', draftCleared: false });
    expect(useChatStore.getState().composerDrafts).toEqual({ topic: 'original', other: 'other draft' });
    expect(useChatStore.getState().composerAttachments.topic).toEqual([ref('later')]);
    expect(useChatStore.getState().messages).toBe(otherMessages);
  });

  it.each(['reset', 'account', 'topic'])('retires a waiting send without dispatch or callbacks after %s teardown', async (boundary) => {
    const stream = transport();
    const { save, update, accept } = delayedModelSave();
    const accepted = vi.fn();
    const rejected = vi.fn();
    expect(useChatStore.getState().sendMessage('original', [], {
      onAccepted: accepted, onRejected: rejected,
    })).toBe(true);
    const epoch = useSessionStore.getState().sessionEpoch;
    if (boundary === 'reset') useChatStore.getState().reset();
    else if (boundary === 'account') useSessionStore.setState({ sessionEpoch: epoch + 1 });
    else {
      useAgentTopicStore.getState().discardAgentProjection('agent');
      useAgentTopicStore.setState({ topicsByAgentId: { agent: [topic] } });
    }
    useChatStore.getState().setComposerDraft('topic', 'new scope draft');
    accept();
    await save;
    await Promise.resolve();
    expect(stream).not.toHaveBeenCalled();
    expect(accepted).not.toHaveBeenCalled();
    expect(rejected).not.toHaveBeenCalled();
    if (boundary !== 'reset') expect(update).not.toHaveBeenCalled();
    expect(useChatStore.getState().composerDrafts.topic).toBe('new scope draft');
    useSessionStore.setState({ sessionEpoch: epoch });
  });

  it('keeps a waiting new send when Stop cancels only the existing operation', async () => {
    const stream = transport();
    useChatStore.getState().sendMessage('running');
    const existing = useChatStore.getState().operations.topic;
    const { save, accept } = delayedModelSave();
    expect(useChatStore.getState().sendMessage('next')).toBe(true);
    useChatStore.getState().stopStreaming();
    expect(existing.abortController.signal.aborted).toBe(true);
    expect(stream).toHaveBeenCalledOnce();
    accept();
    await save;
    await vi.waitFor(() => expect(stream).toHaveBeenCalledTimes(2));
    expect(stream.mock.calls[1][0]).toMatchObject({ user_input: 'next', provider: 'b' });
    expect(useChatStore.getState().operations.topic.runState).toBe('streaming');
  });

  it('rejects an invalid override before creating optimistic rows and keeps text and attachments', () => {
    const stream = transport();
    const rejected = vi.fn();
    useAgentTopicStore.setState({
      topicsByAgentId: { agent: [{ ...topic, provider_override: 'missing', model_override: 'shared' }] },
    });
    useChatStore.getState().setComposerDraft('topic', 'original');
    useChatStore.getState().setComposerAttachments('topic', [ref('original')]);
    expect(useChatStore.getState().sendMessage('original', [], { onRejected: rejected })).toBe(false);
    expect(stream).not.toHaveBeenCalled();
    expect(rejected).toHaveBeenCalledOnce();
    expect(useChatStore.getState()).toMatchObject({
      messages: [], composerDrafts: { topic: 'original' },
      composerAttachments: { topic: [ref('original')] }, readinessErrorKey: 'chat.model.unavailable.missing',
    });
  });

  it('clears only the submitted Topic when acceptance arrives after a Topic switch', () => {
    const stream = transport();
    const accepted = vi.fn();
    useChatStore.getState().setComposerDraft('topic', 'original');
    useChatStore.getState().setComposerAttachments('topic', [ref('original')]);
    useChatStore.getState().sendMessage('original', [{
      cid: 'original', filename: 'original', mime_type: 'text/plain', size: 4, attachment: ref('original'),
    }], { onAccepted: accepted });
    useChatStore.getState().setComposerDraft('other', 'other draft');
    useChatStore.getState().setComposerAttachments('other', [ref('other')]);
    useChatStore.setState({ currentSessionKey: 'other' });
    stream.mock.calls[0][1]({ event: 'turn_identity', data: { turnId: 'turn', conversationId: 'topic' } });
    expect(useChatStore.getState().composerDrafts).toEqual({ other: 'other draft' });
    expect(useChatStore.getState().composerAttachments).toEqual({ other: [ref('other')] });
    expect(accepted).toHaveBeenCalledWith({ sessionKey: 'topic', draftCleared: true });
  });

  it('keeps later edits even when text returns to its original value, and keeps new attachments', () => {
    const stream = transport();
    useChatStore.getState().setComposerDraft('topic', 'original');
    useChatStore.getState().sendMessage('original', [{
      cid: 'original', filename: 'original', mime_type: 'text/plain', size: 4, attachment: ref('original'),
    }]);
    useChatStore.getState().setComposerDraft('topic', 'later');
    useChatStore.getState().setComposerDraft('topic', 'original');
    useChatStore.getState().setComposerAttachments('topic', [ref('original'), ref('later')]);
    stream.mock.calls[0][1]({ event: 'turn_identity', data: { turnId: 'turn', conversationId: 'topic' } });
    expect(useChatStore.getState().composerDrafts.topic).toBe('original');
    expect(useChatStore.getState().composerAttachments.topic).toEqual([ref('later')]);
  });

  it.each(['reset', 'account'])('ignores every late submission callback after %s teardown', (boundary) => {
    const stream = transport();
    const accepted = vi.fn();
    const rejected = vi.fn();
    useChatStore.getState().setComposerDraft('topic', 'original');
    useChatStore.getState().sendMessage('original', [], { onAccepted: accepted, onRejected: rejected });
    const epoch = useSessionStore.getState().sessionEpoch;
    if (boundary === 'reset') useChatStore.getState().reset();
    else useSessionStore.setState({ sessionEpoch: epoch + 1 });
    useChatStore.getState().setComposerDraft('topic', 'new account draft');
    stream.mock.calls[0][1]({ event: 'conversation_created', data: { conversation_id: 'new-conversation' } });
    stream.mock.calls[0][2]();
    stream.mock.calls[0][3](new Error('late failure') as never);
    expect(accepted).not.toHaveBeenCalled();
    expect(rejected).not.toHaveBeenCalled();
    expect(useChatStore.getState().composerDrafts.topic).toBe('new account draft');
    useSessionStore.setState({ sessionEpoch: epoch });
  });

  it('promotes a draft without erasing text edited before its acceptance', () => {
    const stream = transport();
    const key = createAgentDraftKey('agent', 'promotion');
    useChatStore.setState({ currentSessionKey: key });
    useChatStore.getState().setComposerDraft(key, 'original');
    useChatStore.getState().sendMessage('original');
    useChatStore.getState().setComposerDraft(key, 'later edit');
    stream.mock.calls[0][1]({ event: 'conversation_created', data: { conversation_id: 'promoted' } });
    expect(useChatStore.getState().composerDrafts).toEqual({ promoted: 'later edit' });
    expect(useChatStore.getState().composerDraftRevisions.promoted).toBe(2);
  });
});
