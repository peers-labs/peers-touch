import { invoke } from '@tauri-apps/api/core';

import { log } from '../utils/logger';
import { recoveryStages, type RecoveryIssue, type RecoveryStage } from '@peers-touch/ui-composite/recovery/contract';

interface RustAppResult<T> {
  ok: boolean;
  data?: {
    command: string;
    status: string;
  };
  error?: {
    code?: string;
    message?: string;
    details?: unknown;
  };
  raw?: T;
}

export interface MessagingRecoveryIdentity {
  ready: boolean;
  ptid: string;
  deviceId: string;
  fingerprint: string;
}

export interface MessagingRecoveryRevision {
  backupId: string;
  revision: string;
  formatVersion: number;
  createdAtUnixMs: number;
  blobSizeBytes: number;
}

/**
 * Typed messaging profile readiness reported by the Station-bound engine
 * registry:
 * - active: a messaging engine owns this account (normal state);
 * - recovery_required: actor identity continuity rejected engine activation
 *   (new/reinstalled device); messaging surfaces must project recovery,
 *   never a half-working shell;
 * - inactive: no engine and no continuity rejection yet (transient startup).
 */
export type MessagingProfileReadiness =
  | 'active'
  | 'recovery_required'
  | 'inactive';

export interface MessagingRecoveryLocalState {
  phraseGenerated: boolean;
  phraseGeneratedAtUnixMs?: number | null;
  backupFileSaved: boolean;
  backupFileSavedAtUnixMs?: number | null;
}

export interface MessagingRecoveryStatus {
  readiness: MessagingProfileReadiness;
  identity: MessagingRecoveryIdentity | null;
  exists: boolean;
  latest: MessagingRecoveryRevision | null;
  pending?: MessagingPendingRecoveryRevision | null;
  protectionReady?: boolean | null;
  recoveryIssue?: RecoveryIssue | null;
  localRecovery?: MessagingRecoveryLocalState | null;
}

export interface MessagingRecoveryExportResult {
  cancelled: boolean;
  fileName?: string;
  revisionId?: string;
  savedAtUnixMs?: number;
}

export interface MessagingPendingRecoveryRevision {
  revisionId: string;
  recoveryEpoch: number;
  receiptVerified: boolean;
  issue?: RecoveryIssue | null;
}

export interface MessagingRecoveryBackupResult {
  backup: MessagingRecoveryRevision;
  recoveryEpoch: number;
  recoveryPoolReady: boolean;
  recoveryIssue?: RecoveryIssue | null;
}

export interface MessagingRecoveryRestoreResult {
  backup: MessagingRecoveryRevision;
  recoveryEpoch: number;
  messageCount: number;
  conversationCount: number;
  attachmentCount: number;
  verifiedFingerprintCount: number;
  actorPtid: string;
  profileId: string;
  stationPeerId: string;
  deviceId: string;
  fingerprint: string;
  conversations: unknown[];
  attachments: unknown[];
  verifiedFingerprints: unknown[];
}

export class MessagingRecoveryServiceError extends Error {
  readonly command: string;
  readonly code: string;
  readonly stage?: RecoveryStage;
  readonly pending?: MessagingPendingRecoveryRevision;

  constructor(command: string, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'MessagingRecoveryServiceError';
    this.command = command;
    this.code = code;
    if (details && typeof details === 'object') {
      const value = details as Record<string, unknown>;
      if (recoveryStages.includes(value.recoveryStage as RecoveryStage)) {
        this.stage = value.recoveryStage as RecoveryStage;
      }
      if (typeof value.pendingRevision === 'string' && value.pendingRevision.trim()
        && typeof value.recoveryEpoch === 'number' && Number.isSafeInteger(value.recoveryEpoch)
        && value.recoveryEpoch > 0 && typeof value.receiptVerified === 'boolean') {
        this.pending = {
          revisionId: value.pendingRevision, recoveryEpoch: value.recoveryEpoch,
          receiptVerified: value.receiptVerified,
        };
      }
    }
  }
}

async function invokeRecovery<T>(
  command: string,
  payload?: Record<string, unknown>,
): Promise<T> {
  const startedAt = Date.now();
  try {
    const result = payload
      ? await invoke<RustAppResult<unknown>>(command, payload)
      : await invoke<RustAppResult<unknown>>(command);
    if (!result.ok || !result.data) {
      throw new MessagingRecoveryServiceError(
        command,
        result.error?.code ?? 'INTERNAL_ERROR',
        result.error?.message ?? `${command} failed`,
        result.error?.details,
      );
    }
    log.info('messaging-recovery', `${command} completed`, {
      elapsedMs: Date.now() - startedAt,
    });
    return JSON.parse(result.data.status) as T;
  } catch (error) {
    if (error instanceof MessagingRecoveryServiceError) throw error;
    throw new MessagingRecoveryServiceError(
      command,
      'INTERNAL_ERROR',
      error instanceof Error ? error.message : String(error),
    );
  }
}

export const messagingRecoveryService = {
  status(): Promise<MessagingRecoveryStatus> {
    return invokeRecovery('messaging_recovery_status');
  },

  listRevisions(limit = 5): Promise<{ backups: MessagingRecoveryRevision[] }> {
    return invokeRecovery('messaging_recovery_list_revisions', { limit });
  },

  generatePhrase(): Promise<{ words: string[]; wordCount: number }> {
    return invokeRecovery('messaging_recovery_generate_phrase');
  },

  exportRecoveryFile(recoveryPhrase: string): Promise<MessagingRecoveryExportResult> {
    return invokeRecovery('messaging_recovery_export_file', {
      input: { recoveryPhrase },
    });
  },

  createRevision(recoveryPhrase: string): Promise<MessagingRecoveryBackupResult> {
    return invokeRecovery('messaging_recovery_create_revision', {
      input: { recoveryPhrase },
    });
  },

  retryRevision(revisionId: string): Promise<MessagingRecoveryBackupResult> {
    return invokeRecovery('messaging_recovery_create_revision', {
      input: { retryRevisionId: revisionId },
    });
  },

  createAcceptanceRevision(): Promise<MessagingRecoveryBackupResult> {
    return invokeRecovery('messaging_recovery_acceptance_create_revision');
  },

  restoreLatest(recoveryPhrase: string): Promise<MessagingRecoveryRestoreResult> {
    return invokeRecovery('messaging_recovery_restore_latest', { recoveryPhrase });
  },
} as const;
