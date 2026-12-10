import { create } from '@bufbuild/protobuf';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ResourceRefSchema } from '../gen/proto/domain/search/search_pb';
import type { Navigation } from '../types/navigation';

const owner = vi.hoisted(() => ({
  session: { sessionEpoch: 1, stationPeerId: 'station', currentUser: { actorPtid: 'alice' } },
  get: vi.fn(), resolve: vi.fn(), locate: vi.fn(), select: vi.fn(), load: vi.fn(),
  setAgent: vi.fn(), setChat: vi.fn(), navigate: vi.fn(), sessionKey: '',
}));
vi.mock('./desktop_api', () => ({ api: { getAgentConversation: owner.get } }));
vi.mock('./search', () => ({ searchService: { resolve: owner.resolve } }));
vi.mock('../storage/desktopAgentChatCache', () => ({ getDesktopAgentChatCache: () => ({ locateMessageWindow: owner.locate }) }));
vi.mock('../store/session', () => ({ useSessionStore: { getState: () => owner.session } }));
vi.mock('../store/agent', () => ({ useAgentStore: { getState: () => ({
  loadAgents: owner.load, agents: [{ id: 'agent', name: 'original-agent' }], setSelectedAgent: owner.setAgent,
}) } }));
vi.mock('../store/chat', () => ({ useChatStore: {
  getState: () => ({ currentSessionKey: owner.sessionKey, selectSession: owner.select }), setState: owner.setChat,
} }));
vi.mock('./chat-service', () => ({ chatService: { projectConversation: (row: { conversation_id: string }) => ({ key: row.conversation_id }) } }));
import { openAgentSearchResource } from './agentSearchOpenResource';

const resource = () => create(ResourceRefSchema, {
  kind: 'message', id: 'original-message', messageId: 'original-message', conversationId: 'original-topic',
  authorityNamespace: 'agent:agent', contentRevision: `${'a'.repeat(64)}:450`,
  anchor: { kind: 'message', id: 'original-message' },
});
const navigation: Pick<Navigation, 'navigateToAgentSurface'> = { navigateToAgentSurface: owner.navigate };
beforeEach(() => {
  vi.clearAllMocks();
  owner.session.sessionEpoch = 1;
  owner.sessionKey = '';
  owner.get.mockResolvedValue({ conversation_id: 'original-topic', agent_id: 'agent', ptid: 'alice', status: 'archived' });
  owner.select.mockImplementation(async (key: string) => { owner.sessionKey = key; });
  owner.resolve.mockImplementation(async (ref: unknown) => ({ resolverBinding: 'agent.station.open', resource: ref }));
  owner.locate.mockImplementation(async (_topic: string, _id: string, _seq: number, recheck: () => Promise<void>) => {
    await recheck();
    return { messages: [{ messageId: 'original-message', seq: 450, turnId: 'original-turn' }] };
  });
});
describe('Original source-bound Desktop Agent Open', () => {
  it('requalifies an archived owned exact message and focuses its original Turn', async () => {
    const ref = resource();
    await openAgentSearchResource(ref, navigation, () => true);
    expect(owner.resolve).toHaveBeenCalledWith(ref, 'station.agent', expect.any(String));
    expect(owner.select).toHaveBeenCalledWith('original-topic', { key: 'original-topic' }, true);
    expect(owner.setChat).toHaveBeenCalledWith({ messageNavigation: {
      conversationId: 'original-topic', messageId: 'original-message', turnId: 'original-turn',
      requestId: expect.any(String), sessionEpoch: 1,
    } });
    expect(owner.navigate).toHaveBeenCalledWith('original-agent', 'chat');
  });
  it('rejects changed original content before navigation or focus', async () => {
    owner.resolve.mockResolvedValue({ resolverBinding: 'agent.station.open',
      resource: { ...resource(), contentRevision: `${'b'.repeat(64)}:450` } });
    await expect(openAgentSearchResource(resource(), navigation, () => true)).rejects.toThrow('resourceUnavailable');
    expect(owner.select).not.toHaveBeenCalled();
    expect(owner.setChat).not.toHaveBeenCalled();
    expect(owner.navigate).not.toHaveBeenCalled();
  });
  it('rejects foreign work and an old account response', async () => {
    owner.get.mockResolvedValueOnce({ agent_id: 'agent', ptid: 'bob', status: 'active' });
    await expect(openAgentSearchResource(resource(), navigation, () => true)).rejects.toThrow('resourceUnavailable');
    owner.get.mockImplementationOnce(async () => {
      owner.session.sessionEpoch++;
      return { agent_id: 'agent', ptid: 'alice', status: 'active' };
    });
    await expect(openAgentSearchResource(resource(), navigation, () => true)).rejects.toThrow('resourceUnavailable');
    expect(owner.locate).not.toHaveBeenCalled();
    expect(owner.navigate).not.toHaveBeenCalled();
  });
});
