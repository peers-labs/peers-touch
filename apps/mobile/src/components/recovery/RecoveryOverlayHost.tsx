/**
 * RecoveryOverlayHost — W6D root component for recovery overlays.
 *
 * Subscribes to the RecoveryProjection and renders app-level recovery
 * surfaces. Route-owned runtime failures and background reconciliation remain
 * local instead of stacking global notices.
 */

import { useCallback, useEffect, useState } from 'react';

import {
  getMobileLifecycleKernel,
  useLifecycleKernel,
  type LifecycleKernelState,
  type MobileLaunchState,
} from '../../app/lifecycle';
import { useMobileI18n } from '../../app/mobileI18n';
import { useMobileNavigationStore } from '../../app/navigation';
import {
  recoveryStateForFixture,
  setRecoverySurfaceFixture,
  useRecoverySurfaceFixture,
} from '../../acceptance/recoverySurfaceFixture';
import {
  applyReliabilityCommandRecoveryAction,
  applyLegacyReliabilityDisposition,
  resetAllLocalReliabilityData,
  type ReliabilityCommandRecoveryAction,
} from '../../runtimes/commandRuntime';
import {
  getRecoveryProjection,
  type DeviceLocalFlagState,
  type RecoveryProjectionSnapshot,
  type RecoveryState,
  type SessionMismatchState,
} from '../../runtimes/recoveryProjection';
import {
  preflightActiveMessagingIdentityRecovery,
  recoverActiveMessagingIdentity,
} from '../../runtimes/messagingRuntime';
import { startMobileDeviceLink } from '../../runtimes/deviceLinkRuntime';

import { ActorIdentityRecoveryOverlay } from './ActorIdentityRecoveryOverlay';
import { DraftRestoreOverlay } from './DraftRestoreOverlay';
import {
  CommandRecoveryPanel,
} from './CommandRecoveryPanel';
import {
  LegacyReliabilityRecoveryOverlay,
  type LegacyReliabilityRecoveryAction,
} from './LegacyReliabilityRecoveryOverlay';
import { ReliabilityResetRecoveryOverlay } from './ReliabilityResetRecoveryOverlay';
import { CapacityWarning } from './CapacityWarning';
import { SessionMismatchOverlay } from './SessionMismatchOverlay';
import { DeviceLocalBar } from './DeviceLocalBar';
import { WriteRevocationNotice } from './WriteRevocationNotice';
import { SessionRestoreNotice } from './SessionRestoreNotice';

interface RecoveryOverlayHostProps {
  readonly onReAuthenticate: (
    state: SessionMismatchState,
  ) => Promise<void>;
  readonly onSwitchStation: () => Promise<void>;
  readonly onRetryDeviceLocal: (
    state: DeviceLocalFlagState,
  ) => Promise<void>;
}

export function visibleRecoveryStates(
  states: readonly RecoveryState[],
  launchState: MobileLaunchState,
): readonly RecoveryState[] {
  const actorIdentityRecovery = states.find(
    (state) => state.kind === 'actor-identity-recovery',
  );
  if (actorIdentityRecovery) return [actorIdentityRecovery];
  const appLevelStates = states.filter((state) => !(
    state.kind === 'event-overflow-reconcile'
    || state.kind === 'deferred-capability'
    // Drafts are owned by their entity (a conversation composer, a Moment
    // composer or a specific Agent task). The startup aggregate must not occupy
    // the global view; each owner restores its own draft on open via the
    // DraftRestorationPort. The overlay itself remains reachable through the
    // acceptance fixture path. See UX methodology §2.10.
    || state.kind === 'draft-restore-pending'
    || (
      state.kind === 'write-revocation'
      && !state.admission.open
      && (
        state.admission.reason === 'runtime_suspended'
        || state.admission.reason === 'resync-required'
        || state.admission.reason === 'cursor-repair'
      )
    )
  ));
  const eligibleStates = launchState !== 'access-gate-chain'
    ? appLevelStates
    : appLevelStates.filter((state) => !(
        state.kind === 'device-local-flag'
        && state.reason === 'session-expired'
      ));
  return eligibleStates;
}

export function bindDeferredCapabilityProjection(
  getState: () => LifecycleKernelState,
  subscribe: (listener: () => void) => () => void,
  report: (state: LifecycleKernelState) => void,
): () => void {
  const sync = () => report(getState());
  sync();
  return subscribe(sync);
}

export function RecoveryOverlayHost({
  onReAuthenticate,
  onSwitchStation,
  onRetryDeviceLocal,
}: RecoveryOverlayHostProps) {
  const { t } = useMobileI18n();
  const lifecycle = useLifecycleKernel();
  const fixture = useRecoverySurfaceFixture();
  const tabBarVisible = useMobileNavigationStore(
    (state) => state.detailStack.length === 0,
  );
  const recoveryRuntimeStatus =
    lifecycle.runtimes.get('recovery-projection')?.status;
  const [snapshot, setSnapshot] = useState<RecoveryProjectionSnapshot>(
    () => getRecoveryProjection().getSnapshot(),
  );

  useEffect(() => {
    const kernel = getMobileLifecycleKernel();
    const projection = getRecoveryProjection();
    const unsubscribeProjection = projection.subscribe(setSnapshot);
    setSnapshot(projection.getSnapshot());
    const unsubscribeLifecycle = bindDeferredCapabilityProjection(
      () => kernel.getState(),
      (listener) => kernel.subscribe(listener),
      (state) => projection.reportDeferredCapabilities(state),
    );
    return () => {
      unsubscribeLifecycle();
      unsubscribeProjection();
    };
  }, [lifecycle.generation, recoveryRuntimeStatus]);

  const handleLegacyReliabilityAction = useCallback(
    async (action: LegacyReliabilityRecoveryAction) => {
      const projection = getRecoveryProjection();
      if (action === 'retain') {
        const result = await applyLegacyReliabilityDisposition('retain');
        projection.reportLegacyReliabilityRecovery(
          result.archivedLegacyFiles,
          true,
        );
        return;
      }

      if (action === 'discard-legacy') {
        await applyLegacyReliabilityDisposition('discard-legacy');
      } else {
        await resetAllLocalReliabilityData();
      }
      projection.clearLegacyReliabilityRecovery();
      await getMobileLifecycleKernel().restartRuntimeGraph(
        'reliability-recovery',
      );
    },
    [],
  );

  const retryInterruptedReliabilityReset = useCallback(async () => {
    await resetAllLocalReliabilityData();
    const projection = getRecoveryProjection();
    projection.clearReliabilityResetRecovery();
    projection.clearLegacyReliabilityRecovery();
    await getMobileLifecycleKernel().restartRuntimeGraph(
      'reliability-recovery',
    );
  }, []);

  const handleCommandRecoveryAction = useCallback(
    async (
      state: Extract<RecoveryState, { kind: 'command-recovery' }>,
      action: ReliabilityCommandRecoveryAction,
    ) => {
      await applyReliabilityCommandRecoveryAction(action, state.commands);
    },
    [],
  );

  const recoverActorIdentity = useCallback(async () => {
    await recoverActiveMessagingIdentity();
    getRecoveryProjection().clearActorIdentityRecovery();
    await getMobileLifecycleKernel().restartRuntimeGraph('app-resume');
  }, []);

  // Check whether the Station actually holds a recovery revision before
  // offering the 24-word path. A missing revision means the original device
  // never uploaded a backup, so the phrase dialog would lead nowhere.
  const [actorIdentityBackup, setActorIdentityBackup] = useState<{
    checking: boolean;
    available: boolean | null;
    error: boolean;
  }>({ checking: false, available: null, error: false });

  const renderState = useCallback(
    (state: RecoveryState) => {
      const key = fixture.surfaceId
        ? `${state.kind}:${fixture.revision}`
        : state.kind;
      switch (state.kind) {
        case 'legacy-reliability-recovery':
          return (
            <LegacyReliabilityRecoveryOverlay
              key={key}
              state={state}
              t={t}
              onAction={handleLegacyReliabilityAction}
            />
          );
        case 'reliability-reset-recovery':
          return (
            <ReliabilityResetRecoveryOverlay
              key={key}
              t={t}
              onRetry={retryInterruptedReliabilityReset}
            />
          );
        case 'draft-restore-pending':
          return (
            <DraftRestoreOverlay
              key={key}
              state={state}
              t={t}
              forceActionFailed={
                fixture.surfaceId === 'recovery.draft-restore-failed'
              }
            />
          );
        case 'command-recovery':
          return (
            <CommandRecoveryPanel
              key={key}
              state={state}
              t={t}
              onAction={(action) => handleCommandRecoveryAction(state, action)}
            />
          );
        case 'capacity-read-only':
          return <CapacityWarning key={key} state={state} t={t} />;
        case 'session-mismatch':
          return (
            <SessionMismatchOverlay
              key={key}
              state={state}
              t={t}
              onReAuthenticate={onReAuthenticate}
              onSwitchStation={onSwitchStation}
            />
          );
        case 'actor-identity-recovery':
          return (
            <ActorIdentityRecoveryOverlay
              key={key}
              t={t}
              onRecover={recoverActorIdentity}
              onSwitchStation={onSwitchStation}
              onLinkDevice={() => void startMobileDeviceLink()}
              backupAvailable={actorIdentityBackup.available}
              backupChecking={actorIdentityBackup.checking}
              backupCheckError={actorIdentityBackup.error}
            />
          );
        case 'device-local-flag':
          return (
            <DeviceLocalBar
              key={key}
              state={state}
              t={t}
              onRetry={onRetryDeviceLocal}
              onChangeStation={onSwitchStation}
            />
          );
        case 'write-revocation':
          return <WriteRevocationNotice key={key} t={t} />;
        default:
          return null;
      }
    },
    [
      actorIdentityBackup,
      handleLegacyReliabilityAction,
      handleCommandRecoveryAction,
      fixture.revision,
      fixture.surfaceId,
      onReAuthenticate,
      onRetryDeviceLocal,
      onSwitchStation,
      retryInterruptedReliabilityReset,
      recoverActorIdentity,
      t,
    ],
  );

  const fixtureState = recoveryStateForFixture(fixture.surfaceId);
  const visibleStates = fixture.surfaceId
    ? (fixtureState ? [fixtureState] : [])
    : visibleRecoveryStates(
        snapshot.states,
        lifecycle.launchState,
      );
  const actorIdentityRecoveryVisible = visibleStates.some(
    (state) => state.kind === 'actor-identity-recovery',
  );

  useEffect(() => {
    // Fixture surfaces render without a native runtime; skip preflight there.
    if (!actorIdentityRecoveryVisible || fixture.surfaceId) return;
    let cancelled = false;
    setActorIdentityBackup({ checking: true, available: null, error: false });
    void preflightActiveMessagingIdentityRecovery()
      .then((available) => {
        if (!cancelled) {
          setActorIdentityBackup({ checking: false, available, error: false });
        }
      })
      .catch(() => {
        // Network/scope failure: fail open to the phrase path so a transient
        // Station error never permanently hides recovery.
        if (!cancelled) {
          setActorIdentityBackup({ checking: false, available: null, error: true });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [actorIdentityRecoveryVisible, fixture.surfaceId]);

  // Session restore is fixture-only and has no runtime recovery state, so it
  // renders after every hook above has run unconditionally (Rules of Hooks).
  if (fixture.surfaceId === 'recovery.session-valid-restore') {
    return (
      <div
        className="recovery-overlay-host"
        data-launch-state={lifecycle.launchState}
        data-tabbar-visible={tabBarVisible}
      >
        <SessionRestoreNotice
          t={t}
          onContinue={() => setRecoverySurfaceFixture(null)}
        />
      </div>
    );
  }

  if (visibleStates.length === 0) return null;

  return (
    <div
      className="recovery-overlay-host"
      data-launch-state={lifecycle.launchState}
      data-tabbar-visible={tabBarVisible}
    >
      {visibleStates.map(renderState)}
    </div>
  );
}
