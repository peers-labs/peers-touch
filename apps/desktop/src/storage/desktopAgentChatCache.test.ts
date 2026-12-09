// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createClientStorageKernel, type PlatformStorageAdapter } from '@peers-touch/client-storage';
import { createAgentChatCache, type CachedAgentMessage, type CachedAgentConversation, type CachedAgentTurnEvent, type AgentMessageWindowCursor } from '@peers-touch/client-chat-core';
const identity = vi.hoisted(() => ({
  authenticated: true, sessionEpoch: 1, stationPeerId: 'station', currentUser: { actorPtid: 'alice' },
}));
const listMessages = vi.hoisted(() => vi.fn());
vi.mock('../store/session', () => ({ useSessionStore: { getState: () => identity } }));
vi.mock('../services/desktop_api', () => ({
  api: { listAgentConversations: vi.fn(async () => []), listAgentConversationMessages: listMessages },
}));
import { getDesktopAgentChatCache } from './desktopAgentChatCache';

const last = <T>(items: readonly T[]): T | undefined => items[items.length - 1];

function fixture() {
  const stored = new Map<string, string>();
  const adapter: PlatformStorageAdapter = {
    getItem: async key => stored.get(key) ?? null,
    setItem: async (key, value) => { stored.set(key, value); },
    removeItem: async key => { stored.delete(key); },
  };
  const kernel = createClientStorageKernel({ adapter,
    scope: { app: 'desktop', station: 'station', actor: 'alice', device: 'desktop', session: 'session' } });
  const all: CachedAgentMessage[] = Array.from({ length: 1000 }, (_, index) => ({
    messageId: `original-${index + 1}`, conversationId: 'topic',
    role: 'user', content: String(index + 1), seq: index + 1, createdAt: '', updatedAt: '',
  }));
  const full = vi.fn(async (_conversation: string, after: number) => {
    const eligible = all.filter(message => message.seq > after);
    const messages = eligible.slice(0, 200);
    return { messages, nextCursor: last(messages)?.seq, hasMore: eligible.length > messages.length };
  });
  const page = vi.fn(async (_conversation: string, input: { beforeSeq?: number; afterSeq?: number; limit: number }) => {
    const eligible = all.filter(message => (!input.beforeSeq || message.seq < input.beforeSeq)
      && (!input.afterSeq || message.seq > input.afterSeq));
    const messages = input.afterSeq ? eligible.slice(0, input.limit) : eligible.slice(-input.limit);
    return { messages, hasMore: eligible.length > messages.length,
      nextCursor: input.afterSeq ? last(messages)?.seq : messages[0]?.seq };
  });
  const createCache = () => createAgentChatCache({
    conversationRepo: kernel.repository<Record<string, CachedAgentConversation>>('agent.conversation'),
    messageRepo: kernel.repository<Record<string, CachedAgentMessage[]>>('agent.message'),
    turnEventRepo: kernel.repository<Record<string, CachedAgentTurnEvent[]>>('agent.turn-event'),
    cursorRepo: kernel.repository<number>('agent.cursor'),
    fetcher: { listConversations: async () => ({ conversations: [] }), listMessages: full },
    messageWindow: { navigationOnly: true, pageSize: 100,
      cursorRepo: kernel.repository<AgentMessageWindowCursor>('agent.cursor'), listPage: page },
  });
  return { cache: createCache(), createCache, full, page };
}

describe('Desktop exact-message window at the original cache owner', () => {
  it('preserves full request history and locates cold history with one bounded page', async () => {
    const { cache, full, page } = fixture();
    expect(await cache.refreshConversation('topic')).toHaveLength(1000);
    expect(full).toHaveBeenCalledTimes(5);
    const found = await cache.locateMessageWindow!('topic', 'original-450', 450);
    expect(found.messages).toHaveLength(100);
    expect(last(found.messages)?.messageId).toBe('original-450');
    expect(page).toHaveBeenCalledExactlyOnceWith('topic', { beforeSeq: 451, afterSeq: undefined, limit: 100 });
    expect(await cache.restoreFullConversation!('topic')).toHaveLength(1000);
    expect(full).toHaveBeenCalledTimes(10);
  });

  it('retains a reopened historical window across refresh and new tail traffic', async () => {
    const { cache, createCache, full, page } = fixture();
    await cache.locateMessageWindow!('topic', 'original-450', 450);
    const reopened = createCache();
    expect(last(await reopened.getMessages('topic'))?.messageId).toBe('original-450');
    await reopened.upsertMessage({ messageId: 'new-tail', conversationId: 'topic', role: 'assistant',
      content: 'Later reply', seq: 1001, createdAt: '', updatedAt: '' });
    expect(last(await reopened.getMessages('topic'))?.messageId).toBe('original-450');
    await reopened.syncConversation('topic');
    expect(page).toHaveBeenLastCalledWith('topic', { beforeSeq: 451, afterSeq: undefined, limit: 100 });
    expect(full).not.toHaveBeenCalled();
  });

  it('rejects a mismatched exact ID without replacing an accepted window', async () => {
    const { cache } = fixture();
    await cache.locateMessageWindow!('topic', 'original-450', 450);
    await expect(cache.locateMessageWindow!('topic', 'original-449', 450)).rejects.toThrow('messageLocatorUnavailable');
    expect(last(await cache.getMessages('topic'))?.messageId).toBe('original-450');
  });

  it('keeps the accepted cache when original-owner requalification fails', async () => {
    const { cache } = fixture();
    await cache.locateMessageWindow!('topic', 'original-450', 450);
    await expect(cache.locateMessageWindow!('topic', 'original-650', 650,
      async () => { throw new Error('original resource changed'); })).rejects.toThrow('original resource changed');
    expect(last(await cache.getMessages('topic'))?.messageId).toBe('original-450');
  });
});

describe('Original Desktop cache Session boundary', () => {
  beforeEach(() => {
    localStorage.clear();
    identity.authenticated = true;
    identity.sessionEpoch++;
    identity.stationPeerId = `station-${identity.sessionEpoch}`;
    identity.currentUser = { actorPtid: 'alice' };
    listMessages.mockReset();
  });
  it('keeps original bytes by Actor and Station after re-opening without reading unscoped history', async () => {
    const cache = getDesktopAgentChatCache();
    const message: CachedAgentMessage = { messageId: 'original', conversationId: 'topic',
      role: 'user', content: 'Alice history', seq: 1, createdAt: '', updatedAt: '' };
    await cache.upsertMessage(message);
    expect(await cache.getMessages('topic')).toEqual([message]);
    identity.currentUser = { actorPtid: 'bob' };
    identity.sessionEpoch++;
    expect(await cache.getMessages('topic')).toEqual([]);
    identity.currentUser = { actorPtid: 'alice' };
    identity.sessionEpoch++;
    expect(await getDesktopAgentChatCache().getMessages('topic')).toEqual([message]);
    identity.stationPeerId = 'other-station';
    identity.sessionEpoch++;
    expect(await cache.getMessages('topic')).toEqual([]);
    identity.authenticated = false;
    await expect(cache.getMessages('topic')).rejects.toThrow('resourceUnavailable');
  });
  it('rejects an old scope page before publishing its bytes into another account', async () => {
    let accept!: (value: unknown) => void;
    listMessages.mockReturnValueOnce(new Promise(resolve => { accept = resolve; }));
    const cache = getDesktopAgentChatCache();
    const reading = cache.refreshConversation('topic');
    const rejected = expect(reading).rejects.toThrow('resourceUnavailable');
    await vi.waitFor(() => expect(listMessages).toHaveBeenCalledOnce());
    identity.currentUser = { actorPtid: 'bob' };
    identity.sessionEpoch++;
    accept({ messages: [{ message_id: 'old', conversation_id: 'topic', role: 'user',
      status: 'complete', content: 'Old account bytes', seq: 1, created_at: '', updated_at: '' }], has_more: false });
    await rejected;
    expect(await cache.getMessages('topic')).toEqual([]);
  });
});
