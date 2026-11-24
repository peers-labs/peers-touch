import { createDesktopStore } from './createDesktopStore';
import { currentAuthenticatedActorPtid, useSessionStore } from './session';
import { EVENT, eventBus } from '../kernel/events';
import {
  messagingRecoveryService,
  type MessagingPendingRecoveryRevision,
  type MessagingRecoveryBackupResult,
  type MessagingRecoveryIdentity,
  type MessagingProfileReadiness,
  type MessagingRecoveryRestoreResult,
  type MessagingRecoveryRevision,
} from '../services/messaging-recovery-service';

interface MessagingRecoveryState {
  /**
   * Typed engine readiness. `unknown` means no authenticated status read has
   * landed yet; UI must never project the recovery gate before the first
   * confirmed reading (normal activation passes through inactive briefly).
   */
  readiness: MessagingProfileReadiness | 'unknown';
  identity: MessagingRecoveryIdentity | null;
  latest: MessagingRecoveryRevision | null;
  pending: MessagingPendingRecoveryRevision | null;
  exists: boolean;
  loading: boolean;
  creating: boolean;
  restoring: boolean;
  error: string | null;
}

interface MessagingRecoveryActions {
  reset(): void;
  refresh(): Promise<void>;
  createRevision(recoveryPhrase: string): Promise<MessagingRecoveryBackupResult>;
  retryRevision(revisionId: string): Promise<MessagingRecoveryBackupResult>;
  restoreLatest(recoveryPhrase: string): Promise<MessagingRecoveryRestoreResult>;
}

type MessagingRecoveryStore = MessagingRecoveryState & MessagingRecoveryActions;

const initialState: MessagingRecoveryState = {
  readiness: 'unknown',
  identity: null,
  latest: null,
  pending: null,
  exists: false,
  loading: false,
  creating: false,
  restoring: false,
  error: null,
};

let scopeGeneration = 0;
let statusSequence = 0;

function currentScopeGuard(): () => boolean {
  const actorPtid = currentAuthenticatedActorPtid();
  const sessionEpoch = useSessionStore.getState().sessionEpoch;
  const generation = scopeGeneration;
  return () => actorPtid !== null
    && actorPtid === currentAuthenticatedActorPtid()
    && sessionEpoch === useSessionStore.getState().sessionEpoch
    && generation === scopeGeneration;
}

export const useMessagingRecoveryStore = createDesktopStore<MessagingRecoveryStore>(
  'messagingRecovery',
  (set, get) => {
    async function submitBackup(
      submit: () => Promise<MessagingRecoveryBackupResult>,
    ): Promise<MessagingRecoveryBackupResult> {
      if (!currentAuthenticatedActorPtid()) throw new Error('authentication required');
      if (get().creating || get().restoring) throw new Error('recovery operation in progress');
      const isCurrent = currentScopeGuard();
      statusSequence += 1;
      set({ creating: true, loading: false, error: null });
      try {
        const result = await submit();
        if (!isCurrent()) return result;
        statusSequence += 1;
        set({
          exists: true,
          latest: result.backup,
          pending: result.recoveryPoolReady ? null : {
            revisionId: result.backup.revision,
            recoveryEpoch: result.recoveryEpoch,
            receiptVerified: true,
          },
          loading: false,
          creating: false,
        });
        return result;
      } catch (error) {
        if (isCurrent()) {
          try { await get().refresh(); } catch { /* An unavailable Station leaves the last pending state intact. */ }
          if (isCurrent()) {
            set({ creating: false, error: error instanceof Error ? error.message : String(error) });
          }
        }
        throw error;
      }
    }

    return {
    ...initialState,

    reset(): void {
      scopeGeneration += 1;
      set({ ...initialState });
    },

    async refresh(): Promise<void> {
      if (!currentAuthenticatedActorPtid()) {
        scopeGeneration += 1;
        set({ ...initialState });
        return;
      }
      const scopeCurrent = currentScopeGuard();
      const sequence = ++statusSequence;
      const isCurrent = () => scopeCurrent() && sequence === statusSequence;
      set({ loading: true, error: null });
      try {
        const status = await messagingRecoveryService.status();
        if (!isCurrent()) return;
        set({
          readiness: status.readiness,
          identity: status.identity,
          latest: status.latest,
          pending: status.pending ?? null,
          exists: status.exists,
          loading: false,
        });
      } catch (error) {
        if (isCurrent()) {
          // A status read failure must not masquerade as a continuity
          // conflict: keep readiness unknown so the shell never false-gates.
          set({
            readiness: 'unknown',
            identity: null,
            latest: null,
            exists: false,
            loading: false,
            error: error instanceof Error ? error.message : String(error),
          });
        }
        throw error;
      }
    },

    createRevision(recoveryPhrase) {
      return submitBackup(() => messagingRecoveryService.createRevision(recoveryPhrase));
    },

    retryRevision(revisionId) {
      return submitBackup(() => messagingRecoveryService.retryRevision(revisionId));
    },

    async restoreLatest(recoveryPhrase): Promise<MessagingRecoveryRestoreResult> {
      if (!currentAuthenticatedActorPtid()) throw new Error('authentication required');
      const isCurrent = currentScopeGuard();
      set({ restoring: true, error: null });
      try {
        const result = await messagingRecoveryService.restoreLatest(recoveryPhrase);
        if (!isCurrent()) return result;
        if (
          result.actorPtid !== currentAuthenticatedActorPtid()
          || !result.profileId?.trim()
          || !result.stationPeerId?.trim()
          || !result.deviceId?.trim()
        ) throw new Error('messaging recovery activation binding is invalid');
        eventBus.publish(EVENT.MESSAGING_PROFILE_ACTIVATED, {
          actorPtid: result.actorPtid,
          sessionEpoch: useSessionStore.getState().sessionEpoch,
          profileId: result.profileId,
          stationPeerId: result.stationPeerId,
          endpointId: result.deviceId,
        });
        statusSequence += 1;
        const status = await messagingRecoveryService.status();
        if (!isCurrent()) return result;
        set({
          identity: status.identity,
          exists: status.exists,
          latest: status.latest,
          pending: status.pending ?? null,
          loading: false,
          restoring: false,
        });
        return result;
      } catch (error) {
        if (isCurrent()) {
          set({
            restoring: false,
            error: error instanceof Error ? error.message : String(error),
          });
        }
        throw error;
      }
    },
    };
  },
);
