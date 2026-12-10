import { create } from '@bufbuild/protobuf';
import { describe, expect, it, vi } from 'vitest';
import type { MobileAuthSession } from '../features/auth/authSession';
import { AgentSchema, AgentVisibility, ConversationSchema } from '../gen/proto/domain/agent/agent_pb';
import type { AgentGateway } from '../services/gateways/agentGateway';
import { readAgentDirectory } from './agentDirectory';

function fixture(count = 137) {
  const session = { actorRef: { ptid: 'actor' } } as MobileAuthSession;
  const personal = create(AgentSchema, { agentId: 'peer', builtinKey: 'peer', ownerActorPtid: 'actor' });
  const shared = create(AgentSchema, { agentId: 'shared', ownerActorPtid: 'other', visibility: AgentVisibility.WORKSPACE });
  const rows = Array.from({ length: count }, (_, index) => create(ConversationSchema, {
    conversationId: `topic-${index}`, agentId: 'peer', actorPtid: 'actor',
    status: index % 2 ? 'archived' : 'active',
  }));
  const listConversations = vi.fn(async ({ agentId, page = 1, pageSize = 50 }) => ({
    conversations: agentId === 'peer' ? rows.slice((page - 1) * pageSize, page * pageSize) : [],
    total: agentId === 'peer' ? rows.length : 0, hasMore: agentId === 'peer' && page * pageSize < rows.length,
  }));
  const gateway = {
    ensurePersonalAssistant: async () => ({ agent: personal }),
    listModels: async () => ({ models: [] }), getRuntimeDefault: async () => ({}),
    listAgents: async () => ({ agents: [personal, shared], total: 2 }), listConversations,
  } as unknown as AgentGateway;
  return { active: { session, gateway, signal: new AbortController().signal }, rows, listConversations };
}

describe('original Agent directory pagination', () => {
  it('reads later archived and active topics, then visits another accessible Agent', async () => {
    const { active, rows, listConversations } = fixture();
    const result = await readAgentDirectory(active);
    expect(result.conversations).toEqual(rows);
    expect(listConversations.mock.calls.map(([request]) => [request.agentId, request.page])).toEqual([
      ['peer', 1], ['peer', 2], ['peer', 3], ['shared', 1],
    ]);
  });
  it('rejects a shifting page instead of publishing an incomplete directory', async () => {
    const { active, listConversations } = fixture(100);
    listConversations.mockImplementation(async () => ({
      conversations: [create(ConversationSchema, { conversationId: 'same', agentId: 'peer', actorPtid: 'actor' })],
      total: 100, hasMore: true,
    }));
    await expect(readAgentDirectory(active)).rejects.toThrow('mobile.agent.directoryChanged');
  });
  it('does not expose another actor or a deleted object from a later page', async () => {
    const { active, rows } = fixture();
    rows[100].actorPtid = 'other';
    rows[101].status = 'deleted';
    const result = await readAgentDirectory(active);
    expect(result.conversations).toHaveLength(135);
    expect(result.conversations.some(row => ['topic-100', 'topic-101'].includes(row.conversationId))).toBe(false);
  });
  it('stops before another page when the source lifetime is cancelled', async () => {
    const { active, listConversations } = fixture();
    const controller = new AbortController();
    controller.abort();
    await expect(readAgentDirectory({ ...active, signal: controller.signal })).rejects.toThrow();
    expect(listConversations).not.toHaveBeenCalled();
  });
});
