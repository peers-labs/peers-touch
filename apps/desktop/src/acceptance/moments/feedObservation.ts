import { useSessionStore } from '../../store/session';
import { useSocialChatStore } from '../../store/socialChat';
import { useMomentsStore } from '../../store/moments';
import { usePrivateMomentsStore } from '../../store/privateMoments';
import { resolveFederationStationName, useFederationStore } from '../../store/federation';
import { actorDisplayName } from '../../store/socialProfileProjection';
import {
  observeMomentCommentsAcquisition, reconcileMomentsProjection,
} from '../../runtimes/momentsRuntime';
import {
  armCommentRead, clearCommentRead, commentReadFaultStatus, releaseCommentRead,
} from './commentReadFault';

function requireNativeScope(): void {
  const actorPtid = useSessionStore.getState().currentUser?.actorPtid;
  const privateState = usePrivateMomentsStore.getState();
  if (!actorPtid || privateState.platform !== 'native'
    || privateState.scope.actorPtid !== actorPtid) {
    throw new Error('moments.acceptance.nativeScopeMissing');
  }
}

/** Supporting input authority; the Social UI owner asserts actual search results. */
export async function feedSearchIdentities(input: { postIds: string[] }) {
  requireNativeScope();
  if (!Array.isArray(input?.postIds) || !input.postIds.length
    || input.postIds.some(id => !id?.trim())) {
    throw new Error('moments.acceptance.postIdMissing');
  }
  const posts = useMomentsStore.getState().postsById;
  const chat = useSocialChatStore.getState();
  const federation = useFederationStore.getState();
  const currentUserPtid = chat.currentUserPtid
    || useSessionStore.getState().currentUser?.actorPtid;
  return {
    identities: input.postIds.map(postId => {
      const post = posts[postId];
      const actorPtid = post?.authorPtid || post?.author?.id;
      if (!actorPtid) throw new Error('moments.acceptance.authorIdentityMissing');
      const isSelf = actorPtid === currentUserPtid;
      const profile = chat.peerProfiles[actorPtid];
      const stationPeerId = isSelf
        ? federation.self?.home_station_peer_id : profile?.home_station_peer_id;
      return {
        postId,
        actorPtid,
        displayName: actorDisplayName(isSelf
          ? chat.currentUserProfile?.displayName : profile?.display_name),
        username: (isSelf ? chat.currentUserProfile?.username : profile?.username) ?? '',
        homeStationName: resolveFederationStationName({
          actorPtid, stationPeerId, actorStationEntries: federation.actorStationEntries,
        }),
        homeStationDomain: (isSelf
          ? federation.self?.home_station_domain : profile?.home_station_domain) ?? '',
      };
    }),
  };
}

/** Exercise the existing missed-event refresh owner, without replacing its state. */
export async function reconcileFeedProjection() {
  requireNativeScope();
  await reconcileMomentsProjection('acceptance-social-feed-stability');
  requireNativeScope();
  return { reconciled: true };
}

let delayedReconcile: Promise<void> | undefined;
let delayedReconcileError: unknown;
let delayedReconcileCompleted = false;

function readScopeIdentity(): string {
  requireNativeScope();
  const session = useSessionStore.getState();
  return JSON.stringify([
    session.currentUser?.actorPtid, session.sessionEpoch, session.stationPeerId,
    usePrivateMomentsStore.getState().scope,
  ]);
}

/** Observe the viewport lease; never start a read or acquire a second lease. */
export async function originalCommentAcquisition(input: { postId: string }) {
  const identity = readScopeIdentity();
  if (!input?.postId?.trim()) throw new Error('moments.acceptance.postIdMissing');
  const result = await observeMomentCommentsAcquisition(input.postId);
  if (readScopeIdentity() !== identity) {
    throw new Error('moments.acceptance.commentReadScopeChanged');
  }
  return result;
}

/** Start the original Runtime read without blocking the subsequent real UI action. */
export async function beginCommentReadReconcile(input: { postId: string }) {
  if (delayedReconcile) throw new Error('moments.acceptance.commentReconcileAlreadyActive');
  const identity = readScopeIdentity();
  armCommentRead(input.postId, () => {
    if (readScopeIdentity() !== identity) {
      throw new Error('moments.acceptance.commentReadScopeChanged');
    }
  });
  delayedReconcileError = undefined;
  delayedReconcileCompleted = false;
  delayedReconcile = reconcileFeedProjection().then(
    () => { delayedReconcileCompleted = true; },
    error => { delayedReconcileError = error; },
  );
  return commentReadReconcileStatus();
}

export async function commentReadReconcileStatus() {
  if (delayedReconcileError) throw delayedReconcileError;
  return { ...commentReadFaultStatus(), reconciled: delayedReconcileCompleted };
}

export async function releaseCommentReadReconcile() {
  releaseCommentRead();
  await delayedReconcile;
  return commentReadReconcileStatus();
}

export async function clearCommentReadReconcile() {
  clearCommentRead();
  await delayedReconcile;
  delayedReconcile = undefined;
  delayedReconcileError = undefined;
  delayedReconcileCompleted = false;
  return { cleared: true };
}
