/** Observes the original opened Social owners. Never acquires or opens content. */
import { toJson } from '@bufbuild/protobuf';
import { ResourceRefSchema, SourceReadStateSchema } from '../../gen/proto/domain/search/search_pb';
import { Audience_Kind, type FeedObjectExplanation } from '../../gen/proto/domain/social/post_pb';
import { captureSearchIdentity } from '../../services/search';
import { isReadablePrivateMomentProjection } from '../../services/privateMomentsNative';
import { useMomentsStore } from '../../store/moments';
import { useMomentsNavigationStore } from '../../store/momentsNavigation';
import { usePrivateMomentsStore } from '../../store/privateMoments';
import { usePrivateCommentsStore } from '../../store/privateComments';
import { useSearchStore } from '../../store/search';
import { useSessionStore } from '../../store/session';
import { useSocialChatStore } from '../../store/socialChat';
import { resolveFederationStationName, useFederationStore } from '../../store/federation';
import { actorDisplayName, canonicalProfileAvatar } from '../../store/socialProfileProjection';
import { observeSocialPresentation } from './searchTargetPresentation';

type Acquired<T> = { status: 'acquired'; value: T } | { status: 'unknown' };
const acquired = <T>(value: T | undefined): Acquired<T> =>
  value === undefined ? { status: 'unknown' } : { status: 'acquired', value };
const signature = (value: unknown) => JSON.stringify(value,
  (_key, item: unknown) => typeof item === 'bigint' ? item.toString() : item);
const refused = (reason: string) => ({ accepted: false as const, reason });
const MAX_OBSERVATION_BYTES = 8 * 1024 * 1024;

function loadedAuthor(actorId: string) {
  const social = useSocialChatStore.getState();
  const session = useSessionStore.getState();
  const federation = useFederationStore.getState();
  const viewer = social.currentUserPtid || session.currentUser?.actorPtid;
  const self = actorId === viewer;
  const profile = self ? social.currentUserProfile : social.peerProfiles[actorId];
  const name = actorDisplayName(self ? social.currentUserProfile?.displayName
    : social.peerProfiles[actorId]?.display_name);
  const avatar = self ? social.currentUserProfile?.avatar?.trim()
    : profile ? canonicalProfileAvatar(social.peerProfiles[actorId]!) : undefined;
  const stationId = self ? federation.self?.home_station_peer_id
    : social.peerProfiles[actorId]?.home_station_peer_id;
  const stationName = resolveFederationStationName({
    actorPtid: actorId, stationPeerId: stationId ?? '',
    actorStationEntries: federation.actorStationEntries,
  });
  return {
    actorId, isSelf: self, profileAcquired: profile !== undefined && profile !== null,
    name: acquired(name || undefined), avatar: acquired(avatar || undefined),
    stationId: acquired(stationId || undefined), stationName: acquired(stationName || undefined),
  };
}

function captureLoadedTarget(originalRequestId: string) {
  const identity = captureSearchIdentity();
  const open = useSearchStore.getState().openObservation;
  if (!open) return refused('missing-open');
  if (open.requestId !== originalRequestId) return refused('superseded-open');
  if (!identity || open.identity !== identity) return refused('scope-changed');
  if (open.phase !== 'original-target' || open.outcome !== 'opened' || !open.resolved?.resource) {
    return refused('original-target-not-opened');
  }
  const binding = open.resolved.resolverBinding;
  if (binding !== 'social.device.open' && binding !== 'social.station.public.open') {
    return refused('unsupported-original-binding');
  }
  if (!open.rowRead || !open.read || open.read.identity !== identity
    || open.rowRead.requestId !== open.read.requestId || open.rowRead.sourceId !== open.sourceId
    || !open.read.sources.some(source => source.sourceId === open.sourceId)
    || signature(toJson(ResourceRefSchema, open.rowRead.resource))
      !== signature(toJson(ResourceRefSchema, open.resource))) return refused('missing-original-read');
  const resource = open.resolved.resource;
  const isComment = resource.kind === 'social-comment';
  if (resource.kind !== 'social-post' && !isComment) return refused('unsupported-original-resource');
  if (isComment && (resource.parent?.kind !== 'social-post'
    || resource.parent.authorityNamespace !== resource.authorityNamespace
    || resource.anchor?.kind !== 'comment' || resource.anchor.id !== resource.id)) {
    return refused('invalid-comment-parent');
  }
  const postId = isComment ? resource.parent!.id : resource.id;
  const commentId = isComment ? resource.id : undefined;
  const navigation = useMomentsNavigationStore.getState();
  if (navigation.view.kind !== 'detail' || navigation.view.postId !== postId
    || navigation.view.commentId !== commentId) return refused('destination-changed');
  const session = useSessionStore.getState();
  const social = useSocialChatStore.getState();
  if (social.currentUserPtid && social.currentUserPtid !== session.currentUser?.actorPtid) {
    return refused('viewer-projection-mismatch');
  }
  const moments = useMomentsStore.getState();
  const post = moments.postsById[postId];
  if (!post || post.isDeleted) return refused('missing-loaded-post');
  const explanation = moments.feedExplanations[postId];
  const audience = explanation?.audienceExplanation?.kind ?? post.audience?.kind;
  // The original binding selects the owner; a missing audience cannot become public.
  const isPrivate = audience !== undefined && audience !== Audience_Kind.PUBLIC
    && audience !== Audience_Kind.KIND_UNSPECIFIED;
  if (audience === undefined || isPrivate !== (binding === 'social.device.open')) {
    return refused('audience-owner-mismatch');
  }
  const privateMoments = usePrivateMomentsStore.getState();
  const privateComments = usePrivateCommentsStore.getState();
  const privatePost = isPrivate ? privateMoments.postsById[postId] : undefined;
  const privateThread = isPrivate ? privateComments.threadsByPost[postId] : undefined;
  if (isPrivate && (privateMoments.platform !== 'native'
    || privateMoments.scope.actorPtid !== session.currentUser?.actorPtid
    || !privateMoments.scope.nativeSessionGeneration || !privatePost
    || !isReadablePrivateMomentProjection(privatePost))) return refused('private-owner-not-ready');
  if (isPrivate && privateThread && (privateComments.scope.actorPtid !== privateMoments.scope.actorPtid
    || privateComments.scope.rendererGeneration !== privateMoments.scope.rendererGeneration
    || privateComments.scope.nativeSessionGeneration !== privateMoments.scope.nativeSessionGeneration)) {
    return refused('comment-owner-scope-mismatch');
  }
  // Current common fixtures are TEXT only; media must not be silently discarded.
  if (isPrivate ? privatePost?.content?.kind !== 'TEXT' : post.content.case !== 'textPost') {
    return refused('unsupported-content-kind');
  }
  const comments = isPrivate ? privateThread?.comments ?? [] : moments.comments[postId] ?? [];
  if (comments.some(comment => comment.postId !== postId)
    || new Set(comments.map(comment => 'commentId' in comment ? comment.commentId : comment.id)).size !== comments.length) {
    return refused('invalid-loaded-comment-window');
  }
  if (commentId && (!comments.some(comment => ('commentId' in comment ? comment.commentId : comment.id) === commentId)
    || (isPrivate ? !privateThread?.loaded : moments.comments[postId] === undefined))) {
    return refused('missing-loaded-comment');
  }
  const authorId = privatePost?.authorPtid ?? post.authorPtid;
  if (!authorId || privatePost && (privatePost.postId !== postId || authorId !== post.authorPtid)) {
    return refused('post-author-mismatch');
  }
  const snapshot = structuredClone({
    identity, originalOpen: open,
    actorId: session.currentUser!.actorPtid, sessionEpoch: session.sessionEpoch,
    stationPeerId: session.stationPeerId,
    destination: { postId, commentId }, view: navigation.view,
    privateScope: isPrivate ? privateMoments.scope : undefined,
    commentScope: isPrivate ? privateComments.scope : undefined,
    post, privatePost, explanation, comments,
    reactions: isPrivate ? privatePost?.reactions : moments.reactions[postId] ?? post.reactions,
    window: isPrivate ? {
      loaded: privateThread?.loaded, loading: privateThread?.loading,
      hasMore: privateThread?.hasMore, nextCursor: privateThread?.nextCursor,
      state: privateThread?.state, errorCode: privateThread?.errorCode,
    } : {
      loaded: moments.comments[postId] !== undefined, loading: moments.commentsLoading[postId],
      hasMore: moments.commentsHasMore[postId], nextCursor: moments.commentsCursor[postId],
    },
    authors: [...new Set([authorId, ...comments.map(comment => comment.authorPtid)])].map(loadedAuthor),
    viewer: loadedAuthor(session.currentUser!.actorPtid),
    presentation: observeSocialPresentation(postId,
      comments.map(comment => 'commentId' in comment ? comment.commentId : comment.id),
      session.currentUser!.actorPtid, authorId),
    isPrivate,
  });
  if (new TextEncoder().encode(signature(snapshot)).byteLength > MAX_OBSERVATION_BYTES) {
    return refused('observation-budget-exceeded');
  }
  return {
    accepted: true as const, snapshot,
    // Strict activation references catch even equal-value reactivation/reset.
    open, view: navigation.view, privateScope: privateMoments.scope, commentScope: privateComments.scope,
  };
}

async function bodyDigest(text: string) {
  const bytes = new TextEncoder().encode(text);
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return { sha256: [...new Uint8Array(hash)].map(byte => byte.toString(16).padStart(2, '0')).join(''),
    byteLength: bytes.byteLength };
}
const timestampMillis = (time: { seconds: bigint; nanos: number } | undefined) =>
  time === undefined ? undefined : Number(time.seconds) * 1000 + time.nanos / 1_000_000;

function originalFeedExplanation(value: FeedObjectExplanation | undefined) {
  if (!value) return undefined;
  // The replay model owns objectKey; its transport encodes that as objectId.
  const { objectId: objectKey, ...fields } = value;
  return { ...fields, objectKey };
}

export async function observeSearchSocialTarget({ originalRequestId }: { originalRequestId: string }) {
  if (!originalRequestId?.trim()) return refused('missing-open-id');
  const captured = captureLoadedTarget(originalRequestId);
  if (!captured.accepted) return captured;
  const value = captured.snapshot;
  const text = value.privatePost?.content?.kind === 'TEXT' ? value.privatePost.content.text
    : value.post.content.case === 'textPost' ? value.post.content.value.text : '';
  const postBody = await bodyDigest(text);
  const comments = await Promise.all(value.comments.map(async comment => ({
    id: 'commentId' in comment ? comment.commentId : comment.id,
    postId: comment.postId, authorId: comment.authorPtid, replyToCommentId: comment.replyToCommentId,
    body: await bodyDigest('text' in comment ? comment.text : comment.content),
    generation: acquired('generation' in comment ? comment.generation : undefined),
    reactions: acquired('reactions' in comment ? comment.reactions.map(reaction => ({
      kind: reaction.kind, count: String(reaction.count), reactedByViewer: reaction.reactedByViewer,
    })) : undefined),
    likesCount: acquired('likesCount' in comment ? String(comment.likesCount) : undefined),
    isLiked: acquired(comment.isLiked), repliesCount: acquired(String(comment.repliesCount)),
    createdAtMillis: acquired('createdAtMillis' in comment ? comment.createdAtMillis
      : 'createdAt' in comment ? timestampMillis(comment.createdAt) : undefined),
    display: value.presentation.comments.find(item =>
      item.id === ('commentId' in comment ? comment.commentId : comment.id))!.display,
  })));
  const current = captureLoadedTarget(originalRequestId);
  if (!current.accepted || current.open !== captured.open || current.view !== captured.view
    || value.isPrivate && (current.privateScope !== captured.privateScope || current.commentScope !== captured.commentScope)
    || signature(current.snapshot) !== signature(value)) return refused('scope-or-content-changed');
  return {
    accepted: true as const, identity: value.identity, originalRequestId,
    generation: value.originalOpen.generation, actorId: value.actorId, sessionEpoch: value.sessionEpoch,
    stationPeerId: value.stationPeerId, destination: value.destination,
    sourceId: value.originalOpen.sourceId, readRequestId: value.originalOpen.read!.requestId,
    rowKey: value.originalOpen.rowRead!.rowKey,
    read: { ...value.originalOpen.read!,
      sources: value.originalOpen.read!.sources.map(source => toJson(SourceReadStateSchema, source)) },
    requested: toJson(ResourceRefSchema, value.originalOpen.resource),
    resolved: toJson(ResourceRefSchema, value.originalOpen.resolved!.resource!),
    resolverBinding: value.originalOpen.resolved!.resolverBinding,
    retention: 'fixture-presentation-only' as const,
    noStore: value.isPrivate || value.originalOpen.read!.sources.some(source =>
      source.sourceId === value.originalOpen.sourceId && source.noStore),
    privateScope: value.privateScope, commentScope: value.commentScope, authors: value.authors, viewer: value.viewer,
    post: {
      id: value.destination.postId, authorId: value.privatePost?.authorPtid ?? value.post.authorPtid,
      body: postBody, contentKind: 'TEXT', state: value.privatePost?.state ?? 'PUBLIC_LOADED',
      generation: acquired(value.privatePost?.generation),
      createdAtMillis: acquired(value.privatePost?.createdAtMillis ?? timestampMillis(value.post.createdAt)),
      audienceKind: acquired(value.privatePost?.audienceKind ?? value.post.audience?.kind),
      explanation: originalFeedExplanation(value.explanation),
      commentsCount: acquired(value.isPrivate ? value.privatePost?.commentsCount
        : value.post.stats ? String(value.post.stats.commentsCount) : undefined),
      reactions: acquired(value.isPrivate && !value.privatePost?.reactionsHydrated ? undefined
        : value.reactions?.map(reaction => ({
          kind: reaction.kind, count: String(reaction.count), reactedByViewer: reaction.reactedByViewer,
        }))),
      display: value.presentation.post.display, trust: value.presentation.post.trust,
    },
    comments, commentTopology: value.presentation.commentTopology, window: value.window,
  };
}
