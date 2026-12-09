import { create } from '@bufbuild/protobuf';
import { describe, expect, it, vi } from 'vitest';
import type { PlatformStorageAdapter } from '@peers-touch/client-storage';
import type { MobileAuthSession } from '../../features/auth/authSession';
import { AgentMessageStatus, MessageRole, ListConversationsResponseSchema, ListMessagesResponseSchema } from '../../gen/proto/domain/agent/agent_pb';
import type { AgentGateway } from './agentGateway';
import { createMobileAgentCache } from './agentCache';
import { decodeAgentTurnFrame } from './agentRealtime';
import { AgentViewCheckpointSchema } from '../../gen/proto/domain/mobile/reliability_pb';
import { LogicalArtifactSchema, ArtifactVersionSchema } from '../../gen/proto/domain/agent/agent_pb';

const session: MobileAuthSession = {
  stationPeerId: 'station-1', actorRef: { ptid: 'ptid:alice' }, sessionId: 'session-1',
  deviceId: 'device-1', lifecycleGeneration: 1, authenticatedAt: 1, stationUrl: 'https://station.example',
};

describe('Mobile original encrypted cache adapter contract', () => {
  it('reopens original artifact references after a source topic is removed without persisting preview bytes', async () => {
    const values = new Map<string, string>();
    const adapter: PlatformStorageAdapter = {
      getItem: async key => values.get(key) ?? null,
      setItem: async (key, value) => { values.set(key, value); },
      removeItem: async key => { values.delete(key); },
    };
    const gateway = {} as AgentGateway;
    const cache = createMobileAgentCache(session, gateway, new AbortController().signal, adapter);
    await cache.saveArtifacts({ 'deleted-topic': {
      logical: [create(LogicalArtifactSchema, { artifactId: 'artifact', conversationId: 'deleted-topic', name: 'Original.md' })],
      versions: [create(ArtifactVersionSchema, { artifactId: 'artifact', versionId: 'original-v1', seq: 1,
        createdBy: session.actorRef.ptid, sourceTurnId: 'original-turn', size: 8n })],
      files: [], error: '',
    } });
    const reopened = createMobileAgentCache(session, gateway, new AbortController().signal, adapter);
    expect((await reopened.loadArtifacts())['deleted-topic'].versions[0].versionId).toBe('original-v1');
    const foreign = createMobileAgentCache({ ...session, actorRef: { ptid: 'bob' } }, gateway, new AbortController().signal, adapter);
    expect(await foreign.loadArtifacts()).toEqual({});
    expect([...values.values()].join('')).not.toContain('"text"');
    expect([...values.values()].join('')).not.toContain('"body"');
  });
  it('retains the original user request when a long tool turn crosses the message page boundary', async () => {
    const values = new Map<string, string>();
    const adapter: PlatformStorageAdapter = {
      getItem: async key => values.get(key) ?? null,
      setItem: async (key, value) => { values.set(key, value); },
      removeItem: async key => { values.delete(key); },
    };
    const all = Array.from({ length: 240 }, (_, i) => ({
      messageId: `long-${i + 1}`, conversationId: 'c1', turnId: 'original-turn', seq: BigInt(i + 1),
      role: i === 0 ? MessageRole.USER : MessageRole.TOOL, messageStatus: AgentMessageStatus.COMPLETED,
      content: i === 0 ? '原请求与原材料' : '折叠工具记录',
    }));
    const listMessages = vi.fn<AgentGateway['listMessages']>(async input => {
      const eligible = all.filter(message => message.seq < input.beforeSeq!);
      const messages = eligible.slice(-input.limit!);
      const hasMore = eligible.length > messages.length;
      return create(ListMessagesResponseSchema, { messages, hasMore, nextCursor: hasMore ? messages[0].seq : 0n });
    });
    const cache = createMobileAgentCache(session, { listMessages } as unknown as AgentGateway, new AbortController().signal, adapter);
    const messages = await cache.refreshConversation('c1');
    expect(messages).toHaveLength(101);
    expect(messages[0]).toMatchObject({ messageId: 'long-1', turnId: 'original-turn', content: '原请求与原材料' });
    expect(messages.at(-1)?.seq).toBe(240);
    expect(listMessages).toHaveBeenCalledTimes(3);
    expect(await cache.getMessageWindow!('c1')).toMatchObject({ hasOlder: false, hasNewer: false });
    expect((await cache.getMessageWindow!('c1')).messages).toHaveLength(101);
  });
  it('refuses ambiguous immutable version identities after encrypted metadata is reopened', async () => {
    const values = new Map<string, string>();
    const adapter: PlatformStorageAdapter = {
      getItem: async key => values.get(key) ?? null,
      setItem: async (key, value) => { values.set(key, value); },
      removeItem: async key => { values.delete(key); },
    };
    const gateway = {} as AgentGateway;
    const cache = createMobileAgentCache(session, gateway, new AbortController().signal, adapter);
    await cache.saveArtifacts({ c1: {
      logical: [create(LogicalArtifactSchema, { artifactId: 'report', conversationId: 'c1' })],
      versions: [1, 2].map(seq => create(ArtifactVersionSchema, {
        artifactId: 'report', versionId: 'same-original', seq, createdBy: session.actorRef.ptid,
      })), files: [], error: '',
    } });
    const reopened = createMobileAgentCache(session, gateway, new AbortController().signal, adapter);
    await expect(reopened.loadArtifacts()).rejects.toThrow('artifactCacheInvalid');
  });
  it('replaces bounded pages, keeps an older window on refresh, and restores it without loading all history', async () => {
    const values = new Map<string, string>();
    const adapter: PlatformStorageAdapter = {
      getItem: async key => values.get(key) ?? null,
      setItem: async (key, value) => { values.set(key, value); },
      removeItem: async key => { values.delete(key); },
    };
    const all = Array.from({ length: 260 }, (_, i) => ({
      messageId: `m${i + 1}`, conversationId: 'c1', turnId: `t${i + 1}`, seq: BigInt(i + 1),
      role: MessageRole.USER, messageStatus: AgentMessageStatus.COMPLETED, content: `${i + 1}`,
    }));
    const listMessages = vi.fn<AgentGateway['listMessages']>(async input => {
      const filtered = all.filter(message => message.seq > (input.afterSeq ?? 0n) &&
        (!input.beforeSeq || message.seq < input.beforeSeq));
      const messages = input.beforeSeq ? filtered.slice(-input.limit!) : filtered.slice(0, input.limit);
      const hasMore = filtered.length > messages.length;
      return create(ListMessagesResponseSchema, { messages, hasMore,
        nextCursor: hasMore ? (input.beforeSeq ? messages[0].seq : messages.at(-1)!.seq) : 0n });
    });
    const gateway = { listMessages } as unknown as AgentGateway;
    const cache = createMobileAgentCache(session, gateway, new AbortController().signal, adapter);
    expect((await cache.refreshConversation('c1')).map(message => message.seq)).toEqual(all.slice(-100).map(message => Number(message.seq)));
    expect(listMessages).toHaveBeenCalledTimes(1);
    const older = await cache.loadMessageWindow!('c1', 'older');
    expect(older.messages.map(message => message.seq)).toEqual(all.slice(60, 160).map(message => Number(message.seq)));
    expect(older).toMatchObject({ hasOlder: true, hasNewer: true });
    await cache.refreshConversation('c1');
    expect((await cache.getMessages('c1'))[0].seq).toBe(61);
    const reopened = createMobileAgentCache(session, gateway, new AbortController().signal, adapter);
    const calls = listMessages.mock.calls.length;
    const restored = await reopened.getMessageWindow!('c1');
    expect(restored).toMatchObject({ hasOlder: true, hasNewer: true });
    expect(restored.messages[0].seq).toBe(61);
    expect(listMessages).toHaveBeenCalledTimes(calls);
    expect((await reopened.loadMessageWindow!('c1', 'older')).messages).toHaveLength(60);
    expect((await reopened.loadMessageWindow!('c1', 'newer')).messages).toHaveLength(100);
    const latest = await reopened.loadMessageWindow!('c1', 'latest');
    expect(latest).toMatchObject({ hasOlder: true, hasNewer: false });
    expect(latest.messages.at(-1)?.seq).toBe(260);
    listMessages.mockRejectedValueOnce(new Error('offline'));
    await expect(reopened.loadMessageWindow!('c1', 'older')).rejects.toThrow('offline');
    expect((await reopened.getMessages('c1')).at(-1)?.seq).toBe(260);
    const beforeLocate = listMessages.mock.calls.length;
    const located = await reopened.locateMessageWindow!('c1', 'm15', 15);
    expect(located.messages.at(-1)?.messageId).toBe('m15');
    expect(listMessages).toHaveBeenCalledTimes(beforeLocate + 1);
    expect(listMessages).toHaveBeenLastCalledWith(expect.objectContaining({ beforeSeq: 16n }), expect.any(AbortSignal));
    const locatedReopen = createMobileAgentCache(session, gateway, new AbortController().signal, adapter);
    expect((await locatedReopen.getMessageWindow!('c1')).messages.at(-1)?.messageId).toBe('m15');
    await expect(reopened.locateMessageWindow!('c1', 'wrong-id', 15)).rejects.toThrow('messageLocatorUnavailable');
    expect((await reopened.getMessages('c1')).at(-1)?.messageId).toBe('m15');
  });
  it('restores independent cursors, partial output and selection after a new session', async () => {
    const values = new Map<string, string>();
    const adapter: PlatformStorageAdapter = {
      getItem: async key => values.get(key) ?? null,
      setItem: async (key, value) => { values.set(key, value); },
      removeItem: async key => { values.delete(key); },
    };
    const gateway = {
      listConversations: vi.fn(async () => create(ListConversationsResponseSchema)),
      listMessages: vi.fn(async () => create(ListMessagesResponseSchema)),
    } as unknown as AgentGateway;
    const first = createMobileAgentCache(session, gateway, new AbortController().signal, adapter);
    const event = decodeAgentTurnFrame('snapshot', {
      conversationId: 'c1', turnId: 't1', attemptId: 'attempt-1', seq: '9007199254740993', text: '部分回答',
    })!;
    await first.saveReader('c1', { turnId: 't1', attemptId: 'attempt-1', sequence: event.sequence, events: [event] });
    await first.saveTaskCursor('task-1', 19n);
    await first.saveSelection('agent-1', 'c1');
    await first.saveView(create(AgentViewCheckpointSchema, {
      current: { page: 'profile', agentId: 'agent-1', conversationId: 'c1', profileAgentId: 'agent-1' },
      backStack: [{ page: 'home' }, { page: 'conversation', agentId: 'agent-1', conversationId: 'c1' }],
      homePane: 'tasks', activePrimary: true,
    }));
    const reopened = createMobileAgentCache({ ...session, sessionId: 'session-2' }, gateway, new AbortController().signal, adapter);
    expect(await reopened.loadReader('c1')).toMatchObject({
      turnId: 't1', attemptId: 'attempt-1', sequence: 9007199254740993n,
      events: [{ payload: { case: 'snapshot', value: { text: '部分回答' } } }],
    });
    expect(await reopened.loadTaskCursor('task-1')).toBe(19n);
    const earlier = decodeAgentTurnFrame('text', {
      conversationId: 'c1', turnId: 't0', attemptId: 'attempt-0', seq: 1, text: '原来的一轮',
    })!;
    await reopened.saveReader('c1', { turnId: 't0', attemptId: 'attempt-0', sequence: 1n, events: [earlier] });
    expect(await reopened.loadReader('c1', 't1')).toMatchObject({ turnId: 't1', sequence: 9007199254740993n });
    expect(await reopened.loadReader('c1', 't0')).toMatchObject({ turnId: 't0', sequence: 1n });
    expect(await reopened.loadSelection()).toEqual({ agentId: 'agent-1', conversationId: 'c1' });
    expect(await reopened.loadView()).toMatchObject({
      current: { page: 'profile', conversationId: 'c1', profileAgentId: 'agent-1' },
      backStack: [{ page: 'home' }, { page: 'conversation', conversationId: 'c1' }],
      homePane: 'tasks', activePrimary: true,
    });
    const other = createMobileAgentCache({ ...session, actorRef: { ptid: 'ptid:bob' } }, gateway, new AbortController().signal, adapter);
    expect(await other.loadReader('c1')).toBeNull();
    expect(await other.loadTaskCursor('task-1')).toBe(0n);
    expect(await other.loadSelection()).toBeNull();
    expect(await other.loadView()).toBeNull();
  });
});
