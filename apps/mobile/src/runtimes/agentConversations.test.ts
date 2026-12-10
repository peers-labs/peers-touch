import { create } from '@bufbuild/protobuf';
import { describe, expect, it, vi } from 'vitest';

import { AgentSchema, ConversationSchema, type Conversation } from '../gen/proto/domain/agent/agent_pb';
import { LookupAgentCommandResponseSchema } from '../gen/proto/domain/agent/agent_command_pb';
import type { MobileAuthSession } from '../features/auth/authSession';
import { AgentGatewayError, createAgentGateway } from '../services/gateways/agentGateway';
import { createAgentConversations } from './agentConversations';

const session: MobileAuthSession = {
  stationPeerId: 's1', stationUrl: 'https://station.example', sessionId: 'session-1',
  deviceId: 'd1', lifecycleGeneration: 1, authenticatedAt: 1, actorRef: { ptid: 'alice' },
};
const conversation = (id: string, version = 8n, status = 'active') =>
  create(ConversationSchema, { conversationId: id, agentId: 'a1', actorPtid: 'alice', version, status });
function harness() {
  const gateway = createAgentGateway(session);
  const get = vi.spyOn(gateway, 'getConversation').mockResolvedValue({ $typeName: 'peers_touch.model.agent.v1.GetConversationResponse',
    conversation: conversation('c1', 9n) });
  const refresh = vi.fn(async () => {});
  const remove = vi.fn(async () => {});
  let generation = 1;
  const owner = createAgentConversations({
    active: () => ({ gateway, session, generation: 1, signal: new AbortController().signal }),
    current: expected => generation === expected, ready: () => true, assertWrite: () => {},
    snapshot: () => ({ agents: [create(AgentSchema, { agentId: 'a1' })], conversations: [conversation('c1')] }),
    submit: async () => { throw new Error('not used'); }, refresh, remove,
    openDraft: async () => {}, drafts: { stageModel: async () => {}, settleModel: async () => {} },
  });
  return { owner, get, refresh, remove, supersede: () => { generation += 1; } };
}
function deletion(results: Conversation[]) {
  return create(LookupAgentCommandResponseSchema, {
    command: { request: { case: 'conversation', value: { request: { case: 'delete', value: {
      targets: [{ conversationId: 'c1', expectedVersion: 8n }, { conversationId: 'c2', expectedVersion: 3n }],
    } } } } },
    receipt: { case: 'conversation', value: { conversations: results } },
  });
}
describe('Original Conversation receipt consumer', () => {
  it('rejects partial, duplicate and foreign deletion batches before reading or acknowledging', async () => {
    const { owner, get, refresh } = harness();
    for (const results of [
      [conversation('c1', 9n, 'deleted')],
      [conversation('c1', 9n, 'deleted'), conversation('c1', 9n, 'deleted')],
      [conversation('c1', 9n, 'deleted'), { ...conversation('c2', 4n, 'deleted'), actorPtid: 'bob' }],
    ]) await expect(owner.apply(deletion(results))).rejects.toThrow('invalidCommandCheckpoint');
    expect(get).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });
  it('rejects mismatched optional fields and revisions while allowing a later current version', async () => {
    const { owner, get, refresh } = harness();
    const lookup = create(LookupAgentCommandResponseSchema, {
      command: { request: { case: 'conversation', value: { request: { case: 'update', value: {
        conversationId: 'c1', expectedVersion: 8n, title: '原提交名', providerId: '', modelName: '',
      } } } } },
      receipt: { case: 'conversation', value: { conversations: [{ ...conversation('c1', 9n), title: '错误名字' }] } },
    });
    await expect(owner.apply(lookup)).rejects.toThrow('invalidCommandCheckpoint');
    if (lookup.receipt.case !== 'conversation') throw new Error('invalid fixture');
    lookup.receipt.value.conversations[0].title = '原提交名';
    get.mockResolvedValueOnce({ $typeName: 'peers_touch.model.agent.v1.GetConversationResponse',
      conversation: { ...conversation('c1', 10n), title: '电脑随后改名' } });
    await owner.apply(lookup);
    expect(refresh).toHaveBeenCalledOnce();
  });
  it('reads every deleted member and cleans the original local projections after current directory refresh', async () => {
    const { owner, get, refresh, remove } = harness();
    get.mockRejectedValue(new AgentGatewayError({ status: 404, contentType: 'application/json', bodyBytes: [] }, {}));
    await owner.apply(deletion([conversation('c1', 9n, 'deleted'), conversation('c2', 4n, 'deleted')]));
    expect(get).toHaveBeenCalledTimes(2);
    expect(remove.mock.calls).toEqual([['c1'], ['c2']]);
    expect(refresh.mock.invocationCallOrder[0]).toBeLessThan(remove.mock.invocationCallOrder[0]);
  });
  it('retains the checkpoint if a deleted original remains active or an account read is superseded', async () => {
    const { owner, get, refresh, remove, supersede } = harness();
    const lookup = deletion([conversation('c1', 9n, 'deleted'), conversation('c2', 4n, 'deleted')]);
    await expect(owner.apply(lookup)).rejects.toThrow('conversationReadbackMismatch');
    get.mockImplementationOnce(async () => {
      supersede();
      return { $typeName: 'peers_touch.model.agent.v1.GetConversationResponse', conversation: conversation('c1', 9n, 'deleted') };
    });
    await expect(owner.apply(lookup)).rejects.toThrow('scopeSuperseded');
    expect(refresh).not.toHaveBeenCalled(); expect(remove).not.toHaveBeenCalled();
  });
});
