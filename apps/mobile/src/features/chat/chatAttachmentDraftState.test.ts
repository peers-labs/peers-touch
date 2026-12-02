// @ts-nocheck -- Vitest is supplied by the repository test runner.

import { describe, expect, it } from 'vitest';

import {
  markChatAttachmentDraftsSubmitted,
  markSubmittedChatAttachmentDraftsFailed,
  patchChatAttachmentDraft,
  readyChatAttachmentStages,
  rebindRecoveredChatAttachmentDrafts,
} from './chatAttachmentDraftState';

function attachmentDraft(id: string) {
  return {
    id,
    file: { name: `${id}.png`, type: 'image/png', size: 4 },
    filename: `${id}.png`,
    mimeType: 'image/png',
    previewUrl: `blob:${id}`,
    attempt: 1,
    status: 'uploading',
  };
}

describe('Chat attachment draft state', () => {
  it('preserves a successful attachment when another staging attempt fails', () => {
    const first = attachmentDraft('first');
    const second = attachmentDraft('second');
    const firstStage = {
      stageId: 'stage-first',
      filename: first.filename,
      mimeType: first.mimeType,
      plaintextSize: 4,
      completed: true,
      maxChunkBytes: 1024,
    };

    const withReady = patchChatAttachmentDraft(
      [first, second],
      first.id,
      { status: 'ready', attachment: firstStage },
    );
    const withFailure = patchChatAttachmentDraft(
      withReady,
      second.id,
      { status: 'failed' },
    );

    expect(withFailure[0]).toMatchObject({
      id: 'first',
      status: 'ready',
      attachment: firstStage,
    });
    expect(withFailure[1]).toMatchObject({
      id: 'second',
      status: 'failed',
    });
    expect(readyChatAttachmentStages(withFailure)).toEqual([firstStage]);
  });

  it('keeps source files available for retry after a terminal send failure', () => {
    const source = attachmentDraft('first');
    const ready = patchChatAttachmentDraft([source], source.id, {
      status: 'ready',
      attachment: {
        stageId: 'plaintext-stage-id',
        filename: source.filename,
        mimeType: source.mimeType,
        plaintextSize: 4,
        completed: true,
        maxChunkBytes: 1024,
      },
    });
    const submitted = markChatAttachmentDraftsSubmitted(ready);
    const failed = markSubmittedChatAttachmentDraftsFailed(submitted);

    expect(submitted[0]).toMatchObject({
      status: 'submitted',
      attachment: undefined,
      file: source.file,
    });
    expect(failed[0]).toMatchObject({
      status: 'failed',
      file: source.file,
    });
  });
});

describe('Recovered native stage preview rebinding', () => {
  const stage = {
    stageId: 'native-stage', filename: 'voice.wav', mimeType: 'audio/wav',
    plaintextSize: 16044, completed: true, maxChunkBytes: 1024,
  };
  const fresh = {
    id: stage.stageId, filename: stage.filename, mimeType: stage.mimeType,
    previewUrl: 'chat-file://localhost/fresh', previewHandle: 'fresh-grant',
    status: 'ready', attempt: 0, attachment: stage,
  };
  const retained = {
    ...fresh, id: 'local-picker-id', previewUrl: 'chat-file://localhost/old',
    previewHandle: 'old-grant', attempt: 3, file: { name: 'retained-source' },
  };

  it('replaces an expired same-stage grant without duplicating the retained draft', () => {
    const result = rebindRecoveredChatAttachmentDrafts([retained], [fresh], new Set());
    expect(result.drafts).toEqual([{
      ...fresh, id: retained.id, file: retained.file, attempt: retained.attempt,
    }]);
    expect(result.released).toEqual([retained]);
    expect(readyChatAttachmentStages(result.drafts)).toEqual([stage]);
  });

  it('does not release a grant reused by the refreshed projection', () => {
    const result = rebindRecoveredChatAttachmentDrafts([fresh], [fresh], new Set());
    expect(result.released).toEqual([]);
    expect(result.drafts).toEqual([{ ...fresh, file: undefined }]);
  });

  it('does not revoke a shared handle when only its URL changes', () => {
    const prior = { ...retained, previewHandle: fresh.previewHandle };
    const result = rebindRecoveredChatAttachmentDrafts([prior], [fresh], new Set());
    expect(result.released).toEqual([{ ...prior, previewHandle: undefined }]);
    expect(result.drafts[0].previewHandle).toBe(fresh.previewHandle);
  });

  it('keeps unrelated local uploads and appends an independently recovered stage', () => {
    const upload = attachmentDraft('unrelated-upload');
    const result = rebindRecoveredChatAttachmentDrafts([upload], [fresh], new Set());
    expect(result.drafts).toEqual([upload, fresh]);
    expect(result.released).toEqual([]);
  });

  it.each(['uploading', 'submitted'])('preserves %s intent during a late native read', status => {
    const intent = { ...retained, status };
    const result = rebindRecoveredChatAttachmentDrafts([intent], [fresh], new Set());
    expect(result.drafts).toEqual([intent]);
    expect(result.released).toEqual([fresh]);
  });

  it('does not revive a stage removed while its native grant was being recovered', () => {
    const result = rebindRecoveredChatAttachmentDrafts([], [fresh], new Set([stage.stageId]));
    expect(result.drafts).toEqual([]);
    expect(result.released).toEqual([fresh]);
  });

  it('keeps a failed restoration removable without retaining the invalid old preview', () => {
    const failure = {
      ...fresh, previewUrl: '', previewHandle: undefined, status: 'failed',
    };
    const result = rebindRecoveredChatAttachmentDrafts([retained], [failure], new Set());
    expect(result.drafts[0]).toMatchObject({
      id: retained.id, status: 'failed', previewUrl: '', previewHandle: undefined,
      file: retained.file, attempt: retained.attempt, attachment: stage,
    });
    expect(result.released).toEqual([retained]);
  });
});
