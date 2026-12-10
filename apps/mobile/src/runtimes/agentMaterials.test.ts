import { clone, create } from '@bufbuild/protobuf';
import { describe, expect, it, vi } from 'vitest';
import type { MobileAuthSession } from '../features/auth/authSession';
import { AgentAttachmentRefSchema, ExecuteTurnRequestSchema, TurnQueueEntrySchema } from '../gen/proto/domain/agent/agent_pb';
import { AgentQueueEditDraftSchema, MobileDraftEnvelopeV2Schema, type MobileDraftEnvelopeV2 } from '../gen/proto/domain/mobile/reliability_pb';
import type { AgentMaterialPort } from '../services/agentMaterials';
import { createAgentDrafts } from './agentDrafts';
import { createAgentMaterials } from './agentMaterials';

const session: MobileAuthSession = { stationPeerId: 'station', actorRef: { ptid: 'ptid:alice' }, sessionId: 'session',
  deviceId: 'phone', lifecycleGeneration: 1, authenticatedAt: 1, stationUrl: 'https://station.test' };
const handle = '01KBN0R3VHPRNAQY0BAJNMWWZT';
const checksum = `sha256:${'00'.repeat(32)}`;
const reference = create(AgentAttachmentRefSchema, { attachmentId: handle, filename: 'Original.txt',
  objectRef: 'oss:original', mimeType: 'text/plain', sizeBytes: 8n, checksum,
  authorizationScope: 'conversation:c1', expiresAt: { seconds: 1999999999n } });

async function harness(initial?: MobileDraftEnvelopeV2) {
  let persisted = initial;
  let generation = 1;
  const save = vi.fn(async (value: MobileDraftEnvelopeV2) => { persisted = clone(MobileDraftEnvelopeV2Schema, value); });
  const drafts = createAgentDrafts(() => {}, () => {}, {
    save, load: async () => persisted ?? null,
    list: async () => [], remove: async () => false,
  }, () => () => {});
  await drafts.open({ stationPeerId: 'station', actorPtid: 'ptid:alice', conversationId: 'c1', agentId: 'a1' },
    create(ExecuteTurnRequestSchema, { agentId: 'a1', conversationId: 'c1', userInput: '保留原草稿' }));
  const port: AgentMaterialPort = {
    pick: vi.fn<AgentMaterialPort['pick']>(async () => ({ requestId: 'request', lifecycleGeneration: 1, outcome: 'selected',
      items: [{ handle, filename: 'Original.txt', mimeType: 'text/plain', byteLength: 8, mediaKind: 'file', sha256Base64: btoa('\0'.repeat(32)) }] })),
    transfer: vi.fn<AgentMaterialPort['transfer']>(async () => ({ state: 'ready', reference, errorKey: '' })),
    discard: vi.fn(async () => {}),
  };
  const report = vi.fn();
  const controller = createAgentMaterials({ drafts, active: () => ({ session, generation }), current: epoch => epoch === generation,
    report }, port);
  return { controller, drafts, port, save, report, persisted: () => persisted,
    fence() { generation += 1; drafts.fence(); } };
}

describe('original encrypted Agent materials', () => {
  it('persists uploading before native dispatch, appends exact ref, and releases selected bytes', async () => {
    const h = await harness();
    vi.mocked(h.port.transfer).mockImplementation(async () => {
      const persisted = h.persisted()!;
      expect(persisted.payload.case).toBe('agent');
      if (persisted.payload.case === 'agent') expect(persisted.payload.value.materials[0].state).toBe('uploading');
      return { state: 'ready', reference, errorKey: '' };
    });
    await h.controller.pick('c1', 'document');
    expect(h.drafts.get('c1')!.requestSnapshot!.userInput).toBe('保留原草稿');
    expect(h.drafts.get('c1')!.requestSnapshot!.attachments[0]).toEqual(reference);
    expect(h.port.discard).toHaveBeenCalledWith(session, 'c1', handle);
  });
  it('only queries an unknown upload after a process reopening', async () => {
    const h = await harness();
    vi.mocked(h.port.transfer).mockResolvedValue({ state: 'unknown', reference: undefined, errorKey: 'mobile.agent.materialUnknown' });
    await h.controller.pick('c1', 'document');
    expect(() => h.controller.assertReady('c1')).toThrow('materialNotReady');
    const restored = await harness(h.persisted());
    await restored.controller.resolve('c1');
    expect(restored.port.transfer).toHaveBeenCalledExactlyOnceWith(session, 'c1', handle, 'resolve');
    expect(restored.drafts.get('c1')!.requestSnapshot!.attachments).toHaveLength(1);
  });
  it('retains a selected source if the native response disappears', async () => {
    const h = await harness();
    vi.mocked(h.port.transfer).mockRejectedValue(new Error('connection lost'));
    await expect(h.controller.pick('c1', 'camera')).rejects.toThrow('connection lost');
    expect(h.drafts.get('c1')!.materials[0].state).toBe('unknown');
    expect(h.port.discard).not.toHaveBeenCalled();
    vi.mocked(h.port.transfer).mockResolvedValue({ state: 'ready', reference, errorKey: '' });
    await h.controller.retry('c1', handle);
    expect(h.port.transfer).toHaveBeenLastCalledWith(session, 'c1', handle, 'resolve');
  });
  it('cancellation and permission refusal retain the composer without invoking upload', async () => {
    const h = await harness();
    vi.mocked(h.port.pick).mockResolvedValue({ requestId: 'request', lifecycleGeneration: 1, outcome: 'cancelled', items: [] });
    await h.controller.pick('c1', 'photo_library');
    expect(h.port.transfer).not.toHaveBeenCalled();
    vi.mocked(h.port.pick).mockResolvedValue({ requestId: 'request', lifecycleGeneration: 1, outcome: 'permission_required', items: [] });
    await expect(h.controller.pick('c1', 'camera')).rejects.toThrow('materialPermission');
    expect(h.drafts.get('c1')!.requestSnapshot!.userInput).toBe('保留原草稿');
  });
  it('keeps normal materials separate from the captured queue editor', async () => {
    const h = await harness();
    await h.drafts.edit('c1', draft => { draft.queueEdit = create(AgentQueueEditDraftSchema, {
      originalEntry: create(TurnQueueEntrySchema, { queueEntryId: 'queue1' }),
      requestSnapshot: create(ExecuteTurnRequestSchema, { conversationId: 'c1', agentId: 'a1', userInput: '仅编辑队列' }),
    }); });
    await h.controller.pick('c1', 'document');
    expect(h.drafts.get('c1')!.requestSnapshot!.attachments).toEqual([]);
    expect(h.drafts.get('c1')!.queueEdit!.requestSnapshot!.attachments).toEqual([reference]);
    expect(h.drafts.get('c1')!.requestSnapshot!.userInput).toBe('保留原草稿');
  });
  it('refuses a receipt for a different conversation or checksum', async () => {
    const h = await harness();
    vi.mocked(h.port.transfer).mockResolvedValue({ state: 'ready',
      reference: create(AgentAttachmentRefSchema, { ...reference, authorizationScope: 'conversation:c2' }), errorKey: '' });
    await expect(h.controller.pick('c1', 'document')).rejects.toThrow('materialReceiptMismatch');
    expect(h.drafts.get('c1')!.requestSnapshot!.attachments).toEqual([]);
    expect(h.drafts.get('c1')!.materials[0].state).toBe('unknown');
  });
  it('does not promote a removed source on late completion', async () => {
    const h = await harness();
    let finish!: (value: Awaited<ReturnType<AgentMaterialPort['transfer']>>) => void;
    vi.mocked(h.port.transfer).mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const picking = h.controller.pick('c1', 'document');
    await vi.waitFor(() => expect(h.port.transfer).toHaveBeenCalled());
    await h.controller.remove('c1', handle);
    finish({ state: 'ready', reference, errorKey: '' });
    await picking;
    expect(h.drafts.get('c1')!.requestSnapshot!.attachments).toEqual([]);
    expect(h.drafts.get('c1')!.materials).toEqual([]);
    expect(h.port.discard).toHaveBeenCalled();
  });
  it('rejects late picker results from a replaced account', async () => {
    const h = await harness();
    let finish!: (value: Awaited<ReturnType<AgentMaterialPort['pick']>>) => void;
    vi.mocked(h.port.pick).mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const picking = h.controller.pick('c1', 'document');
    h.fence();
    finish({ requestId: 'request', lifecycleGeneration: 1, outcome: 'selected',
      items: [{ handle, filename: 'Original.txt', mimeType: 'text/plain', byteLength: 8, mediaKind: 'file', sha256Base64: btoa('\0'.repeat(32)) }] });
    await picking;
    expect(h.port.transfer).not.toHaveBeenCalled();
    expect(h.drafts.get('c1')).toBeUndefined();
  });
});
