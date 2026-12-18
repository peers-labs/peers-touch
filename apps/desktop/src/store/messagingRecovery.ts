import type { RecoveryProblem } from '@peers-touch/ui-composite/recovery/contract';
import { createDesktopStore } from './createDesktopStore';
import { currentAuthenticatedActorPtid, useSessionStore } from './session';
import { EVENT, eventBus } from '../kernel/events';
import {
  messagingRecoveryService, MessagingRecoveryServiceError,
  type MessagingPendingRecoveryRevision, type MessagingRecoveryBackupResult,
  type MessagingRecoveryIdentity, type MessagingProfileReadiness,
  type MessagingRecoveryRestoreResult, type MessagingRecoveryRevision,
  type MessagingRecoveryLocalState, type MessagingRecoveryExportResult,
} from '../services/messaging-recovery-service';

interface MessagingRecoveryState {
  /** Unknown until an authenticated reading lands; never false-gate startup. */
  readiness: MessagingProfileReadiness | 'unknown';
  scopeVersion: number;
  statusKnown: boolean;
  identity: MessagingRecoveryIdentity | null;
  latest: MessagingRecoveryRevision | null;
  pending: MessagingPendingRecoveryRevision | null;
  exists: boolean;
  protectionReady: boolean | null;
  /** Local-only generation/file-save markers; never contains the phrase/path. */
  localRecovery: MessagingRecoveryLocalState | null;
  exporting: boolean;
  loading: boolean;
  creating: boolean;
  restoring: boolean;
  statusError: string | null;
  operationError: RecoveryProblem | null;
}

interface MessagingRecoveryActions {
  reset(): void;
  clearRestoreError(): void;
  refresh(): Promise<void>;
  createRevision(recoveryPhrase: string): Promise<MessagingRecoveryBackupResult>;
  retryRevision(revisionId: string): Promise<MessagingRecoveryBackupResult>;
  exportFile(recoveryPhrase: string): Promise<MessagingRecoveryExportResult>;
  restoreLatest(recoveryPhrase: string): Promise<MessagingRecoveryRestoreResult>;
}

type MessagingRecoveryStore = MessagingRecoveryState & MessagingRecoveryActions;

const initialState: MessagingRecoveryState = {
  readiness: 'unknown', scopeVersion: 0, statusKnown: false,
  identity: null, latest: null, pending: null, exists: false, protectionReady: null,
  localRecovery: null, exporting: false,
  loading: false, creating: false, restoring: false, statusError: null, operationError: null,
};

let scopeGeneration = 0;
let statusSequence = 0;

export function currentRecoveryScopeGuard(): () => boolean {
  const actorPtid = currentAuthenticatedActorPtid();
  const sessionEpoch = useSessionStore.getState().sessionEpoch;
  const generation = scopeGeneration;
  return () => actorPtid !== null
    && actorPtid === currentAuthenticatedActorPtid()
    && sessionEpoch === useSessionStore.getState().sessionEpoch
    && generation === scopeGeneration;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export const useMessagingRecoveryStore = createDesktopStore<MessagingRecoveryStore>(
  'messagingRecovery',
  (set, get) => {
    async function submitBackup(
      submit: () => Promise<MessagingRecoveryBackupResult>,
      revisionId?: string,
    ): Promise<MessagingRecoveryBackupResult> {
      if (!currentAuthenticatedActorPtid()) throw new Error('authentication required');
      if (get().creating || get().restoring) throw new Error('recovery operation in progress');
      const isCurrent = currentRecoveryScopeGuard();
      statusSequence += 1;
      set({ creating: true, loading: false, operationError: null });
      try {
        const result = await submit();
        if (!isCurrent()) return result;
        statusSequence += 1;
        set({
          exists: true, statusKnown: true, latest: result.backup,
          protectionReady: result.recoveryPoolReady,
          pending: result.recoveryPoolReady ? null : {
            revisionId: result.backup.revision, recoveryEpoch: result.recoveryEpoch,
            receiptVerified: true, issue: result.recoveryIssue,
          },
          operationError: result.recoveryIssue ? {
            operation: 'backup', ...result.recoveryIssue, revisionId: result.backup.revision,
          } : null,
          loading: false, creating: false, statusError: null,
        });
        return result;
      } catch (error) {
        if (isCurrent()) {
          const native = error instanceof MessagingRecoveryServiceError ? error : null;
          const pending = native?.pending ?? get().pending;
          set({
            creating: false, pending,
            operationError: {
              operation: 'backup', message: message(error), stage: native?.stage,
              revisionId: pending?.revisionId ?? revisionId,
            },
          });
          // Reconciliation may prove that this same operation completed.
          // Set the failure first so it cannot be re-applied after that proof.
          try { await get().refresh(); } catch { /* Last confirmed state is retained. */ }
        }
        throw error;
      }
    }

    return {
      ...initialState,

      reset(): void {
        scopeGeneration += 1;
        statusSequence += 1;
        set({ ...initialState, scopeVersion: scopeGeneration });
      },

      clearRestoreError(): void {
        if (get().operationError?.operation === 'restore') set({ operationError: null });
      },

      async refresh(): Promise<void> {
        if (!currentAuthenticatedActorPtid()) { get().reset(); return; }
        const scopeCurrent = currentRecoveryScopeGuard();
        const sequence = ++statusSequence;
        const isCurrent = () => scopeCurrent() && sequence === statusSequence;
        set({ loading: true });
        try {
          const status = await messagingRecoveryService.status();
          if (!isCurrent()) return;
          const old = get();
          const pending = status.pending ? {
            ...status.pending,
            issue: status.recoveryIssue ?? (old.pending?.revisionId === status.pending.revisionId
              ? old.pending.issue : undefined),
          } : null;
          const completed = old.operationError?.operation === 'backup'
            && old.operationError.revisionId === status.latest?.revision
            && !pending && status.protectionReady === true;
          set({
            readiness: status.readiness, statusKnown: true,
            identity: status.identity, latest: status.latest, pending, exists: status.exists,
            protectionReady: status.protectionReady ?? (
              old.latest?.revision === status.latest?.revision ? old.protectionReady : null),
            localRecovery: status.localRecovery ?? old.localRecovery,
            statusError: status.recoveryIssue?.message ?? null,
            operationError: completed ? null : old.operationError,
            loading: false,
          });
        } catch (error) {
          if (isCurrent()) set({ loading: false, statusError: message(error) });
          throw error;
        }
      },

      createRevision(recoveryPhrase) {
        return submitBackup(() => messagingRecoveryService.createRevision(recoveryPhrase));
      },

      retryRevision(revisionId) {
        return submitBackup(() => messagingRecoveryService.retryRevision(revisionId), revisionId);
      },

      async exportFile(recoveryPhrase): Promise<MessagingRecoveryExportResult> {
        if (!currentAuthenticatedActorPtid()) throw new Error('authentication required');
        if (get().exporting || get().creating || get().restoring) {
          throw new Error('recovery operation in progress');
        }
        const isCurrent = currentRecoveryScopeGuard();
        set({ exporting: true, operationError: null });
        try {
          const result = await messagingRecoveryService.exportRecoveryFile(recoveryPhrase);
          if (!isCurrent()) return result;
          if (!result.cancelled) {
            const now = result.savedAtUnixMs ?? Date.now();
            set({
              localRecovery: {
                phraseGenerated: true,
                phraseGeneratedAtUnixMs: get().localRecovery?.phraseGeneratedAtUnixMs ?? now,
                backupFileSaved: true,
                backupFileSavedAtUnixMs: now,
              },
            });
          }
          return result;
        } catch (error) {
          if (isCurrent()) {
            set({
              operationError: { operation: 'backup', message: message(error) },
            });
          }
          throw error;
        } finally {
          if (isCurrent()) set({ exporting: false });
        }
      },

      async restoreLatest(recoveryPhrase): Promise<MessagingRecoveryRestoreResult> {
        if (!currentAuthenticatedActorPtid()) throw new Error('authentication required');
        if (get().creating || get().restoring) throw new Error('recovery operation in progress');
        if (get().pending) throw new Error('Finish the pending backup before restoring');
        const isCurrent = currentRecoveryScopeGuard();
        statusSequence += 1;
        set({ restoring: true, loading: false, operationError: null });
        let result: MessagingRecoveryRestoreResult;
        try {
          result = await messagingRecoveryService.restoreLatest(recoveryPhrase);
          if (!isCurrent()) return result;
          if (result.actorPtid !== currentAuthenticatedActorPtid()
            || !result.profileId?.trim() || !result.stationPeerId?.trim() || !result.deviceId?.trim()) {
            throw new Error('messaging recovery activation binding is invalid');
          }
          eventBus.publish(EVENT.MESSAGING_PROFILE_ACTIVATED, {
            actorPtid: result.actorPtid, sessionEpoch: useSessionStore.getState().sessionEpoch,
            profileId: result.profileId, stationPeerId: result.stationPeerId, endpointId: result.deviceId,
          });
          if (!isCurrent()) return result;
          set({ operationError: null });
        } catch (error) {
          if (isCurrent()) set({
            restoring: false, operationError: { operation: 'restore', message: message(error) },
          });
          throw error;
        }
        // Restore has committed. A subsequent status failure is a read problem,
        // never a reason to repeat the destructive restore command.
        try { await get().refresh(); } catch { /* Separate status feedback owns this failure. */ }
        if (isCurrent()) set({ restoring: false });
        return result;
      },
    };
  },
);
