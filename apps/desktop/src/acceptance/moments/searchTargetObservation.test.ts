import { webcrypto } from 'node:crypto';
import { create } from '@bufbuild/protobuf';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ResourceRefSchema, ResolvedResourceSchema, SourceReadStateSchema } from '../../gen/proto/domain/search/search_pb';
import { Audience_Kind, FeedObjectExplanationSchema, PostSchema, TextPostSchema } from '../../gen/proto/domain/social/post_pb';
import { CommentSchema } from '../../gen/proto/domain/social/comment_pb';
import type { PrivateMomentProjection } from '../../services/privateMomentsNative';
import type { PrivateCommentProjection } from '../../services/privateCommentsNative';
import type { useMomentsStore } from '../../store/moments';
import type { usePrivateMomentsStore } from '../../store/privateMoments';
import type { usePrivateCommentsStore } from '../../store/privateComments';
import type { useMomentsNavigationStore } from '../../store/momentsNavigation';
import { captureSearchIdentity, searchRowKey } from '../../services/search';
import { emptySearchState, useSearchStore } from '../../store/search';
import { observeSearchSocialTarget } from './searchTargetObservation';
import * as presentation from './searchTargetPresentation';

// SOURCE_CHECK: original observer, explicit loaded owners; no Native proof.
const owner = vi.hoisted(() => ({
  session: { authenticated: true, currentUser: { actorPtid: 'viewer' }, sessionEpoch: 1, stationPeerId: 'station' },
  moments: {} as Pick<ReturnType<typeof useMomentsStore.getState>,
    'postsById' | 'feedExplanations' | 'reactions' | 'comments' | 'commentsCursor'
    | 'commentsHasMore' | 'commentsLoading'> & { loadMoment: ReturnType<typeof vi.fn>; loadComments: ReturnType<typeof vi.fn> },
  privateMoments: {} as Pick<ReturnType<typeof usePrivateMomentsStore.getState>, 'scope' | 'platform' | 'postsById' | 'readMoment'>,
  privateComments: {} as Pick<ReturnType<typeof usePrivateCommentsStore.getState>, 'scope' | 'threadsByPost' | 'loadComments'>,
  navigation: {} as Pick<ReturnType<typeof useMomentsNavigationStore.getState>, 'view' | 'setView'>,
  social: {} as { currentUserPtid: string; currentUserProfile: { displayName: string };
    peerProfiles: Record<string, { display_name: string; home_station_peer_id: string }>;
    loadPeerProfile: ReturnType<typeof vi.fn> },
  federation: {} as { self: { home_station_peer_id: string }; actorStationEntries: Record<string, never> },
  acquire: vi.fn(),
}));
vi.mock('../../store/session', () => ({ useSessionStore: { getState: () => owner.session } }));
vi.mock('../../store/moments', () => ({ useMomentsStore: { getState: () => owner.moments } }));
vi.mock('../../store/privateMoments', () => ({ usePrivateMomentsStore: { getState: () => owner.privateMoments } }));
vi.mock('../../store/privateComments', () => ({ usePrivateCommentsStore: { getState: () => owner.privateComments } }));
vi.mock('../../store/momentsNavigation', () => ({ useMomentsNavigationStore: { getState: () => owner.navigation } }));
vi.mock('../../store/socialChat', () => ({ useSocialChatStore: { getState: () => owner.social } }));
vi.mock('../../store/federation', () => ({
  useFederationStore: { getState: () => owner.federation },
  resolveFederationStationName: () => 'Loaded Station',
}));
vi.mock('../../services/desktop_api', () => ({ api: {} }));

function fixture(privateContent = true, commentTarget = true) {
  const post = create(PostSchema, { id: 'post', authorPtid: 'author',
    audience: { kind: privateContent ? Audience_Kind.FRIENDS : Audience_Kind.PUBLIC },
    content: { case: 'textPost', value: create(TextPostSchema, { text: privateContent ? '' : '公开原始正文' }) },
  });
  const privatePost: PrivateMomentProjection = {
    postId: 'post', contentId: 'post-content', generation: '9', authorPtid: 'author',
    audienceKind: 'FRIENDS', state: 'CONTENT_READY', mentions: [],
    content: { kind: 'TEXT', text: '私密原始正文😀' },
  };
  const comment: PrivateCommentProjection = {
    commentId: 'comment', postId: 'post', contentId: 'comment-content', generation: '8',
    authorPtid: 'author', replyToCommentId: '', state: 'COMMENT_POSTED', text: '私密原始评论',
    mentions: [], reactionsCount: 2, reactions: [], reactionRevision: '3', isLiked: true, repliesCount: 1,
  };
  const scope = { actorPtid: 'viewer', rendererGeneration: 7, nativeSessionGeneration: '11' };
  owner.moments = { postsById: { post }, feedExplanations: {}, reactions: {},
    comments: privateContent ? {} : { post: [create(CommentSchema, { id: 'comment', postId: 'post',
      authorPtid: 'author', content: '公开原始评论', isLiked: true, repliesCount: 1n })] },
    commentsCursor: { post: 'actual-cursor' }, commentsHasMore: { post: true }, commentsLoading: { post: false },
    loadMoment: owner.acquire, loadComments: owner.acquire };
  owner.privateMoments = { scope, platform: 'native', postsById: { post: privatePost }, readMoment: owner.acquire };
  owner.privateComments = { scope: { ...scope }, loadComments: owner.acquire,
    threadsByPost: { post: { comments: [comment], loaded: true, loading: false,
      hasMore: true, nextCursor: 'actual-private-cursor', state: 'COMMENT_POSTED' } } };
  owner.navigation = { view: { kind: 'detail', postId: 'post', commentId: commentTarget ? 'comment' : undefined, from: 'feed' },
    setView: owner.acquire };
  owner.social = { currentUserPtid: 'viewer', currentUserProfile: { displayName: 'Viewer' },
    peerProfiles: { author: { display_name: 'Actual Author', home_station_peer_id: 'author-station' } },
    loadPeerProfile: owner.acquire };
  owner.federation = { self: { home_station_peer_id: 'station' }, actorStationEntries: {} };
  const resource = create(ResourceRefSchema, commentTarget ? {
    kind: 'social-comment', id: 'comment', authorityNamespace: 'social', contentRevision: 'original-revision',
    parent: { kind: 'social-post', id: 'post', authorityNamespace: 'social' },
    anchor: { kind: 'comment', id: 'comment' },
  } : { kind: 'social-post', id: 'post', authorityNamespace: 'social', contentRevision: 'original-revision' });
  const source = create(SourceReadStateSchema, { sourceId: 'social', noStore: privateContent, bindingId: 'original-binding' });
  const read = { requestId: 'actual-read-id', identity: captureSearchIdentity(), partition: 'actual-partition',
    sources: [source], query: 'original', mode: 'submit' as const, filter: 'social' as const,
    locale: 'en', cursor: 'prior-page', refresh: false };
  useSearchStore.setState({ openObservation: {
    requestId: 'actual-open-id', generation: 10, identity: captureSearchIdentity(),
    rowRead: { requestId: read.requestId, rowKey: searchRowKey(resource), sourceId: 'social', resource, stage: 'final' },
    read, sourceId: 'social', resource, phase: 'original-target', outcome: 'opened',
    resolved: create(ResolvedResourceSchema, { resource,
      resolverBinding: privateContent ? 'social.device.open' : 'social.station.public.open' }),
    errorCode: null, errorKey: null,
  } });
}
const observe = () => observeSearchSocialTarget({ originalRequestId: 'actual-open-id' });
function privateText() {
  const content = owner.privateMoments.postsById.post.content;
  if (content?.kind !== 'TEXT') throw new Error('test fixture is not TEXT');
  return content;
}
function publicText() {
  const content = owner.moments.postsById.post.content;
  if (content.case !== 'textPost') throw new Error('test fixture is not textPost');
  return content.value;
}

beforeEach(() => {
  owner.session.sessionEpoch = 1;
  owner.session.stationPeerId = 'station';
  owner.acquire.mockClear();
  useSearchStore.setState(emptySearchState());
  vi.stubGlobal('crypto', webcrypto);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('original loaded Social target observation', () => {
  it.each([true, false])('exports the complete original private=%s feed explanation in the replay model', async privateContent => {
    fixture(privateContent, false);
    const explanation = create(FeedObjectExplanationSchema, {
      objectId: 'post',
      source: { kind: 1, stationDomain: 'station.test', stationPeerId: 'source-station' },
      relationshipReason: { kind: 2, actorPtid: 'author', circleId: 'circle', stationDomain: 'station.test' },
      audienceExplanation: { kind: privateContent ? Audience_Kind.FRIENDS : Audience_Kind.PUBLIC,
        targetId: 'original-audience', viewerIsMember: true },
      blockExplanation: { kind: 1, actorPtid: 'author' },
    });
    owner.moments.feedExplanations.post = explanation;
    const before = structuredClone(explanation);
    const result = await observe();
    const { objectId: objectKey, ...fields } = before;
    expect(result).toMatchObject({ accepted: true, post: { explanation: { ...fields, objectKey } } });
    expect(result).toHaveProperty('post.explanation.objectKey', 'post');
    expect(result).not.toHaveProperty('post.explanation.objectId');
    expect(owner.moments.feedExplanations.post).toEqual(before);
    expect(owner.acquire).not.toHaveBeenCalled();
  });

  it.each([true, false])('observes private=%s without plaintext, acquisition or mutation', async privateContent => {
    fixture(privateContent);
    const state = useSearchStore.getState();
    const originals = [owner.moments, owner.privateMoments, owner.privateComments, owner.navigation, owner.social];
    const result = await observe();
    expect(result).toMatchObject({ accepted: true, originalRequestId: 'actual-open-id',
      readRequestId: 'actual-read-id', destination: { postId: 'post', commentId: 'comment' },
      noStore: privateContent, comments: [{ id: 'comment', authorId: 'author',
        isLiked: { status: 'acquired', value: true } }], window: { loaded: true, hasMore: true } });
    expect(JSON.stringify(result)).not.toMatch(/原始正文|原始评论/);
    const text = privateContent ? '私密原始正文😀' : '公开原始正文';
    const bytes = new TextEncoder().encode(text);
    const digest = await webcrypto.subtle.digest('SHA-256', bytes);
    expect(result).toMatchObject({ post: { body: {
      byteLength: bytes.byteLength, sha256: Buffer.from(digest).toString('hex'),
    } } });
    expect(useSearchStore.getState()).toBe(state);
    expect([owner.moments, owner.privateMoments, owner.privateComments, owner.navigation, owner.social]).toEqual(originals);
    expect(owner.acquire).not.toHaveBeenCalled();
  });
  it('preserves unknown post counts, reactions, time and missing canonical author', async () => {
    fixture(); owner.social.peerProfiles = {};
    expect(await observe()).toMatchObject({ accepted: true, post: {
      commentsCount: { status: 'unknown' }, reactions: { status: 'unknown' }, createdAtMillis: { status: 'unknown' },
    }, authors: [{ actorId: 'author', profileAcquired: false, name: { status: 'unknown' } }] });
  });
  it('retains acquired zero counts and the original historical reply window', async () => {
    fixture();
    Object.assign(owner.privateMoments.postsById.post, { commentsCount: '0', reactions: [], reactionsHydrated: true });
    const comments = owner.privateComments.threadsByPost.post.comments;
    comments.unshift({ ...comments[0], commentId: 'reply', replyToCommentId: 'comment', text: '真实窗口回复' });
    const result = await observe();
    expect(result).toMatchObject({ accepted: true, post: {
      commentsCount: { status: 'acquired', value: '0' }, reactions: { status: 'acquired', value: [] },
    }, comments: [{ id: 'reply', replyToCommentId: 'comment' }, { id: 'comment' }],
    window: { nextCursor: 'actual-private-cursor', hasMore: true } });
  });
  it('fences resolved presentation and viewer changes while hashing the original bodies', async () => {
    fixture();
    let label = 'original rendered time';
    vi.spyOn(presentation, 'observeSocialPresentation').mockImplementation((_post, ids) => {
      const display = { name: { status: 'unknown' as const }, tone: { status: 'unknown' as const },
        glyph: { status: 'unknown' as const }, time: { status: 'acquired' as const, value: label },
        dateTime: { status: 'unknown' as const }, timeTitle: { status: 'unknown' as const } };
      return { post: { display, trust: { status: 'unknown' } }, comments: ids.map(id => ({ id, display })),
        commentTopology: { status: 'unknown' } };
    });
    const pending = observe();
    label = 'changed rendered time';
    await expect(pending).resolves.toEqual({ accepted: false, reason: 'scope-or-content-changed' });
    const viewerPending = observe();
    owner.social.currentUserProfile.displayName = 'changed viewer';
    await expect(viewerPending).resolves.toEqual({ accepted: false, reason: 'scope-or-content-changed' });
    expect(owner.acquire).not.toHaveBeenCalled();
  });
  it('fences topology changes across the original body digest transaction', async () => {
    fixture();
    let topology: { id: string; depth: 0 }[] = [{ id: 'comment', depth: 0 }];
    vi.spyOn(presentation, 'observeSocialPresentation').mockImplementation((_post, ids) => {
      const unknown = { status: 'unknown' as const };
      const display = { name: unknown, tone: unknown, glyph: unknown, time: unknown,
        dateTime: unknown, timeTitle: unknown };
      return { post: { display, trust: unknown }, comments: ids.map(id => ({ id, display })),
        commentTopology: { status: 'acquired', value: topology } };
    });
    const pending = observe();
    topology = [];
    await expect(pending).resolves.toEqual({ accepted: false, reason: 'scope-or-content-changed' });
    expect(owner.acquire).not.toHaveBeenCalled();
  });
  it.each(['session', 'station', 'open', 'destination', 'activation', 'comment-activation', 'text', 'comment',
    'count', 'window', 'author', 'binding', 'resource'])('fences %s changes across hashing', async change => {
    fixture(); const pending = observe();
    if (change === 'session') owner.session.sessionEpoch += 1;
    if (change === 'station') owner.session.stationPeerId = 'changed';
    if (change === 'open') useSearchStore.setState({ openObservation: null });
    if (change === 'destination') owner.navigation.view = { ...owner.navigation.view };
    if (change === 'activation') owner.privateMoments.scope = { ...owner.privateMoments.scope };
    if (change === 'comment-activation') owner.privateComments.scope = { ...owner.privateComments.scope };
    if (change === 'text') privateText().text = 'changed';
    if (change === 'comment') owner.privateComments.threadsByPost.post.comments[0].text = 'changed';
    if (change === 'count') owner.privateMoments.postsById.post.commentsCount = '9';
    if (change === 'window') owner.privateComments.threadsByPost.post.nextCursor = 'changed';
    if (change === 'author') owner.social.peerProfiles.author.display_name = 'Changed Name';
    if (change === 'binding') useSearchStore.getState().openObservation!.resolved!.resolverBinding = 'changed';
    if (change === 'resource') useSearchStore.getState().openObservation!.resource.contentRevision = 'changed';
    await expect(pending).resolves.toEqual({ accepted: false, reason: 'scope-or-content-changed' });
    expect(owner.acquire).not.toHaveBeenCalled();
  });
  it.each(['superseded', 'pending', 'cancelled', 'read', 'parent', 'unloaded', 'missing-comment',
    'comment-scope', 'viewer', 'unknown-audience', 'media'])('refuses %s without starting acquisition', async change => {
    fixture(); const open = useSearchStore.getState().openObservation!;
    if (change === 'superseded') open.requestId = 'another-open';
    if (change === 'pending') open.outcome = 'pending';
    if (change === 'cancelled') open.outcome = 'cancelled';
    if (change === 'read') open.read = null;
    if (change === 'parent') open.resolved!.resource!.parent!.authorityNamespace = 'wrong';
    if (change === 'unloaded') owner.privateComments.threadsByPost.post.loaded = false;
    if (change === 'missing-comment') owner.privateComments.threadsByPost.post.comments = [];
    if (change === 'comment-scope') owner.privateComments.scope.nativeSessionGeneration = 'other';
    if (change === 'viewer') owner.social.currentUserPtid = 'another-viewer';
    if (change === 'unknown-audience') owner.moments.postsById.post.audience = undefined;
    if (change === 'media') owner.privateMoments.postsById.post.content = { kind: 'IMAGE', text: 'text', media: [] };
    expect(await observe()).toMatchObject({ accepted: false });
    expect(owner.acquire).not.toHaveBeenCalled();
  });
  it('refuses oversized loaded content rather than exporting a partial window', async () => {
    fixture(false); publicText().text = 'x'.repeat(8 * 1024 * 1024);
    await expect(observe()).resolves.toEqual({ accepted: false, reason: 'observation-budget-exceeded' });
  });
});
