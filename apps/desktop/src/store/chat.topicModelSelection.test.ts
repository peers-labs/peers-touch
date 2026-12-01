import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { agentService } from '../services/agent-service';
import type { AgentAttachmentRefInput } from '../services/desktop_api';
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

describe('Topic send model identity and submitted composer scope', () => {
  beforeEach(() => {
    useChatStore.getState().reset();
    useAgentTopicStore.getState().resetProjection();
    useChatStore.setState({ currentSessionKey: 'topic' });
    useAgentStore.setState({
      selectedAgent: 'assistant', agents: [{ id: 'agent', name: 'assistant' } as never],
      defaultProviderId: 'a', defaultModel: 'shared',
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
