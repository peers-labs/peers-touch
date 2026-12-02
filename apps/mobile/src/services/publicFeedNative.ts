import { invoke } from '@tauri-apps/api/core';
import { createPublicFeedClient } from '@peers-touch/client-social-feed';
import { isAccessGranted, type MobileAuthSession } from '../features/auth/authSession';
import { useAuthStore } from '../features/auth/authStore';
import { mobileAuthScopeKey } from '../features/auth/mobileAuthIdentity';

export function createMobilePublicFeed(session: MobileAuthSession) {
  const scope = {
    stationPeerId: session.stationPeerId,
    actorPtid: session.actorRef.ptid,
    deviceId: session.deviceId,
    sessionId: session.sessionId,
    lifecycleGeneration: session.lifecycleGeneration,
  };
  const key = mobileAuthScopeKey(session);
  const assertCurrent = () => {
    const auth = useAuthStore.getState();
    if (!auth.session || !isAccessGranted(auth.accessDecision)
      || mobileAuthScopeKey(auth.session) !== key || auth.session.sessionId !== scope.sessionId
      || auth.session.lifecycleGeneration !== scope.lifecycleGeneration
      || auth.session.deviceId !== scope.deviceId) {
      throw new Error('FEED_SESSION_CHANGED');
    }
  };
  return createPublicFeedClient(async <T>(command: string, args?: Record<string, unknown>) => {
    assertCurrent();
    const value = await invoke<T>(command, { ...args, scope });
    assertCurrent();
    return value;
  }, () => scope.actorPtid);
}
