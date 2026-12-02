// @ts-nocheck -- Vitest is supplied by the repository test runner.

import { readFileSync } from 'node:fs';

import { describe, expect, it, vi } from 'vitest';
import { fromBinary, toBinary } from '@bufbuild/protobuf';
import { MobileDraftEnvelopeV2Schema } from '../../gen/proto/domain/mobile/reliability_pb';
import { buildChatDraftEnvelope, readChatDraftEnvelope, isChatComposerDraftEmpty } from './chatDraftEnvelope';
import { recoveredComposerDraft } from './composerRecoveryProjection';
import { rebindRecoveredChatAttachmentDrafts } from './chatAttachmentDraftState';
import ts from 'typescript';

// Execute the production Effect callback, including its async boundaries.
// No copy of the restoration algorithm is used by these race regressions.
function composerRestorationHarness({ retained = false } = {}) {
  const source = ts.createSourceFile('ChatPage.tsx', readFileSync(
    new URL('../../pages/ChatPage.tsx', import.meta.url), 'utf8',
  ), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const callbacks: ts.Node[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && node.expression.getText(source) === 'useEffect'
      && node.arguments[0]?.getText(source).includes('messagingRecoverAttachmentComposer')) {
      callbacks.push(node.arguments[0]);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  expect(callbacks).toHaveLength(1);
  const composerScope = 'account:conversation';
  const scope = `${composerScope}:1`;
  const session = { stationPeerId: 'station-a', actorRef: { ptid: 'alice' } };
  let resolveNative;
  const native = new Promise(resolve => { resolveNative = resolve; });
  const state = {
    draftSessionRef: { current: session },
    draftScopeKey: 'account', activeConversationId: 'conversation',
    messagingActivationGeneration: 1,
    restoredComposerScope: { current: '' },
    initializedComposerScope: { current: retained ? composerScope : '' },
    draftLoadGenerationRef: { current: 0 },
    composingRef: { current: false },
    composerSubmittingRef: { current: false },
    suspendedComposerRef: { current: null },
    replyToMessageUlidRef: { current: '' },
    encryptedAttachmentRefsRef: { current: [] },
    conversationSettingsAttemptRef: { current: 0 },
    conversationSettingsPendingRef: { current: false },
    pendingAttachmentSubmissionRef: { current: null },
    draftValueRef: { current: retained ? 'Retained input' : '' },
    attachmentDraftsRef: { current: [] },
    discardedAttachmentDraftIdsRef: { current: new Set() },
    draftWriteQueueRef: { current: Promise.resolve() },
    draftPort: { load: vi.fn(async () => buildChatDraftEnvelope({
      stationPeerId: session.stationPeerId, actorPtid: session.actorRef.ptid,
    }, 'conversation', {
      text: 'Saved text', replyToMessageId: '', encryptedAttachmentRefs: [],
    }, 1234)) },
    MobileDraftSurfaceKind: { CHAT_COMPOSER: 1 },
    readChatDraftEnvelope, recoveredComposerDraft, rebindRecoveredChatAttachmentDrafts,
    messagingRecoverAttachmentComposer: vi.fn(() => native),
    messagingRestoreAttachmentStage: vi.fn(async ({ stageId }) => ({
      stage: { stageId, filename: `${stageId}.wav`, mimeType: 'audio/wav' },
      assetUrl: `chat-file://localhost/${stageId}`, accessHandle: `grant-${stageId}`,
    })),
    releaseDraftPreview: vi.fn(),
    translateRef: { current: key => key },
    formatChatOperationError: String,
    IDLE_CONVERSATION_SETTINGS_FEEDBACK: {},
  };
  for (const name of [
    'setActionSheetOpen', 'setGroupManageOpen', 'setComposerEmojiOpen',
    'setComposerSubmitting', 'setEditingMessage', 'setReplyToMessageUlid',
    'setEncryptedAttachmentRefs', 'setMessageActionUlid', 'setSelectionActive',
    'setSelectedMessageIds', 'setSelectionBusy', 'setForwardMessageSource',
    'setForwardPendingDestinationId', 'setForwardError', 'setClearHistoryConfirmOpen',
    'setClearHistoryBusy', 'setConversationSettingsState', 'setLocalActionError',
    'setPendingAttachmentSubmission', 'setDraft', 'setThreadRootMessageUlid',
  ]) state[name] = vi.fn();
  state.setAttachmentDrafts = next => {
    state.attachmentDraftsRef.current = typeof next === 'function'
      ? next(state.attachmentDraftsRef.current) : next;
  };
  const code = ts.transpileModule(`return (${callbacks[0].getText(source)});`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const runEffect = () => new Function(...Object.keys(state), code)(...Object.values(state))();
  const cleanup = runEffect();
  return { state, scope, cleanup, resolveNative, runEffect };
}

describe('Chat composer asynchronous restoration', () => {
  const nativeStages = ['old-file', 'old-audio'].map(stageId => ({
    stageId, filename: `${stageId}.wav`, mimeType: 'audio/wav',
  }));

  it('retains new typing while making every unsent native source visible', async () => {
    const { state, scope, resolveNative } = composerRestorationHarness();
    await vi.waitFor(() => expect(state.messagingRecoverAttachmentComposer).toHaveBeenCalledOnce());
    state.draftValueRef.current = 'New input before loading finishes';
    resolveNative({ stages: nativeStages, adoptedMessage: null });
    await vi.waitFor(() => expect(state.restoredComposerScope.current).toBe(scope));
    expect(state.draftValueRef.current).toBe('New input before loading finishes');
    expect(state.setDraft).not.toHaveBeenCalledWith('Saved text');
    expect(state.attachmentDraftsRef.current.map(item => item.attachment.stageId))
      .toEqual(['old-file', 'old-audio']);
  });

  it('retains a new picker upload while restoring earlier completed sources', async () => {
    const { state, scope, resolveNative } = composerRestorationHarness();
    await vi.waitFor(() => expect(state.messagingRecoverAttachmentComposer).toHaveBeenCalledOnce());
    const upload = { id: 'new-picker', filename: 'new.txt', status: 'uploading' };
    state.attachmentDraftsRef.current = [upload];
    resolveNative({ stages: nativeStages, adoptedMessage: null });
    await vi.waitFor(() => expect(state.restoredComposerScope.current).toBe(scope));
    expect(state.attachmentDraftsRef.current[0]).toBe(upload);
    expect(state.attachmentDraftsRef.current.slice(1).map(item => item.id))
      .toEqual(['old-file', 'old-audio']);
    expect(state.draftValueRef.current).toBe('');
  });

  it('restores saved input when no new composer intent exists', async () => {
    const { state, scope, resolveNative } = composerRestorationHarness();
    resolveNative({ stages: nativeStages, adoptedMessage: null });
    await vi.waitFor(() => expect(state.restoredComposerScope.current).toBe(scope));
    expect(state.draftValueRef.current).toBe('Saved text');
    expect(state.attachmentDraftsRef.current).toHaveLength(2);
  });

  it('refreshes a retained view without replacing its current input', async () => {
    const { state, scope, resolveNative } = composerRestorationHarness({ retained: true });
    resolveNative({ stages: nativeStages, adoptedMessage: null });
    await vi.waitFor(() => expect(state.restoredComposerScope.current).toBe(scope));
    expect(state.draftValueRef.current).toBe('Retained input');
    expect(state.setDraft).not.toHaveBeenCalled();
    expect(state.attachmentDraftsRef.current).toHaveLength(2);
  });

  it('renews native preview grants when the mounted account advances its activation generation', async () => {
    const { state, cleanup, resolveNative, runEffect } = composerRestorationHarness();
    resolveNative({ stages: nativeStages, adoptedMessage: null });
    await vi.waitFor(() => expect(state.attachmentDraftsRef.current).toHaveLength(2));
    const oldDrafts = state.attachmentDraftsRef.current;
    state.draftValueRef.current = 'Current unsent text';
    state.replyToMessageUlidRef.current = 'current-reply';
    state.setDraft.mockClear();
    state.setReplyToMessageUlid.mockClear();
    state.messagingRestoreAttachmentStage.mockClear();
    cleanup();
    state.messagingActivationGeneration = 2;
    state.messagingRestoreAttachmentStage.mockImplementation(async ({ stageId }) => ({
      stage: nativeStages.find(stage => stage.stageId === stageId),
      assetUrl: `chat-file://localhost/generation-2/${stageId}`,
      accessHandle: `generation-2-${stageId}`,
    }));
    runEffect();
    await vi.waitFor(() => expect(state.messagingRestoreAttachmentStage).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(state.attachmentDraftsRef.current.every(
      item => item.previewHandle.startsWith('generation-2-'),
    )).toBe(true));
    expect(state.attachmentDraftsRef.current.map(item => item.id)).toEqual(oldDrafts.map(item => item.id));
    expect(state.draftValueRef.current).toBe('Current unsent text');
    expect(state.replyToMessageUlidRef.current).toBe('current-reply');
    expect(state.setDraft).not.toHaveBeenCalled();
    expect(state.setReplyToMessageUlid).not.toHaveBeenCalled();
    for (const old of oldDrafts) {
      expect(state.releaseDraftPreview).toHaveBeenCalledWith(state.draftSessionRef.current, old);
    }
  });

  it('does not renew a settled preview for the same activation generation', async () => {
    const { state, resolveNative, runEffect } = composerRestorationHarness();
    resolveNative({ stages: nativeStages, adoptedMessage: null });
    await vi.waitFor(() => expect(state.attachmentDraftsRef.current).toHaveLength(2));
    state.messagingRestoreAttachmentStage.mockClear();
    runEffect();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(state.messagingRestoreAttachmentStage).not.toHaveBeenCalled();
  });

  it.each(['already editing', 'edit begins during renewal', 'edit ends during renewal'])(
    'renews the current draft owner when %s',
    async transition => {
      const { state, cleanup, resolveNative, runEffect } = composerRestorationHarness();
      resolveNative({ stages: nativeStages, adoptedMessage: null });
      await vi.waitFor(() => expect(state.attachmentDraftsRef.current).toHaveLength(2));
      const oldDrafts = state.attachmentDraftsRef.current;
      const draft = { text: 'Unsent draft', replyToMessageId: 'draft-reply', encryptedAttachmentRefs: [] };
      const beginEdit = () => {
        state.suspendedComposerRef.current = { draft, attachments: oldDrafts };
        state.attachmentDraftsRef.current = [];
        state.draftValueRef.current = 'Current edit text';
        state.replyToMessageUlidRef.current = '';
      };
      if (transition !== 'edit begins during renewal') beginEdit();
      const renewals = new Map();
      state.messagingRestoreAttachmentStage.mockClear();
      state.messagingRestoreAttachmentStage.mockImplementation(({ stageId }) => new Promise(resolve => {
        renewals.set(stageId, () => resolve({
          stage: nativeStages.find(stage => stage.stageId === stageId),
          assetUrl: `chat-file://localhost/generation-2/${stageId}`,
          accessHandle: `generation-2-${stageId}`,
        }));
      }));
      cleanup();
      state.messagingActivationGeneration = 2;
      runEffect();
      await vi.waitFor(() => expect(renewals.size).toBe(2));
      if (transition === 'edit begins during renewal') beginEdit();
      if (transition === 'edit ends during renewal') {
        state.attachmentDraftsRef.current = state.suspendedComposerRef.current.attachments;
        state.suspendedComposerRef.current = null;
        state.draftValueRef.current = draft.text;
        state.replyToMessageUlidRef.current = draft.replyToMessageId;
      }
      state.setDraft.mockClear();
      state.setReplyToMessageUlid.mockClear();
      renewals.forEach(resolve => resolve());
      await vi.waitFor(() => expect(state.restoredComposerScope.current).toBe('account:conversation:2'));
      const current = state.suspendedComposerRef.current?.attachments ?? state.attachmentDraftsRef.current;
      expect(current.map(item => item.previewHandle)).toEqual(
        nativeStages.map(stage => `generation-2-${stage.stageId}`),
      );
      expect(current.map(item => item.id)).toEqual(oldDrafts.map(item => item.id));
      if (state.suspendedComposerRef.current) {
        expect(state.suspendedComposerRef.current.draft).toBe(draft);
        expect(state.attachmentDraftsRef.current).toEqual([]);
        expect(state.draftValueRef.current).toBe('Current edit text');
      } else {
        expect(state.draftValueRef.current).toBe(draft.text);
        expect(state.replyToMessageUlidRef.current).toBe(draft.replyToMessageId);
      }
      expect(state.setDraft).not.toHaveBeenCalled();
      expect(state.setReplyToMessageUlid).not.toHaveBeenCalled();
      for (const old of oldDrafts) {
        expect(state.releaseDraftPreview).toHaveBeenCalledWith(state.draftSessionRef.current, old);
      }
    },
  );

  it('waits for current native activation without resetting the retained composer', async () => {
    const { state, cleanup, resolveNative, runEffect } = composerRestorationHarness();
    resolveNative({ stages: nativeStages, adoptedMessage: null });
    await vi.waitFor(() => expect(state.attachmentDraftsRef.current).toHaveLength(2));
    const retained = state.attachmentDraftsRef.current;
    state.draftValueRef.current = 'Keep editing while suspended';
    cleanup();
    state.messagingActivationGeneration = 0;
    state.messagingRestoreAttachmentStage.mockClear();
    runEffect();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(state.messagingRestoreAttachmentStage).not.toHaveBeenCalled();
    expect(state.attachmentDraftsRef.current).toBe(retained);
    expect(state.draftValueRef.current).toBe('Keep editing while suspended');
  });

  it('releases a superseded generation grant instead of publishing it into the current composer', async () => {
    const { state, cleanup, resolveNative, runEffect } = composerRestorationHarness({ retained: true });
    let resolvePreview;
    state.messagingRestoreAttachmentStage.mockImplementationOnce(() => new Promise(resolve => {
      resolvePreview = resolve;
    }));
    resolveNative({ stages: [nativeStages[0]], adoptedMessage: null });
    await vi.waitFor(() => expect(state.messagingRestoreAttachmentStage).toHaveBeenCalledOnce());
    cleanup();
    state.messagingActivationGeneration = 2;
    state.messagingRestoreAttachmentStage.mockImplementation(async () => ({
      stage: nativeStages[0], assetUrl: 'chat-file://localhost/current',
      accessHandle: 'current-grant',
    }));
    runEffect();
    await vi.waitFor(() => expect(state.attachmentDraftsRef.current[0]?.previewHandle).toBe('current-grant'));
    resolvePreview({
      stage: nativeStages[0], assetUrl: 'chat-file://localhost/superseded',
      accessHandle: 'superseded-grant',
    });
    await vi.waitFor(() => expect(state.releaseDraftPreview).toHaveBeenCalledWith(
      state.draftSessionRef.current, expect.objectContaining({ previewHandle: 'superseded-grant' }),
    ));
    expect(state.attachmentDraftsRef.current).toHaveLength(1);
    expect(state.attachmentDraftsRef.current[0].previewHandle).toBe('current-grant');
    expect(state.restoredComposerScope.current).toBe('account:conversation:2');
  });

  it('does not restore sources after the exact route generation is cancelled', async () => {
    const { state, cleanup, resolveNative } = composerRestorationHarness();
    await vi.waitFor(() => expect(state.messagingRecoverAttachmentComposer).toHaveBeenCalledOnce());
    cleanup();
    resolveNative({ stages: nativeStages, adoptedMessage: null });
    await vi.waitFor(() => expect(state.draftPort.load).toHaveBeenCalledOnce());
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(state.messagingRestoreAttachmentStage).not.toHaveBeenCalled();
    expect(state.attachmentDraftsRef.current).toEqual([]);
    expect(state.restoredComposerScope.current).toBe('');
  });

  it('releases recovered grants when the route changes during preview restoration', async () => {
    const { state, cleanup, resolveNative } = composerRestorationHarness();
    let resolvePreview;
    state.messagingRestoreAttachmentStage.mockImplementationOnce(() => new Promise(resolve => {
      resolvePreview = resolve;
    }));
    resolveNative({ stages: [nativeStages[0]], adoptedMessage: null });
    await vi.waitFor(() => expect(state.messagingRestoreAttachmentStage).toHaveBeenCalledOnce());
    cleanup();
    resolvePreview({
      stage: nativeStages[0], assetUrl: 'chat-file://localhost/late',
      accessHandle: 'late-grant',
    });
    await vi.waitFor(() => expect(state.releaseDraftPreview).toHaveBeenCalledOnce());
    expect(state.releaseDraftPreview).toHaveBeenCalledWith(
      state.draftSessionRef.current, expect.objectContaining({ previewHandle: 'late-grant' }),
    );
    expect(state.attachmentDraftsRef.current).toEqual([]);
    expect(state.restoredComposerScope.current).toBe('');
  });

  it('does not revive a source removed while its preview grant is loading', async () => {
    const { state, scope, resolveNative } = composerRestorationHarness();
    let resolvePreview;
    state.messagingRestoreAttachmentStage.mockImplementationOnce(() => new Promise(resolve => {
      resolvePreview = resolve;
    }));
    resolveNative({ stages: [nativeStages[0]], adoptedMessage: null });
    await vi.waitFor(() => expect(state.messagingRestoreAttachmentStage).toHaveBeenCalledOnce());
    state.discardedAttachmentDraftIdsRef.current.add(nativeStages[0].stageId);
    resolvePreview({
      stage: nativeStages[0], assetUrl: 'chat-file://localhost/removed',
      accessHandle: 'removed-grant',
    });
    await vi.waitFor(() => expect(state.restoredComposerScope.current).toBe(scope));
    expect(state.attachmentDraftsRef.current).toEqual([]);
    expect(state.releaseDraftPreview).toHaveBeenCalledWith(
      state.draftSessionRef.current, expect.objectContaining({ previewHandle: 'removed-grant' }),
    );
  });
});

describe('Mobile Chat draft persistence contract', () => {
  const pageSource = readFileSync(
    new URL('../../pages/ChatPage.tsx', import.meta.url),
    'utf8',
  );
  const envelopeSource = readFileSync(
    new URL('./chatDraftEnvelope.ts', import.meta.url),
    'utf8',
  );

  it('uses the generated exact-scope draft envelope and canonical conversation ID', () => {
    expect(envelopeSource).toMatch(/ChatDraftPayloadSchema/);
    expect(envelopeSource).toMatch(/MobileDraftSurfaceKind\.CHAT_COMPOSER/);
    expect(envelopeSource).toMatch(/targetId,/);
    expect(pageSource).toMatch(/buildChatDraftEnvelope/);
    expect(pageSource).toMatch(/draftPort\.save\(/);
    expect(pageSource).toMatch(/draftPort\.load\(/);
    expect(pageSource).toMatch(/draftPort\.remove\(/);
    expect(pageSource).not.toMatch(/payloadJson|JSON\.stringify\([^)]*draft/);
  });

  it('keeps source IDs separate from encrypted object references', () => {
    expect(envelopeSource).toMatch(/replyToMessageId:\s*draft\.replyToMessageId/);
    expect(envelopeSource).toMatch(
      /draft\.encryptedAttachmentRefs[\s\S]*EncryptedBlobReferenceSchema/,
    );
    expect(pageSource).toMatch(
      /encryptedAttachmentRefs:\s*encryptedAttachmentRefsRef\.current/,
    );
    expect(pageSource).not.toMatch(
      /encryptedAttachmentRefs:\s*attachmentDrafts|blobId:\s*.*stageId/,
    );
  });

  it('roundtrips unsent sources, thread context and a pending send through protobuf', () => {
    const draft = {
      text: 'Unsent text', replyToMessageId: 'reply', threadRootMessageId: 'thread',
      stagedAttachmentIds: ['01ARZ3NDEKTSV4RRFFQ69G5FAV'],
      encryptedAttachmentRefs: ['encrypted-object'], pendingMessageId: 'pending',
    };
    const envelope = buildChatDraftEnvelope({ stationPeerId: 'station-a', actorPtid: 'alice' }, 'conversation-a', draft, 1234);
    const restored = readChatDraftEnvelope(fromBinary(MobileDraftEnvelopeV2Schema, toBinary(MobileDraftEnvelopeV2Schema, envelope)));
    expect(restored).toEqual({ ...draft, savedAtMs: 1234 });
    expect(isChatComposerDraftEmpty({ text: '', replyToMessageId: '', encryptedAttachmentRefs: [],
      stagedAttachmentIds: draft.stagedAttachmentIds })).toBe(false);
  });

  it('recovers completion before envelope save and adoption before envelope update', () => {
    const stage = { stageId: '01ARZ3NDEKTSV4RRFFQ69G5FAV', filename: 'proof.txt',
      mimeType: 'text/plain', plaintextSize: 6, contentKind: 1, durationMs: 0,
      completed: true, maxChunkBytes: 1024 };
    const completed = recoveredComposerDraft(null, { stages: [stage], adoptedMessage: null });
    expect(completed.stagedAttachmentIds).toEqual([stage.stageId]);
    expect(completed.encryptedAttachmentRefs).toEqual([]);
    const adopted = recoveredComposerDraft(completed, { stages: [], adoptedMessage: {
      messageId: 'native-send', plaintext: 'Actual submission', replyToMessageId: 'reply',
      threadRootMessageId: 'thread', attachmentIds: ['encrypted-object'],
    } });
    expect(adopted.pendingMessageId).toBe('native-send');
    expect(adopted.stagedAttachmentIds).toEqual([]);
    expect(adopted.encryptedAttachmentRefs).toEqual(['encrypted-object']);
    expect(adopted.text).toBe('Actual submission');
  });

  it('clears authoritative sends while restoring the unsent draft after an edit', () => {
    expect(pageSource).toMatch(
      /isAuthoritativeMessageProjection[\s\S]*accepted[\s\S]*delivered[\s\S]*read[\s\S]*committed/,
    );
    expect(pageSource).toMatch(
      /isAuthoritativeMessageProjection\([\s\S]*enqueueDraftPersistence\(activeConversationId,\s*\{[\s\S]*encryptedAttachmentRefs:\s*\[\]/,
    );
    expect(pageSource).toMatch(
      /restoreComposerAfterEdit[\s\S]*suspendedComposerRef\.current[\s\S]*enqueueDraftPersistence\(activeConversationId,\s*restored\)/,
    );
    expect(pageSource).not.toMatch(
      /function applySendOutcome[\s\S]*setDraft\(''\)/,
    );
  });
});
