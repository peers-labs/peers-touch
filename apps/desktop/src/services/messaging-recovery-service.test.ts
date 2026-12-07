import { invoke } from '@tauri-apps/api/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { messagingRecoveryService, MessagingRecoveryServiceError } from './messaging-recovery-service';

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(),
}));

describe('messagingRecoveryService', () => {
  const invokeMock = vi.mocked(invoke);

  beforeEach(() => {
    invokeMock.mockReset();
  });

  it('preserves failed stage and reserved revision without a command prefix in user feedback', async () => {
    invokeMock.mockResolvedValue({ ok: false, error: {
      code: 'UNAVAILABLE', message: 'Station did not confirm the upload',
      details: { recoveryStage: 'receipt', pendingRevision: 'reserved', recoveryEpoch: 3, receiptVerified: false },
    } });
    await expect(messagingRecoveryService.retryRevision('reserved')).rejects.toMatchObject({
      message: 'Station did not confirm the upload', stage: 'receipt',
      pending: { revisionId: 'reserved', recoveryEpoch: 3, receiptVerified: false },
    });
    expect(invokeMock).toHaveBeenCalledWith('messaging_recovery_create_revision', {
      input: { retryRevisionId: 'reserved' },
    });
  });

  it('ignores malformed error metadata instead of treating it as a pending backup', () => {
    const error = new MessagingRecoveryServiceError('create', 'INTERNAL_ERROR', 'failure', {
      recoveryStage: 'invented', pendingRevision: 'reserved', recoveryEpoch: null,
    });
    expect(error.stage).toBeUndefined();
    expect(error.pending).toBeUndefined();
  });

  it('creates a canonical revision from only the recovery phrase', async () => {
    invokeMock.mockResolvedValue({
      ok: true,
      data: {
        status: JSON.stringify({
          backup: {
            backupId: 'revision-1',
            revision: 'revision-1',
            formatVersion: 1,
            createdAtUnixMs: 10,
            blobSizeBytes: 20,
          },
          recoveryEpoch: 3,
          messageCount: 1,
          conversationCount: 1,
          attachmentCount: 1,
          verifiedFingerprintCount: 1,
        }),
      },
    });

    const result = await messagingRecoveryService.createRevision('twenty four words');

    expect(result.backup.revision).toBe('revision-1');
    expect(result.recoveryEpoch).toBe(3);
    expect(invokeMock).toHaveBeenCalledWith('messaging_recovery_create_revision', {
      input: { recoveryPhrase: 'twenty four words' },
    });
  });

  it('creates an Acceptance revision without exposing a recovery phrase', async () => {
    invokeMock.mockResolvedValue({
      ok: true,
      data: {
        status: JSON.stringify({
          backup: {
            backupId: 'revision-acceptance',
            revision: 'revision-acceptance',
            formatVersion: 1,
            createdAtUnixMs: 15,
            blobSizeBytes: 25,
          },
          recoveryEpoch: 4,
          messageCount: 1,
          conversationCount: 1,
          attachmentCount: 1,
          verifiedFingerprintCount: 1,
        }),
      },
    });

    const result = await messagingRecoveryService.createAcceptanceRevision();

    expect(result.recoveryEpoch).toBe(4);
    expect(invokeMock).toHaveBeenCalledWith(
      'messaging_recovery_acceptance_create_revision',
    );
  });

  it('restores the latest canonical revision', async () => {
    invokeMock.mockResolvedValue({
      ok: true,
      data: {
        status: JSON.stringify({
          backup: {
            backupId: 'revision-2',
            revision: 'revision-2',
            formatVersion: 1,
            createdAtUnixMs: 20,
            blobSizeBytes: 30,
          },
          deviceId: 'fresh-device',
          fingerprint: 'actor-fingerprint',
          messageCount: 3,
          conversationCount: 1,
          attachmentCount: 1,
          verifiedFingerprintCount: 1,
          conversations: [],
          attachments: [],
          verifiedFingerprints: [],
        }),
      },
    });

    const result = await messagingRecoveryService.restoreLatest('twenty four words');

    expect(result.deviceId).toBe('fresh-device');
    expect(invokeMock).toHaveBeenCalledWith('messaging_recovery_restore_latest', {
      recoveryPhrase: 'twenty four words',
    });
  });
});
