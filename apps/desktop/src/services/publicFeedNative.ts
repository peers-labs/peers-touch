import { invoke } from '@tauri-apps/api/core';
import { createPublicFeedClient } from '@peers-touch/client-social-feed';
import { useSessionStore } from '../store/session';

export { feedBase64, publicObjectId, publicOperationObjectId, publicFeedErrorKey } from '@peers-touch/client-social-feed';
export const {
  resetPublicFeed, resumePublicFeed, submitPublicFeed, committedPublicPost, committedPublicComment,
  verifiedPublicReactions, verifiedPublicCommentLike, verifyPublicPosts, verifyPublicComments,
  publicPostRef, publicTextUpdatePayload, publicCommentRef, publicCommentTarget,
} = createPublicFeedClient(invoke, () => useSessionStore.getState().currentUser?.actorPtid ?? '');
