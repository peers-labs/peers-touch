import { create } from '@bufbuild/protobuf';
import { describe, expect, it, vi } from 'vitest';

import type { MobileAuthSession } from '../features/auth/authSession';
import * as wire from '../gen/proto/domain/agent/agent_pb';
import * as command from '../gen/proto/domain/agent/agent_command_pb';
import { AgentDraftPayloadSchema, AgentMaterialDraftSchema } from '../gen/proto/domain/mobile/reliability_pb';
import { AgentGatewayError, createAgentGateway } from '../services/gateways/agentGateway';
import { createAgentManagement } from './agentManagement';

const session: MobileAuthSession = {
  stationPeerId: 's1', stationUrl: 'https://station.example', sessionId: 'session-1',
  deviceId: 'device-1', lifecycleGeneration: 1, authenticatedAt: 1, actorRef: { ptid: 'alice' },
};
function harness() {
  const gateway = createAgentGateway(session);
  const peer = create(wire.AgentSchema, { agentId: 'peer', builtinKey: 'peer', ownerActorPtid: 'alice' });
  const original = create(wire.AgentSchema, { agentId: 'ordinary', name: '译者', ownerActorPtid: 'alice', version: 7n });
  const draft = create(AgentDraftPayloadSchema, { requestSnapshot: { agentId: 'peer', conversationId: 'c1' } });
  const get = vi.spyOn(gateway, 'getAgent').mockResolvedValue(create(wire.GetAgentResponseSchema, { agent: original }));
  const refresh = vi.fn(async () => {});
  const createConversation = vi.fn(async () => 'new-original-conversation');
  const seedDraft = vi.fn(async () => {});
  let generation = 1;
  const owner = createAgentManagement({
    active: () => ({ gateway, session, generation: 1, signal: new AbortController().signal }),
    current: expected => expected === generation, ready: () => true, assertWrite: () => {},
    snapshot: () => ({ agents: [peer, original], conversations: [create(wire.ConversationSchema, {
      agentId: 'peer', conversationId: 'c1', actorPtid: 'alice', status: 'active',
    })], drafts: { c1: draft } }),
    createConversation, seedDraft, refresh,
    busy: () => false, pending: () => {},
    submit: vi.fn(async () => { throw new Error('must not submit a command when preparing a draft'); }),
  });
  return { owner, gateway, original, draft, get, refresh, createConversation, seedDraft,
    supersede: () => { generation += 1; } };
}
describe('Mobile original management consumer', () => {
  it('prepares exact visible target context without sending a Turn or mutating an Agent', async () => {
    const { owner, get, createConversation, seedDraft } = harness();
    expect(await owner.prepare('保留术语', { kind: 'agent', id: 'ordinary' })).toBe('new-original-conversation');
    expect(get).toHaveBeenCalledWith('ordinary', expect.any(AbortSignal));
    expect(createConversation).toHaveBeenCalledWith('peer', false);
    expect(seedDraft).toHaveBeenCalledWith('new-original-conversation',
      expect.stringContaining('"agent_id":"ordinary","name":"译者","observed_version":"7"'));
  });
  it('reuses only a clean original Peer draft and preserves a later edit', async () => {
    const { owner, draft, createConversation } = harness();
    expect(await owner.prepare('整理资料', undefined, 'c1')).toBe('c1');
    expect(createConversation).not.toHaveBeenCalled();
    draft.requestSnapshot!.userInput = '后续草稿';
    expect(await owner.prepare('新的要求', undefined, 'c1')).toBe('new-original-conversation');
    expect(draft.requestSnapshot!.userInput).toBe('后续草稿');
  });
  it('does not reuse a draft containing staged materials or an unknown submission', async () => {
    const { owner, draft, createConversation } = harness();
    draft.materials.push(create(AgentMaterialDraftSchema, { handle: 'file', state: 'staged' }));
    await owner.prepare('新的要求', undefined, 'c1');
    expect(createConversation).toHaveBeenCalledOnce();
    draft.materials = []; draft.pendingCommandId = 'original-unresolved';
    await owner.prepare('另一要求', undefined, 'c1');
    expect(createConversation).toHaveBeenCalledTimes(2);
  });
  it('refuses changed ownership and a stale account read before opening any conversation', async () => {
    const { owner, original, get, supersede, createConversation } = harness();
    original.ownerActorPtid = 'bob';
    await expect(owner.prepare('修改', { kind: 'agent', id: 'ordinary' })).rejects.toThrow('managementTargetUnavailable');
    original.ownerActorPtid = 'alice';
    get.mockImplementation(async () => { supersede(); return create(wire.GetAgentResponseSchema, { agent: original }); });
    await expect(owner.prepare('修改', { kind: 'agent', id: 'ordinary' })).rejects.toThrow('scopeSuperseded');
    expect(createConversation).not.toHaveBeenCalled();
  });
  it('keeps exact deletion impact and scope hash and rejects a mismatched preview', async () => {
    const { owner, gateway } = harness();
    const preview = vi.spyOn(gateway, 'previewAgentDeletion').mockResolvedValue(create(wire.PreviewAgentDeletionResponseSchema, {
      agentId: 'ordinary', scopeHash: 'a'.repeat(64), retained: [{ kind: 'version', id: 'v2', revision: 2n }],
    }));
    expect((await owner.previewDeletion('ordinary')).retained[0].revision).toBe(2n);
    preview.mockResolvedValue(create(wire.PreviewAgentDeletionResponseSchema, { agentId: 'another', scopeHash: 'a'.repeat(64) }));
    await expect(owner.previewDeletion('ordinary')).rejects.toThrow('agentReadbackMismatch');
  });
  it('reads the original reminder and owning Agent before preparing a visible exact-revision draft', async () => {
    const { owner, gateway, seedDraft, original, createConversation } = harness();
    const reminder = vi.spyOn(gateway, 'getReminder').mockResolvedValue(create(wire.GetScheduledJobResponseSchema, {
      job: { jobId: 'job-1', agentId: 'ordinary', conversationId: 'scheduled-conversation', name: '摘要', revision: 9n, enabled: false },
    }));
    await owner.prepare('恢复这条提醒', { kind: 'reminder', id: 'job-1' });
    expect(reminder).toHaveBeenCalledWith('job-1', expect.any(AbortSignal));
    expect(seedDraft).toHaveBeenCalledWith('new-original-conversation',
      expect.stringContaining('"job_id":"job-1","agent_id":"ordinary","conversation_id":"scheduled-conversation","name":"摘要","observed_revision":"9","enabled":false'));
    original.ownerActorPtid = 'bob';
    await expect(owner.prepare('改时间', { kind: 'reminder', id: 'job-1' })).rejects.toThrow('managementTargetUnavailable');
    expect(createConversation).toHaveBeenCalledTimes(1);
  });
  it('requires exact changed-field and version receipts before acknowledging a mutation', async () => {
    const { owner, get, refresh } = harness();
    const lookup = create(command.LookupAgentCommandResponseSchema, {
      command: { request: { case: 'mutate', value: { request: { case: 'details', value: {
        agentId: 'ordinary', expectedVersion: 7n, name: '新译者',
      } } } } },
      receipt: { case: 'mutate', value: { result: { case: 'update', value: {
        agent: { agentId: 'ordinary', ownerActorPtid: 'alice', version: 8n, name: '错误的字段' },
      } } } },
    });
    await expect(owner.apply(lookup)).rejects.toThrow('invalidCommandCheckpoint');
    expect(refresh).not.toHaveBeenCalled();
    if (lookup.receipt.case !== 'mutate' || lookup.receipt.value.result.case !== 'update') throw new Error('invalid fixture');
    lookup.receipt.value.result.value.agent!.name = '新译者';
    get.mockRejectedValue(new AgentGatewayError({ status: 404, contentType: 'application/json', bodyBytes: [] }, {}));
    await owner.apply(lookup);
    expect(refresh).toHaveBeenCalledOnce();
  });
  it('does not acknowledge deletion when the original object remains readable', async () => {
    const { owner, refresh } = harness();
    const lookup = create(command.LookupAgentCommandResponseSchema, {
      command: { request: { case: 'mutate', value: { request: { case: 'delete', value: {
        agentId: 'ordinary', expectedScopeHash: 'a'.repeat(64),
      } } } } },
      receipt: { case: 'mutate', value: { result: { case: 'delete', value: { success: true } } } },
    });
    await expect(owner.apply(lookup)).rejects.toThrow('agentReadbackMismatch');
    expect(refresh).not.toHaveBeenCalled();
  });
});
