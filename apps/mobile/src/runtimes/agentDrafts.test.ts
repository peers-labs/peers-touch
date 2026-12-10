import { clone, create } from '@bufbuild/protobuf';
import { describe, expect, it, vi } from 'vitest';

import { ExecuteTurnRequestSchema, TurnQueueEntrySchema } from '../gen/proto/domain/agent/agent_pb';
import { AgentQueueEditDraftSchema, MobileDraftEnvelopeV2Schema, type MobileDraftEnvelopeV2 } from '../gen/proto/domain/mobile/reliability_pb';
import { createAgentDrafts } from './agentDrafts';
import type { DraftRestorationPort } from './commandRuntime';
import { AgentCommandSchema } from '../gen/proto/domain/agent/agent_command_pb';
import type { AgentDecisionProjection } from './agentDecisions';

const binding = { stationPeerId: 'station-a', actorPtid: 'ptid:alice', conversationId: 'c1', agentId: 'a1' };
const initial = create(ExecuteTurnRequestSchema, {
  conversationId: 'c1', agentId: 'a1', provider: 'p1', model: 'm1', userInput: '原草稿',
  attachments: [{ attachmentId: 'file-1', objectRef: 'opaque:1', filename: 'one.txt' }],
});

function harness() {
  const saved = new Map<string, MobileDraftEnvelopeV2>();
  const key = (station: string, actor: string, target: string) => JSON.stringify([station, actor, target]);
  const port: DraftRestorationPort = {
    save: vi.fn(async envelope => { saved.set(key(envelope.stationPeerId, envelope.actorPtid, envelope.targetId), clone(MobileDraftEnvelopeV2Schema, envelope)); }),
    load: vi.fn(async (station, actor, _surface, target) => saved.get(key(station, actor, target)) ?? null),
    list: async () => [],
    remove: async (station, actor, _surface, target) => saved.delete(key(station, actor, target)),
  };
  const onChange = vi.fn();
  const onError = vi.fn();
  const createOwner = () => createAgentDrafts(onChange, onError, port, () => () => undefined);
  return { owner: createOwner(), createOwner, port, saved, onChange, onError };
}

describe('Agent draft adapter of the original encrypted owner', () => {
  it('uses composition revisions for model recovery while cursor writes do not cancel the selected model', async () => {
    const { owner, createOwner } = harness();
    await owner.open(binding, initial);
    const command = create(AgentCommandSchema, { commandId: 'model-change', request: { case: 'conversation', value: {
      idempotencyKey: 'model-change', request: { case: 'update', value: {
        conversationId: 'c1', expectedVersion: 8n, providerId: 'p2', modelName: 'm2',
      } },
    } } });
    await owner.stageModel('c1', command);
    await owner.edit('c1', payload => { payload.turnEventSequence = 31n; payload.readMessageId = 'message-2'; });
    owner.fence();
    const reopened = createOwner();
    await reopened.open(binding, initial);
    await reopened.settleModel('c1', 'model-change', { providerId: 'p2', modelName: 'm2' });
    expect(reopened.get('c1')?.requestSnapshot).toMatchObject({ userInput: '原草稿', provider: 'p2', model: 'm2' });
    await reopened.stageModel('c1', command);
    await reopened.edit('c1', payload => { payload.requestSnapshot!.userInput = '新草稿'; });
    await reopened.edit('c1', payload => { payload.requestSnapshot!.userInput = '原草稿'; });
    await reopened.settleModel('c1', 'model-change', { providerId: 'p3', modelName: 'm3' });
    expect(reopened.get('c1')?.requestSnapshot).toMatchObject({ userInput: '原草稿', provider: 'p2', model: 'm2' });
    expect(reopened.get('c1')?.pendingModelChange).toBeUndefined();
    reopened.fence();
  });
  it('removes a deleted original draft after its prior queued persistence has completed', async () => {
    const { owner, port, saved, createOwner } = harness();
    await owner.open(binding, initial);
    let finish!: () => void;
    vi.mocked(port.save).mockImplementationOnce(envelope => new Promise<void>(resolve => {
      finish = () => {
        saved.set(JSON.stringify([envelope.stationPeerId, envelope.actorPtid, envelope.targetId]), envelope);
        resolve();
      };
    }));
    const writing = owner.edit('c1', draft => { draft.requestSnapshot!.userInput = '删除前草稿'; });
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    const removing = owner.remove(binding.stationPeerId, binding.actorPtid, 'c1');
    finish();
    await writing; await removing;
    expect(saved.size).toBe(0);
    expect(owner.get('c1')).toBeUndefined();
    owner.fence();
    const reopened = createOwner();
    await reopened.open(binding, initial);
    expect(reopened.get('c1')?.requestSnapshot?.userInput).toBe('原草稿');
    reopened.fence();
  });
  it('does not restore a removed conversation from an in-flight encrypted load', async () => {
    const { owner, port, onChange } = harness();
    let finish!: (value: MobileDraftEnvelopeV2 | null) => void;
    vi.mocked(port.load).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const opening = owner.open(binding, initial);
    owner.forget('c1');
    finish(null);
    await opening;
    expect(owner.get('c1')).toBeUndefined();
    expect(onChange).not.toHaveBeenCalled();
    owner.fence();
  });
  it('retains the original pending answer after restart and clears only its matching receipt', async () => {
    const { owner, createOwner } = harness();
    const target: AgentDecisionProjection = { turnId: 't1', toolCallId: 'call-1', approvalId: 'approval-1',
      revision: 3n, decisionId: '', toolName: 'ask_user', arguments: '{}', status: 'waiting' };
    await owner.open(binding, initial);
    await owner.editDecision('c1', target, '确切回答');
    const command = create(AgentCommandSchema, { commandId: 'decision-1', request: { case: 'decision', value: {
      conversationId: 'c1', turnId: 't1', request: { toolCallId: 'call-1', approvalId: 'approval-1',
        expectedRevision: 3n, decisionId: 'decision-1', idempotencyKey: 'decision-1', answer: '确切回答', approved: true },
    } } });
    await owner.stageDecision('c1', command);
    await expect(owner.editDecision('c1', target, '替换答案')).rejects.toThrow('submissionOutcomeUnknown');
    owner.fence();
    const restored = createOwner();
    await restored.open(binding, initial);
    await restored.editDecision('c1', { ...target, turnId: 't2', toolCallId: 'call-2' }, '另一问题的草稿');
    await restored.settleDecision('c1', 'other-receipt', true);
    expect(restored.get('c1')?.decisionDrafts[0].pendingCommand).toEqual(command);
    await restored.settleDecision('c1', 'decision-1', true);
    expect(restored.get('c1')?.decisionDrafts.map(item => item.answer)).toEqual(['', '另一问题的草稿']);
    expect(restored.get('c1')?.requestSnapshot?.userInput).toBe('原草稿');
    restored.fence();
  });

  it('retains a rejected answer and refuses a replacement decision with the same identity', async () => {
    const { owner } = harness();
    await owner.open(binding, initial);
    const command = create(AgentCommandSchema, { commandId: 'decision', request: { case: 'decision', value: {
      conversationId: 'c1', turnId: 't1', request: { toolCallId: 'call', approvalId: 'approval',
        expectedRevision: 2n, idempotencyKey: 'decision', answer: '保留回答', approved: true },
    } } });
    await owner.stageDecision('c1', command);
    const replacement = clone(AgentCommandSchema, command);
    if (replacement.request.case === 'decision') replacement.request.value.request!.answer = '另一个回答';
    await expect(owner.stageDecision('c1', replacement)).rejects.toThrow('submissionOutcomeUnknown');
    await owner.settleDecision('c1', 'decision', false);
    expect(owner.get('c1')?.decisionDrafts[0]).toMatchObject({ answer: '保留回答', pendingCommand: undefined });
    owner.fence();
  });
  it('restores normal typing, independent queue edits and the immutable submitted request', async () => {
    const { owner, createOwner } = harness();
    await owner.open(binding, initial);
    const pending = clone(ExecuteTurnRequestSchema, initial);
    pending.clientIdempotencyKey = 'original-command';
    await owner.stageSubmission('c1', pending);
    await owner.edit('c1', draft => {
      draft.requestSnapshot!.userInput = '继续输入';
      draft.queueEdit = create(AgentQueueEditDraftSchema, {
        originalEntry: create(TurnQueueEntrySchema, { queueEntryId: 'q1', revision: 7n, requestSnapshot: initial }),
        requestSnapshot: { ...initial, userInput: '独立编辑稿' }, wasPaused: true,
      });
    });
    owner.fence();
    const reopened = createOwner();
    await reopened.open(binding, initial);
    expect(reopened.get('c1')).toMatchObject({
      requestSnapshot: { userInput: '继续输入' },
      pendingCommandId: 'original-command', pendingRequest: { userInput: '原草稿' },
      queueEdit: { requestSnapshot: { userInput: '独立编辑稿' }, originalEntry: { revision: 7n } },
    });
    await reopened.confirmSubmission('c1', 'original-command');
    expect(reopened.get('c1')).toMatchObject({
      requestSnapshot: { userInput: '继续输入', attachments: [{ attachmentId: 'file-1' }] },
      pendingCommandId: '', queueEdit: { requestSnapshot: { userInput: '独立编辑稿' } },
    });
    reopened.fence();
  });

  it('clears only the exact accepted composer request and rejects replacement submission identities', async () => {
    const { owner } = harness();
    await owner.open(binding, initial);
    await owner.stageSubmission('c1', { ...initial, clientIdempotencyKey: 'original' });
    await expect(owner.stageSubmission('c1', { ...initial, clientIdempotencyKey: 'replacement' }))
      .rejects.toThrow('submissionOutcomeUnknown');
    await expect(owner.confirmSubmission('c1', 'replacement')).rejects.toThrow('submissionIdentityMismatch');
    await owner.confirmSubmission('c1', 'original');
    expect(owner.get('c1')?.requestSnapshot).toMatchObject({ userInput: '', attachments: [] });
    owner.fence();
  });

  it('retains text on failed persistence and requires successful flush before a write', async () => {
    const { owner, port, onError } = harness();
    await owner.open(binding, initial);
    vi.mocked(port.save).mockRejectedValueOnce(new Error('encrypted owner unavailable'));
    await expect(owner.edit('c1', draft => { draft.requestSnapshot!.userInput = '保存失败仍保留'; }))
      .rejects.toThrow('encrypted owner unavailable');
    await expect(owner.flush('c1')).rejects.toThrow('encrypted owner unavailable');
    expect(owner.get('c1')?.requestSnapshot?.userInput).toBe('保存失败仍保留');
    expect(onError).toHaveBeenCalledOnce();
    await owner.edit('c1', () => undefined);
    await expect(owner.flush('c1')).resolves.toBeUndefined();
    owner.fence();
  });

  it('rejects an old load after an account fence without replacing the new draft', async () => {
    const { owner, port, onChange } = harness();
    let finish!: (value: MobileDraftEnvelopeV2 | null) => void;
    vi.mocked(port.load).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const opening = owner.open(binding, initial);
    owner.fence();
    await owner.open({ ...binding, actorPtid: 'ptid:bob' }, { ...initial, userInput: '新账号' });
    finish(null);
    await expect(opening).rejects.toThrow('scopeSuperseded');
    expect(owner.get('c1')?.requestSnapshot?.userInput).toBe('新账号');
    expect(onChange).toHaveBeenCalledOnce();
    owner.fence();
  });
});
