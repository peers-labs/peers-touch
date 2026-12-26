/**
 * momentsGateway.ts — Moments domain API gateway
 *
 * Wraps Moments/post creation, feed, reaction, and comment APIs behind
 * a typed gateway with JSON quarantine and command outcome adapters.
 *
 * The createMoment endpoint uses protobuf; feed/reaction/comment
 * endpoints use the JSON gateway transport with proper envelope unwrapping.
 *
 * Change: W6B — Added feed pagination, reaction, comment, and reply
 * endpoints through the gateway transport layer.
 */

import {
  create,
  toBinary,
  type DescMessage,
  type JsonValue,
} from '@bufbuild/protobuf';
import { timestampFromDate } from '@bufbuild/protobuf/wkt';
import { isAccessGranted, type MobileAuthSession } from '../../features/auth/authSession';
import { useAuthStore } from '../../features/auth/authStore';
import { mobileAuthScopeKey } from '../../features/auth/mobileAuthIdentity';
import { privateMomentFeedPost } from '../../features/social/privateMomentFeedProjection';
import { isPublicSocialAudience } from '../../features/social/socialAudience';
import {
  CreatePostRequestSchema,
  DeletePostResponseSchema,
  GetPostResponseSchema,
  GetTimelineResponseSchema,
  PostDetailOutcome,
  PostAuthorSchema,
  ReactionKind,
  TimelinePageOutcome,
  TimelineSort,
  type FeedObjectExplanation,
  type Post,
  type ReactionSummary,
  type TimelinePolicySummary,
} from '../../gen/proto/domain/social/post_pb';
import {
  CommentSchema,
  CreateCommentRequestSchema,
  type Comment,
} from '../../gen/proto/domain/social/comment_pb';
import {
  FeedCommentMutationSchema, FeedEventKind, FeedPayloadSchema, FeedPostMutationSchema,
  FeedReactionMutationSchema, type FeedPayload,
} from '../../gen/proto/domain/social/feed_log_pb';
import { publicFeedErrorKey, publicOperationObjectId, publicPostReferenceParts } from '@peers-touch/client-social-feed';
import {
  ListMomentCommentsRequestSchema,
  ListMomentCommentsResponseSchema,
  type CommentResource,
  type ListMomentCommentsResponse,
} from '../../gen/proto/domain/social/private_content_pb';
import { readableErrorMessage } from '../../features/social/socialTypes';
import {
  buildMobileCreatePostRequest,
  type MobileMomentDraft,
} from '../../features/social/socialApiTypes';
import {
  MobileMutationAdmissionError,
  requireMobileMutationAdmission,
} from '../../runtimes/mutationAdmission';
import {
  readPrivateMoment,
  readPrivateComments,
  readPrivateMomentsSnapshot,
} from '../../runtimes/privateMomentsRuntime';
import {
  type PrivateCommentProjection,
  type PrivateSocialAccountInput,
} from '../mobileCommands';
import { createMobilePublicFeed } from '../publicFeedNative';
import {
  executeSocialNativeOperation,
  type SocialNativeOperation,
} from '../socialNativeAdapter';
import {
  createGatewayTransport,
  decodeProtoJsonOutcome,
  type CommandOutcome,
  type GatewayRequestOptions,
} from './gatewayTypes';

// ---------------------------------------------------------------------------
// Gateway output types
// ---------------------------------------------------------------------------

export interface MomentCreatedResult {
  readonly post?: Post;
}

/** Cursor-based feed page returned by the timeline endpoint */
export interface MomentsFeedPage {
  readonly posts: readonly Post[];
  readonly nextCursor: string;
  readonly hasMore: boolean;
  readonly explanations: readonly FeedObjectExplanation[];
  readonly outcome: TimelinePageOutcome;
  readonly policySummary?: TimelinePolicySummary;
}

export interface MomentDetailResult {
  readonly post?: Post;
  readonly explanation?: FeedObjectExplanation;
  readonly outcome: PostDetailOutcome;
}

export type MomentReadSource = 'device.social' | 'station.social.public';

export interface MomentDetailReadOptions {
  readonly sourceId?: MomentReadSource;
  readonly anchorCommentId?: string;
  readonly publicFeedRef?: string;
}

/** Result of a reaction toggle (react / unreact) */
export interface ReactionToggleResult {
  readonly success: boolean;
  readonly reactions: readonly ReactionSummary[];
}

/** Cursor-based comment page for a post */
export interface CommentsPage {
  readonly comments: readonly Comment[];
  readonly nextCursor: string;
  readonly hasMore: boolean;
}

/** Result of creating a comment */
export interface CommentCreatedResult {
  readonly comment?: Comment;
}

// ---------------------------------------------------------------------------
// Moments gateway interface
// ---------------------------------------------------------------------------

export interface MomentsGateway {
  /** Create a new moment (post). Uses protobuf directly. */
  createMoment: (
    draft: MobileMomentDraft,
    operationId?: string,
  ) => Promise<CommandOutcome<MomentCreatedResult>>;
  resumePublicWrites: () => Promise<void>;
  updatePostText: (postId: string, text: string, operationId?: string) => Promise<CommandOutcome<Post>>;

  /** Fetch a cursor-based feed page (home timeline). */
  fetchFeed: (
    cursor: string,
    limit: number,
  ) => Promise<CommandOutcome<MomentsFeedPage>>;

  /** Fetch the canonical public timeline page with Station-owned ranking. */
  fetchPublicFeed: (
    cursor: string,
    limit: number,
    sort?: TimelineSort,
  ) => Promise<CommandOutcome<MomentsFeedPage>>;

  /** Fetch posts authored by one canonical Actor PTID. */
  fetchUserFeed: (
    actorPtid: string,
    cursor: string,
    limit: number,
  ) => Promise<CommandOutcome<MomentsFeedPage>>;

  /** Get a single post by ID. */
  getPost: (
    postId: string,
    sourceId?: MomentReadSource,
  ) => Promise<CommandOutcome<MomentDetailResult>>;

  /** Delete one Moment owned by the authenticated author. */
  deletePost: (postId: string, sourceId?: MomentReadSource) => Promise<CommandOutcome<{ success: boolean }>>;

  /** React to a post. */
  reactToPost: (
    postId: string,
    reactionKind: number,
  ) => Promise<CommandOutcome<ReactionToggleResult>>;

  /** Remove a reaction from a post. */
  unreactToPost: (
    postId: string,
    reactionKind: number,
  ) => Promise<CommandOutcome<ReactionToggleResult>>;

  /** Fetch comments for a post (cursor-based). */
  fetchComments: (
    postId: string,
    cursor: string,
    limit: number,
    options?: MomentDetailReadOptions,
  ) => Promise<CommandOutcome<CommentsPage>>;

  /** Create a comment on a post. */
  createComment: (
    postId: string,
    content: string,
    replyToCommentId?: string,
  ) => Promise<CommandOutcome<CommentCreatedResult>>;

  /** Delete a comment. */
  deleteComment: (
    commentId: string,
  ) => Promise<CommandOutcome<{ success: boolean }>>;
  setPublicCommentLike: (
    postId: string, commentId: string, active: boolean,
  ) => Promise<CommandOutcome<Pick<Comment, 'likesCount' | 'isLiked'>>>;
}

// ---------------------------------------------------------------------------
// Factory
// ---------------------------------------------------------------------------

export function createMomentsGateway(
  session: MobileAuthSession,
): MomentsGateway {
  const { command } = createGatewayTransport(
    session,
    'moments',
    (activeSession, operation, signal) =>
      executeSocialNativeOperation(
        activeSession,
        operation as SocialNativeOperation,
        signal,
      ),
  );
  const scopeKey = mobileAuthScopeKey(session);
  const publicFeed = createMobilePublicFeed(session);
  async function verified<T>(
    action: () => Promise<T>,
    method: 'GET' | 'POST' | 'DELETE' | 'PATCH',
    path: string,
  ): Promise<CommandOutcome<T>> {
    try {
      if (method !== 'GET') requireMobileMutationAdmission(scopeKey, 'moments');
      return { ok: true, data: await action() };
    } catch (error) {
      const message = readableErrorMessage(error);
      const code = error instanceof MobileMutationAdmissionError ? error.code
        : message.match(/\b(?:FEED|ACTOR_IDENTITY)_[A-Z_0-9]+/)?.[0] ?? 'FEED_OPERATION_FAILED';
      // The signed read can reject an author's writer authorization. This says
      // nothing about whether the viewing device itself can publish.
      const messageKey = method === 'GET' && code === 'FEED_WRITER_NOT_AUTHORIZED'
        ? 'moments.publicFeed.verificationFailed'
        : publicFeedErrorKey(message);
      return {
        ok: false,
        error: {
          code,
          message: error instanceof MobileMutationAdmissionError ? message : messageKey,
          method, path,
        },
      };
    }
  }
  const timelinePath = '/api/v1/social/timeline';
  const feedPath = '/api/v1/social/feed/events/submit';
  async function verifyTimeline(result: CommandOutcome<MomentsFeedPage>): Promise<CommandOutcome<MomentsFeedPage>> {
    const validated = validateTimelineOutcome(result, timelinePath);
    if (!validated.ok) return validated;
    const data = validated.data;
    return verified(async () => ({ ...data, posts: await publicFeed.verifyPublicPosts(data.posts) }), 'GET', timelinePath);
  }
  const setReaction = (postId: string, reactionKind: ReactionKind, active: boolean) => verified(async () => {
    const targetPostRef = publicFeed.publicPostRef(postId);
    const kinds = reactionKind === ReactionKind.REACTION_UNSPECIFIED && !active
      ? publicFeed.verifiedPublicReactions(postId).filter(r => r.reactedByViewer).map(r => r.kind)
      : [reactionKind];
    for (const kind of kinds) {
      await publicFeed.submitPublicFeed(active ? FeedEventKind.REACTION_SET : FeedEventKind.REACTION_REMOVED,
        create(FeedPayloadSchema, { mutation: { case: 'reaction', value: create(FeedReactionMutationSchema, {
          targetPostRef, reactionKind: kind,
        }) } }));
    }
    return { success: true, reactions: publicFeed.verifiedPublicReactions(postId) };
  }, 'POST', feedPath);
  const requirePrivateScope = (): PrivateSocialAccountInput => {
    const auth = useAuthStore.getState();
    const current = auth.session;
    const native = readPrivateMomentsSnapshot();
    if (
      !isAccessGranted(auth.accessDecision)
      || !current
      || mobileAuthScopeKey(current) !== scopeKey
      || current.sessionId !== session.sessionId
      || !native.active
      || native.stationPeerId !== session.stationPeerId
      || native.actorPtid !== session.actorRef.ptid
      || native.deviceId !== session.deviceId
      || native.lifecycleGeneration !== String(session.lifecycleGeneration)
      || !Number.isSafeInteger(native.activationGeneration)
      || native.activationGeneration <= 0
    ) {
      throw new Error('mobile.privateSocial.runtimeInactive');
    }
    return {
      stationPeerId: session.stationPeerId,
      actorPtid: session.actorRef.ptid,
      deviceId: session.deviceId,
      lifecycleGeneration: session.lifecycleGeneration,
      activationGeneration: native.activationGeneration,
    };
  };
  const requirePrivateCompletion = (scope: PrivateSocialAccountInput): void => {
    if (requirePrivateScope().activationGeneration !== scope.activationGeneration) {
      throw new Error('mobile.privateSocial.staleReadCompletion');
    }
  };
  const commandProtoJson = async <Desc extends DescMessage>(
    options: GatewayRequestOptions,
    schema: Desc,
    message: string,
  ) =>
    decodeProtoJsonOutcome(await command<JsonValue>(options), schema, {
      code: 'INVALID_MOMENTS_RESPONSE',
      message,
      method: options.method,
      path: options.path,
    });

  return {
    createMoment: (draft, operationId) => verified(async () => {
      if (!isPublicSocialAudience(draft.audience)) throw new Error('FEED_INVALID_AUDIENCE');
      const request = buildMobileCreatePostRequest(draft);
      if (request.content.case === 'repost') {
        request.content.value.originalPostId = publicFeed.publicPostRef(request.content.value.originalPostId);
      }
      if (request.replyToPostId) request.replyToPostId = publicFeed.publicPostRef(request.replyToPostId);
      const postId = await publicOperationObjectId(operationId);
      const payload = await publicFeed.submitPublicFeed(FeedEventKind.POST_CREATED, create(FeedPayloadSchema, {
        mutation: { case: 'post', value: create(FeedPostMutationSchema, {
          postId, createRequest: toBinary(CreatePostRequestSchema, request),
        }) },
      }), operationId);
      if (payload.mutation.case !== 'post') throw new Error('FEED_INVALID_RESPONSE');
      return { post: publicFeed.committedPublicPost(payload.mutation.value.postId) };
    }, 'POST', feedPath),

    resumePublicWrites: publicFeed.resumePublicFeed,
    updatePostText: (id, text, operationId) => verified(async () => {
      const payload = await publicFeed.submitPublicFeed(
        FeedEventKind.POST_UPDATED, publicFeed.publicTextUpdatePayload(id, text), operationId,
      );
      if (payload.mutation.case !== 'post') throw new Error('FEED_INVALID_RESPONSE');
      return { ...publicFeed.committedPublicPost(payload.mutation.value.postId), id };
    }, 'POST', feedPath),

    fetchFeed: async (cursor, limit) => {
      const result = await commandProtoJson(
        {
          method: 'GET',
          path: '/api/v1/social/timeline',
          query: {
            type: 0, // TIMELINE_HOME
            cursor: cursor || undefined,
            limit,
          },
        },
        GetTimelineResponseSchema,
        'mobile.moments.feed.error',
      );
      return verifyTimeline(result);
    },

    fetchPublicFeed: async (cursor, limit, sort = TimelineSort.RECENT) => {
      const result = await commandProtoJson(
        {
          method: 'GET',
          path: '/api/v1/social/timeline',
          query: {
            type: 2, // TIMELINE_PUBLIC
            cursor: cursor || undefined,
            limit,
            sort: sort === TimelineSort.HOT ? TimelineSort.HOT : undefined,
          },
        },
        GetTimelineResponseSchema,
        'mobile.moments.feed.error',
      );
      return verifyTimeline(result);
    },

    fetchUserFeed: async (actorPtid, cursor, limit) => {
      const result = await commandProtoJson(
        {
          method: 'GET',
          path: '/api/v1/social/timeline',
          query: {
            type: 1, // TIMELINE_USER
            actor_ptid: actorPtid,
            cursor: cursor || undefined,
            limit,
          },
        },
        GetTimelineResponseSchema,
        'mobile.moments.feed.error',
      );
      return verifyTimeline(result);
    },

    getPost: async (postId, sourceId = 'station.social.public') => {
      const reference = sourceId === 'station.social.public' && postId.startsWith('oss://');
      const parts = reference ? publicPostReferenceParts(postId) : undefined;
      const path = parts
        ? `/api/v1/social/moments/by-ref/${parts.homeStation}/${parts.objectId}`
        : `/api/v1/social/moments/${encodeURIComponent(postId)}`;
      if (reference && !parts) return invalidMomentsOutcome(path);
      if (sourceId === 'device.social') {
        try {
          const scope = requirePrivateScope();
          const retained = readPrivateMomentsSnapshot().postsById[postId];
          if (retained?.postId === postId && retained.state === 'DELETED_OR_REVOKED') {
            return { ok: true, data: { outcome: PostDetailOutcome.DELETED } };
          }
          const projection = await readPrivateMoment(postId);
          requirePrivateCompletion(scope);
          if (projection.postId !== postId) return invalidMomentsOutcome(path);
          const post = privateMomentFeedPost(projection);
          return {
            ok: true,
            data: post
              ? { post, outcome: PostDetailOutcome.AVAILABLE }
              : {
                  outcome: projection.state === 'DELETED_OR_REVOKED'
                    ? PostDetailOutcome.DELETED
                    : projection.state === 'NOT_FOUND_OR_NOT_AUTHORIZED'
                      ? PostDetailOutcome.HIDDEN
                      : PostDetailOutcome.UNAVAILABLE,
                },
          };
        } catch {
          return privateReadUnavailable(path);
        }
      }
      if (sourceId !== 'station.social.public') return invalidMomentsOutcome(path);
      const raw = await command<JsonValue>({
        method: 'GET',
        path,
      });
      const result = decodeProtoJsonOutcome(
        projectAvailablePublicMomentOutcome(raw),
        GetPostResponseSchema,
        {
          code: 'INVALID_MOMENTS_RESPONSE',
          message: 'mobile.moments.feed.error',
          method: 'GET',
          path,
        },
      );
      const validated = validateDetailOutcome(result, path);
      if (
        validated.ok && validated.data.post
        && ((reference
          ? validated.data.post.publicFeedRef !== postId || !validated.data.post.id || validated.data.post.isDeleted
          : validated.data.post.id !== postId)
          || !validated.data.post.audience
          || !isPublicSocialAudience(validated.data.post.audience))
      ) return invalidMomentsOutcome(path);
      if (!validated.ok || !validated.data.post) return validated;
      const { post, ...data } = validated.data;
      return verified(async () => ({ ...data, post: (await publicFeed.verifyPublicPosts([post]))[0] }), 'GET', path);
    },

    deletePost: (postId, sourceId = 'station.social.public') => sourceId === 'device.social' ?
      commandProtoJson(
        {
          method: 'DELETE',
          path: `/api/v1/social/moments/${encodeURIComponent(postId)}`,
        },
        DeletePostResponseSchema,
        'mobile.moments.delete.error',
      ) : verified(async () => {
        const ref = publicFeed.publicPostRef(postId);
        await publicFeed.submitPublicFeed(FeedEventKind.POST_TOMBSTONED, create(FeedPayloadSchema, {
          mutation: { case: 'post', value: create(FeedPostMutationSchema, { postId: ref.slice(ref.lastIndexOf('/') + 1) }) },
        }));
        return { success: true };
      }, 'POST', feedPath),

    reactToPost: (postId, reactionKind) => setReaction(postId, reactionKind, true),
    unreactToPost: (postId, reactionKind) => setReaction(postId, reactionKind, false),

    fetchComments: async (postId, cursor, limit, options = {}) => {
      const path = `/api/v1/social/moments/${encodeURIComponent(postId)}/comments`;
      const request = create(ListMomentCommentsRequestSchema, {
        postId,
        cursor,
        limit,
        anchorCommentId: options.anchorCommentId ?? '',
      });
      if (
        !postId || limit < 1 || limit > 100 || !Number.isInteger(limit)
        || (request.anchorCommentId && cursor)
      ) return invalidMomentsOutcome(path);
      if (options.sourceId === 'device.social') {
        try {
          const scope = requirePrivateScope();
          const page = await readPrivateComments(
            request.postId, request.cursor, request.limit, request.anchorCommentId,
          );
          requirePrivateCompletion(scope);
          if (page.postId !== postId) return invalidMomentsOutcome(path);
          const comments = page.comments.map((comment) =>
            privateCommentFromProjection(comment, postId),
          );
          if (
            request.anchorCommentId
            && !comments.some((comment) => comment.id === request.anchorCommentId)
          ) return privateReadUnavailable(path);
          return {
            ok: true,
            data: { comments, nextCursor: page.nextCursor, hasMore: page.hasMore },
          };
        } catch {
          return privateReadUnavailable(path);
        }
      }
      if (
        options.sourceId && options.sourceId !== 'station.social.public'
      ) return invalidMomentsOutcome(path);
      const result = await commandProtoJson(
        {
          method: 'GET',
          path,
          query: {
            cursor: request.cursor || undefined,
            limit: request.limit,
            anchor_comment_id: request.anchorCommentId || undefined,
          },
        },
        ListMomentCommentsResponseSchema,
        'mobile.moments.comment.error',
      );
      const page = projectPublicCommentPage(result, path);
      if (
        page.ok && (page.data.comments.some((comment) => comment.postId !== postId)
          || (request.anchorCommentId
            && !page.data.comments.some((comment) => comment.id === request.anchorCommentId)))
      ) return invalidMomentsOutcome(path);
      if (!page.ok) return page;
      return verified(async () => ({
        ...page.data,
        comments: await publicFeed.verifyPublicComments(postId, page.data.comments),
      }), 'GET', path);
    },

    createComment: (postId, content, replyToCommentId) => verified(async () => {
      const targetPostRef = publicFeed.publicPostRef(postId);
      const request = create(CreateCommentRequestSchema, {
        postId: targetPostRef, content,
        replyToCommentId: replyToCommentId ? publicFeed.publicCommentRef(replyToCommentId) : '',
      });
      const payload: FeedPayload = await publicFeed.submitPublicFeed(FeedEventKind.COMMENT_CREATED, create(FeedPayloadSchema, {
        mutation: { case: 'comment', value: create(FeedCommentMutationSchema, {
          commentId: await publicOperationObjectId(), targetPostRef,
          createRequest: toBinary(CreateCommentRequestSchema, request),
        }) },
      }));
      if (payload.mutation.case !== 'comment') throw new Error('FEED_INVALID_RESPONSE');
      return { comment: publicFeed.committedPublicComment(postId, payload.mutation.value.commentId, replyToCommentId) };
    }, 'POST', feedPath),

    deleteComment: (commentId) => verified(async () => {
      const ref = publicFeed.publicCommentRef(commentId);
      await publicFeed.submitPublicFeed(FeedEventKind.COMMENT_TOMBSTONED, create(FeedPayloadSchema, {
        mutation: { case: 'comment', value: create(FeedCommentMutationSchema, {
          commentId: ref.slice(ref.lastIndexOf('/') + 1), targetPostRef: publicFeed.publicCommentTarget(commentId),
        }) },
      }));
      return { success: true };
    }, 'POST', feedPath),

    setPublicCommentLike: (postId, commentId, active) => verified(async () => {
      const targetPostRef = publicFeed.publicPostRef(postId);
      if (publicFeed.publicCommentTarget(commentId) !== targetPostRef) throw new Error('FEED_INVALID');
      await publicFeed.submitPublicFeed(active ? FeedEventKind.REACTION_SET : FeedEventKind.REACTION_REMOVED,
        create(FeedPayloadSchema, { mutation: { case: 'reaction', value: create(FeedReactionMutationSchema, {
          targetPostRef, targetCommentRef: publicFeed.publicCommentRef(commentId), reactionKind: ReactionKind.REACTION_LIKE,
        }) } }));
      return publicFeed.verifiedPublicCommentLike(commentId);
    }, 'POST', feedPath),
  };
}

function projectAvailablePublicMomentOutcome(
  result: CommandOutcome<JsonValue>,
): CommandOutcome<JsonValue> {
  if (!result.ok || !isJsonRecord(result.data) || 'outcome' in result.data) {
    return result;
  }
  if (
    !isJsonRecord(result.data.post) ||
    !isJsonRecord(result.data.explanation)
  ) {
    return result;
  }
  return {
    ok: true,
    data: {
      post: result.data.post,
      explanation: result.data.explanation,
      outcome: 'POST_DETAIL_OUTCOME_AVAILABLE',
    },
  };
}

function isJsonRecord(value: unknown): value is Record<string, JsonValue> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function validateTimelineOutcome(
  result: CommandOutcome<MomentsFeedPage>,
  path: string,
): CommandOutcome<MomentsFeedPage> {
  if (!result.ok) return result;
  const { outcome, posts, policySummary } = result.data;
  const validOutcome =
    outcome === TimelinePageOutcome.ITEMS ||
    outcome === TimelinePageOutcome.EMPTY ||
    outcome === TimelinePageOutcome.FILTERED_EMPTY;
  const validShape =
    outcome === TimelinePageOutcome.ITEMS
      ? posts.length > 0
      : posts.length === 0;
  const validSummary = Boolean(
    policySummary &&
    policySummary.scannedCount >= posts.length &&
    policySummary.filteredCount === policySummary.scannedCount - posts.length,
  );
  if (validOutcome && validShape && validSummary) return result;
  return invalidMomentsOutcome(path);
}

function validateDetailOutcome(
  result: CommandOutcome<MomentDetailResult>,
  path: string,
): CommandOutcome<MomentDetailResult> {
  if (!result.ok) return result;
  const { outcome, post, explanation } = result.data;
  if (outcome === PostDetailOutcome.AVAILABLE && post && explanation) {
    return result;
  }
  if (
    (outcome === PostDetailOutcome.HIDDEN ||
      outcome === PostDetailOutcome.DELETED ||
      outcome === PostDetailOutcome.UNAVAILABLE) &&
    !post &&
    !explanation
  ) {
    return result;
  }
  return invalidMomentsOutcome(path);
}

function invalidMomentsOutcome<T>(path: string): CommandOutcome<T> {
  return {
    ok: false,
    error: {
      code: 'INVALID_MOMENTS_OUTCOME',
      message: 'mobile.moments.feed.error',
      method: 'GET',
      path,
    },
  };
}

function privateReadUnavailable<T>(path: string): CommandOutcome<T> {
  return {
    ok: false,
    error: {
      code: 'PRIVATE_SOCIAL_READ_UNAVAILABLE',
      message: 'mobile.moments.feed.error',
      method: 'GET',
      path,
    },
  };
}

function privateCommentFromProjection(
  projection: PrivateCommentProjection,
  postId: string,
): Comment {
  if (
    projection.postId !== postId || !projection.commentId
    || !projection.authorPtid || projection.state !== 'COMMENT_POSTED'
    || projection.text === undefined
  ) throw new Error('PRIVATE_COMMENT_RESOURCE_INVALID');
  return create(CommentSchema, {
    id: projection.commentId,
    postId,
    authorPtid: projection.authorPtid,
    content: projection.text,
    replyToCommentId: projection.replyToCommentId,
    likesCount: BigInt(projection.reactions?.find((reaction) => reaction.kind === ReactionKind.REACTION_LIKE)?.count ?? '0'),
    isLiked: projection.reactions?.some((reaction) => reaction.kind === ReactionKind.REACTION_LIKE && reaction.reactedByViewer) ?? false,
    repliesCount: BigInt(projection.repliesCount),
    author: create(PostAuthorSchema, { id: projection.authorPtid }),
    createdAt: projection.createdAtMillis === undefined
      ? undefined : timestampFromDate(new Date(projection.createdAtMillis)),
    updatedAt: projection.updatedAtMillis === undefined
      ? undefined : timestampFromDate(new Date(projection.updatedAtMillis)),
  });
}

function projectPublicCommentPage(
  result: CommandOutcome<ListMomentCommentsResponse>,
  path: string,
): CommandOutcome<CommentsPage> {
  if (!result.ok) return result;
  try {
    return {
      ok: true,
      data: {
        comments: result.data.comments.map(publicCommentFromResource),
        nextCursor: result.data.nextCursor,
        hasMore: result.data.hasMore,
      },
    };
  } catch {
    return {
      ok: false,
      error: {
        code: 'INVALID_MOMENTS_RESPONSE',
        message: 'mobile.moments.comment.error',
        method: 'GET',
        path,
      },
    };
  }
}

function publicCommentFromResource(resource: CommentResource): Comment {
  const metadata = resource.metadata;
  if (!metadata || resource.body.case !== 'publicContent') {
    throw new Error('PUBLIC_COMMENT_RESOURCE_INVALID');
  }
  const author = metadata.author;
  if (!metadata.commentId || !metadata.postId || !author?.ptid) {
    throw new Error('PUBLIC_COMMENT_RESOURCE_INVALID');
  }
  return create(CommentSchema, {
    id: metadata.commentId,
    postId: metadata.postId,
    authorPtid: author.ptid,
    content: resource.body.value.text,
    createdAt: metadata.createdAt,
    updatedAt: metadata.updatedAt,
    isDeleted: metadata.isDeleted,
    publicFeedRef: metadata.publicFeedRef,
    replyToPublicFeedRef: metadata.replyToPublicFeedRef,
    typedMentions: resource.body.value.mentions,
    author: create(PostAuthorSchema, {
      id: author.ptid,
      username: author.acct,
      displayName: '',
    }),
    likesCount: metadata.reactionsCount,
    replyToCommentId: metadata.replyToCommentId,
    repliesCount: metadata.repliesCount,
  });
}
