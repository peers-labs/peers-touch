import { create } from '@bufbuild/protobuf';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentChatCache } from '@peers-touch/client-chat-core';
import type { MobileAuthSession } from '../features/auth/authSession';
import { AgentSearchHitSchema, AgentSearchKind, SearchAgentHistoryResponseSchema } from '../gen/proto/domain/agent/agent_search_pb';
import { AgentSchema, ConversationSchema, MessageRole } from '../gen/proto/domain/agent/agent_pb';
import type { AgentGateway } from '../services/gateways/agentGateway';
import { createAgentSearch, type AgentSearchSnapshot } from './agentSearch';

afterEach(() => vi.useRealTimers());
function fixture() {
  vi.useFakeTimers();
  const hit = create(AgentSearchHitSchema, { kind: AgentSearchKind.MESSAGE, agentId: 'a', conversationId: 'c',
    messageId: 'original', turnId: 'turn', messageSeq: 5n, messageRevision: 'revision', role: MessageRole.ASSISTANT });
  const searchHistory = vi.fn(async () => create(SearchAgentHistoryResponseSchema, { hits: [hit], hasMore: true, nextCursor: 'page2' }));
  const resolveSearchHit = vi.fn(async () => ({
    hit, agent: create(AgentSchema, { agentId: 'a' }),
    conversation: create(ConversationSchema, { agentId: 'a', conversationId: 'c', actorPtid: 'alice', status: 'archived' }),
  }));
  let active = true;
  let snapshot: AgentSearchSnapshot | undefined;
  const search = createAgentSearch({
    active: () => ({ gateway: { searchHistory, resolveSearchHit } as unknown as AgentGateway,
      cache: {} as AgentChatCache, session: { actorRef: { ptid: 'alice' } } as MobileAuthSession,
      generation: 1, signal: new AbortController().signal }),
    current: () => active, publish: next => { snapshot = next; },
  });
  return { hit, search, searchHistory, resolveSearchHit, snapshot: () => snapshot!, retire: () => { active = false; } };
}
describe('original global Agent search owner', () => {
  it('debounces original queries and replaces a bounded next page without scanning Topics', async () => {
    const f = fixture();
    f.search.query('n'); f.search.query('needle');
    await vi.advanceTimersByTimeAsync(250);
    expect(f.searchHistory).toHaveBeenCalledTimes(1);
    expect(f.searchHistory).toHaveBeenLastCalledWith({ query: 'needle', cursor: '', limit: 50 }, expect.any(AbortSignal));
    f.searchHistory.mockResolvedValueOnce(create(SearchAgentHistoryResponseSchema, { hits: [] }));
    f.search.next();
    await vi.advanceTimersByTimeAsync(0);
    expect(f.searchHistory).toHaveBeenLastCalledWith({ query: 'needle', cursor: 'page2', limit: 50 }, expect.any(AbortSignal));
    expect(f.snapshot()).toMatchObject({ phase: 'ready', hits: [], nextCursor: '' });
  });
  it('drops late old-query and old-account responses', async () => {
    const f = fixture();
    let finish!: (value: ReturnType<typeof create<typeof SearchAgentHistoryResponseSchema>>) => void;
    f.searchHistory.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    f.search.query('old');
    await vi.advanceTimersByTimeAsync(250);
    f.search.query('new');
    finish(create(SearchAgentHistoryResponseSchema, { hits: [f.hit] }));
    await vi.advanceTimersByTimeAsync(0);
    expect(f.snapshot()).toMatchObject({ query: 'new', hits: [] });
    f.retire();
    await vi.advanceTimersByTimeAsync(250);
    expect(f.snapshot().hits).toEqual([]);
    f.search.reset();
    expect(f.snapshot()).toMatchObject({ query: '', phase: 'idle', hits: [] });
  });
  it('revalidates exact original locator and refuses a foreign conversation', async () => {
    const f = fixture();
    f.search.query('needle'); await vi.advanceTimersByTimeAsync(250);
    expect((await f.search.resolve('3:a:c:original')).hit).toEqual(f.hit);
    f.resolveSearchHit.mockResolvedValueOnce({ hit: f.hit, agent: create(AgentSchema, { agentId: 'a' }),
      conversation: create(ConversationSchema, { agentId: 'a', conversationId: 'c', actorPtid: 'bob', status: 'active' }) });
    await expect(f.search.resolve('3:a:c:original')).rejects.toThrow('mobile.agent.searchTargetUnavailable');
    await expect(f.search.resolve('missing')).rejects.toThrow('mobile.agent.searchTargetUnavailable');
  });
  it('retains failure as failure and rejects duplicate/nonadvancing pages', async () => {
    const f = fixture();
    f.searchHistory.mockRejectedValueOnce(new Error('offline'));
    f.search.query('needle'); await vi.advanceTimersByTimeAsync(250);
    expect(f.snapshot()).toMatchObject({ phase: 'failed', error: 'offline', hits: [] });
    f.search.retry(); await vi.advanceTimersByTimeAsync(0);
    f.search.next(); await vi.advanceTimersByTimeAsync(0);
    expect(f.snapshot()).toMatchObject({ phase: 'failed', error: 'mobile.agent.invalidSearchPage' });
    f.search.query('中'.repeat(129));
    expect(f.snapshot()).toMatchObject({ phase: 'failed', error: 'mobile.agent.searchTooLong' });
  });
});
