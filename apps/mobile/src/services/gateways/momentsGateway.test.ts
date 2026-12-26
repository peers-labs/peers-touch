// @ts-nocheck -- Vitest is supplied by the repository test runner.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fromBinary } from '@bufbuild/protobuf';

const commandMock = vi.hoisted(() => vi.fn());
const signed = vi.hoisted(() => ({
  submitPublicFeed: vi.fn(async (_kind, payload) => payload),
  verifyPublicPosts: vi.fn(async (posts) => posts),
  verifyPublicComments: vi.fn(async (_postId, comments) => comments),
  committedPublicPost: vi.fn(id => ({ id })),
  publicPostRef: vi.fn(() => 'oss://station-a/post/42'),
  verifiedPublicReactions: vi.fn(() => []),
}));
vi.mock('../publicFeedNative', () => ({ createMobilePublicFeed: () => signed }));
vi.mock('../../runtimes/mutationAdmission', async (original) => ({
  ...await original(),
  requireMobileMutationAdmission: vi.fn(),
}));

vi.mock('./gatewayTypes', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./gatewayTypes')>();
  return {
    ...actual,
    createGatewayTransport: () => ({
      command: commandMock,
      stationUrl: 'https://station.example',
    }),
  };
});

import type { MobileAuthSession } from '../../features/auth/authSession';
import {
  ActivitySource_Kind,
  Audience_Kind,
  CreatePostRequestSchema,
  PostDetailOutcome,
  PostType,
  ReactionKind,
  TimelinePageOutcome,
  TimelineSort,
} from '../../gen/proto/domain/social/post_pb';
import { createMomentsGateway } from './momentsGateway';
import { FeedEventKind } from '../../gen/proto/domain/social/feed_log_pb';

const session = {
  stationPeerId: 'station-a',
  stationUrl: 'https://station.example',
  sessionId: 'session-a',
  deviceId: 'device-a',
  lifecycleGeneration: 1,
  actorRef: { ptid: 'ptid:alice' },
  authenticatedAt: 1,
} satisfies MobileAuthSession;

beforeEach(() => {
  vi.clearAllMocks();
  commandMock.mockReset();
  commandMock.mockResolvedValue({
    ok: true,
    data: { success: true, reactions: [] },
  });
});

describe('Moments reaction routes', () => {
  it('submits a public draft only through the signed Native owner', async () => {
    const result = await createMomentsGateway(session).createMoment({
      kind: 'text', text: 'retained draft',
      audience: { kind: Audience_Kind.PUBLIC },
    }, 'draft-1:1');
    expect(result.ok).toBe(true);
    expect(signed.submitPublicFeed).toHaveBeenCalledExactlyOnceWith(
      FeedEventKind.POST_CREATED, expect.objectContaining({
        mutation: expect.objectContaining({ case: 'post' }),
      }), 'draft-1:1',
    );
    expect(commandMock).not.toHaveBeenCalled();
  });
  it('retains the private Station author-delete route for device content only', async () => {
    await createMomentsGateway(session).deletePost('post/1', 'device.social');

    expect(commandMock).toHaveBeenCalledWith({
      method: 'DELETE',
      path: '/api/v1/social/moments/post%2F1',
    });
  });

  it('only signs a public repost and binds it to the original verified canonical reference', async () => {
    const gateway = createMomentsGateway(session);
    const draft = { kind: 'repost', originalPostId: 'receiver-local-77', text: '', audience: { kind: Audience_Kind.PUBLIC } };
    await expect(gateway.createMoment({ ...draft, audience: { kind: Audience_Kind.FRIENDS } }, 'share')).resolves.toMatchObject({ ok: false });
    expect(signed.submitPublicFeed).not.toHaveBeenCalled();
    await expect(gateway.createMoment(draft, 'share')).resolves.toMatchObject({ ok: true });
    const [kind, payload, operationId] = signed.submitPublicFeed.mock.calls[0];
    expect(kind).toBe(FeedEventKind.POST_CREATED);
    expect(operationId).toBe('share');
    expect(signed.publicPostRef).toHaveBeenCalledExactlyOnceWith(draft.originalPostId);
    expect(fromBinary(CreatePostRequestSchema, payload.mutation.value.createRequest)).toMatchObject({
      audience: { kind: Audience_Kind.PUBLIC },
      content: { case: 'repost', value: { originalPostId: 'oss://station-a/post/42', comment: '' } },
    });
    expect(commandMock).not.toHaveBeenCalled();
  });

  it('signs an exact reaction target instead of posting a Station mutation', async () => {
    await createMomentsGateway(session).reactToPost('post/1', 2);

    expect(signed.submitPublicFeed).toHaveBeenCalledExactlyOnceWith(
      FeedEventKind.REACTION_SET, expect.objectContaining({
        mutation: { case: 'reaction', value: expect.objectContaining({ targetPostRef: 'oss://station-a/post/42', reactionKind: 2 }) },
      }),
    );
    expect(commandMock).not.toHaveBeenCalled();
  });

  it('uses the canonical Station post-scoped unreact command', async () => {
    await createMomentsGateway(session).unreactToPost('post/1', 2);

    expect(signed.submitPublicFeed).toHaveBeenCalledExactlyOnceWith(
      FeedEventKind.REACTION_REMOVED, expect.anything(),
    );
    expect(commandMock).not.toHaveBeenCalled();
  });
});

describe('Moments Station protobuf JSON decoding', () => {
  it('sends canonical HOT ranking only on the public Explore timeline', async () => {
    commandMock.mockResolvedValueOnce({
      ok: true,
      data: {
        posts: [],
        next_cursor: '',
        has_more: false,
        outcome: 'TIMELINE_PAGE_OUTCOME_EMPTY',
        policy_summary: { scanned_count: 0, filtered_count: 0 },
      },
    });

    await createMomentsGateway(session).fetchPublicFeed(
      'explore-cursor',
      20,
      TimelineSort.HOT,
    );

    expect(commandMock).toHaveBeenCalledWith({
      method: 'GET',
      path: '/api/v1/social/timeline',
      query: {
        type: 2,
        cursor: 'explore-cursor',
        limit: 20,
        sort: TimelineSort.HOT,
      },
    });
  });

  it('requests authored posts by canonical Actor PTID', async () => {
    commandMock.mockResolvedValueOnce({
      ok: true,
      data: {
        posts: [],
        next_cursor: '',
        has_more: false,
        outcome: 'TIMELINE_PAGE_OUTCOME_EMPTY',
        policy_summary: { scanned_count: 0, filtered_count: 0 },
      },
    });

    await createMomentsGateway(session).fetchUserFeed(
      'ptid:bob',
      'profile-cursor',
      30,
    );

    expect(commandMock).toHaveBeenCalledWith({
      method: 'GET',
      path: '/api/v1/social/timeline',
      query: {
        type: 1,
        actor_ptid: 'ptid:bob',
        cursor: 'profile-cursor',
        limit: 30,
      },
    });
  });

  it('decodes snake-case Station locators and hands posts and comments to Native verification', async () => {
    commandMock
      .mockResolvedValueOnce({
        ok: true,
        data: {
          posts: [snakePost()],
          next_cursor: 'cursor-2',
          has_more: true,
          outcome: 'TIMELINE_PAGE_OUTCOME_ITEMS',
          policy_summary: {
            scanned_count: 1,
            filtered_count: 0,
          },
          explanations: [
            {
              object_id: 'post-1',
              source: {
                kind: 'ACTIVITY_SOURCE_LOCAL',
                station_peer_id: 'station-a',
              },
            },
          ],
        },
      })
      .mockResolvedValueOnce({
        ok: true,
        data: {
          post: snakePost(),
          explanation: {
            object_id: 'post-1',
            source: { kind: 'ACTIVITY_SOURCE_LOCAL' },
          },
          resource: {
            metadata: { post_id: 'post-1' },
          },
        },
      })
      .mockResolvedValueOnce({
        ok: true,
        data: {
          comments: [snakeCommentResource()],
          next_cursor: 'comment-cursor',
          has_more: true,
        },
      });

    const gateway = createMomentsGateway(session);
    const feed = await gateway.fetchFeed('', 20);
    const detail = await gateway.getPost('post-1');
    const comments = await gateway.fetchComments('post-1', '', 15);

    expect(feed).toMatchObject({
      ok: true,
      data: {
        nextCursor: 'cursor-2',
        hasMore: true,
        outcome: TimelinePageOutcome.ITEMS,
        policySummary: {
          scannedCount: 1,
          filteredCount: 0,
        },
        posts: [
          {
            id: 'post-1',
            authorPtid: 'ptid:alice',
            type: PostType.TEXT,
            content: { case: 'textPost', value: { text: 'Hello' } },
            stats: { commentsCount: 4n },
            author: { displayName: 'Alice' },
            audience: { kind: Audience_Kind.PUBLIC },
            reactions: [
              {
                kind: ReactionKind.REACTION_LIKE,
                count: 2n,
                reactedByViewer: true,
              },
            ],
          },
        ],
        explanations: [
          {
            objectId: 'post-1',
            source: {
              kind: ActivitySource_Kind.ACTIVITY_SOURCE_LOCAL,
              stationPeerId: 'station-a',
            },
          },
        ],
      },
    });
    expect(detail).toMatchObject({
      ok: true,
      data: {
        post: { id: 'post-1', authorPtid: 'ptid:alice' },
        explanation: { objectId: 'post-1' },
        outcome: PostDetailOutcome.AVAILABLE,
      },
    });
    expect(comments).toMatchObject({
      ok: true,
      data: {
        nextCursor: 'comment-cursor',
        hasMore: true,
        comments: [
          {
            id: 'comment-1',
            postId: 'post-1',
            authorPtid: 'ptid:bob',
            author: {
              displayName: '',
              username: 'bob@example.test',
            },
            likesCount: 1n,
            replyToCommentId: 'comment-root',
          },
        ],
      },
    });
    expect(signed.verifyPublicPosts).toHaveBeenCalledTimes(2);
    expect(signed.verifyPublicComments).toHaveBeenCalledExactlyOnceWith('post-1', expect.any(Array));
  });

  it('withholds Station content when the signed read rejects it', async () => {
    commandMock.mockResolvedValueOnce({
      ok: true, data: { post: snakePost(), explanation: { object_id: 'post-1' } },
    });
    signed.verifyPublicPosts.mockRejectedValueOnce(new Error('FEED_PROJECTION_TAMPERED'));
    await expect(createMomentsGateway(session).getPost('post-1')).resolves.toMatchObject({
      ok: false, error: { code: 'FEED_PROJECTION_TAMPERED' },
    });
  });

  it('does not present a rejected read as a restriction on the viewing device', async () => {
    commandMock.mockResolvedValueOnce({
      ok: true, data: { post: snakePost(), explanation: { object_id: 'post-1' } },
    });
    signed.verifyPublicPosts.mockRejectedValueOnce(new Error('FEED_WRITER_NOT_AUTHORIZED'));

    await expect(createMomentsGateway(session).getPost('post-1')).resolves.toMatchObject({
      ok: false,
      error: {
        code: 'FEED_WRITER_NOT_AUTHORIZED',
        message: 'moments.publicFeed.verificationFailed',
      },
    });
  });

  it('only opens the verified canonical original even when the receiver uses a different ID', async () => {
    const reference = 'oss://station-a/post/42';
    const gateway = createMomentsGateway(session);
    const shell = postRef => ({ post: { ...snakePost(), public_feed_ref: postRef }, explanation: { object_id: 'post-1' } });
    commandMock.mockResolvedValueOnce({ ok: true, data: shell('oss://station-b/post/42') });
    await expect(gateway.getPost(reference)).resolves.toMatchObject({ ok: false });
    expect(signed.verifyPublicPosts).not.toHaveBeenCalled();

    commandMock.mockResolvedValueOnce({ ok: true, data: shell(reference) });
    await expect(gateway.getPost(reference)).resolves.toMatchObject({
      ok: true, data: { post: { id: 'post-1', publicFeedRef: reference } },
    });
    expect(commandMock).toHaveBeenLastCalledWith({ method: 'GET', path: '/api/v1/social/moments/by-ref/station-a/42' });
    expect(signed.verifyPublicPosts).toHaveBeenCalledTimes(1);
  });

  it('rejects private Comment resources at the public Mobile projection boundary', async () => {
    commandMock.mockResolvedValueOnce({
      ok: true,
      data: {
        comments: [
          {
            metadata: {
              comment_id: 'comment-private',
              post_id: 'post-private',
              author: {
                ptid: 'ptid:bob',
                acct: 'bob@example.test',
              },
            },
            private_content: {},
          },
        ],
      },
    });

    await expect(
      createMomentsGateway(session).fetchComments('post-private', '', 15),
    ).resolves.toMatchObject({
      ok: false,
      error: {
        code: 'INVALID_MOMENTS_RESPONSE',
        path: '/api/v1/social/moments/post-private/comments',
      },
    });
  });

  it('fails visibly when Station JSON does not match the generated schema', async () => {
    commandMock.mockResolvedValueOnce({
      ok: true,
      data: {
        posts: 'not-an-array',
        next_cursor: 'cursor-2',
        has_more: true,
      },
    });

    await expect(
      createMomentsGateway(session).fetchFeed('', 20),
    ).resolves.toEqual({
      ok: false,
      error: {
        code: 'INVALID_MOMENTS_RESPONSE',
        message: 'mobile.moments.feed.error',
        method: 'GET',
        path: '/api/v1/social/timeline',
      },
    });
  });

  it('preserves Station command failures without attempting generated decoding', async () => {
    commandMock.mockResolvedValueOnce({
      ok: false,
      error: {
        code: 'POLICY_REJECTED',
        message: 'mobile.moments.policy.violation',
        status: 403,
        method: 'GET',
        path: '/api/v1/social/timeline',
      },
    });

    await expect(
      createMomentsGateway(session).fetchFeed('', 20),
    ).resolves.toMatchObject({
      ok: false,
      error: {
        code: 'POLICY_REJECTED',
        status: 403,
      },
    });
  });

  it('accepts payload-free typed hidden, deleted, and unavailable details', async () => {
    commandMock
      .mockResolvedValueOnce({
        ok: true,
        data: { outcome: 'POST_DETAIL_OUTCOME_HIDDEN' },
      })
      .mockResolvedValueOnce({
        ok: true,
        data: { outcome: 'POST_DETAIL_OUTCOME_DELETED' },
      })
      .mockResolvedValueOnce({
        ok: true,
        data: { outcome: 'POST_DETAIL_OUTCOME_UNAVAILABLE' },
      });

    const gateway = createMomentsGateway(session);

    await expect(gateway.getPost('hidden')).resolves.toMatchObject({
      ok: true,
      data: { outcome: PostDetailOutcome.HIDDEN },
    });
    await expect(gateway.getPost('deleted')).resolves.toMatchObject({
      ok: true,
      data: { outcome: PostDetailOutcome.DELETED },
    });
    await expect(gateway.getPost('missing')).resolves.toMatchObject({
      ok: true,
      data: { outcome: PostDetailOutcome.UNAVAILABLE },
    });
  });

  it('rejects unspecified or contradictory owner outcomes', async () => {
    commandMock
      .mockResolvedValueOnce({
        ok: true,
        data: {
          posts: [],
          outcome: 'TIMELINE_PAGE_OUTCOME_ITEMS',
          policy_summary: {
            scanned_count: 0,
            filtered_count: 0,
          },
        },
      })
      .mockResolvedValueOnce({
        ok: true,
        data: {
          post: snakePost(),
          outcome: 'POST_DETAIL_OUTCOME_HIDDEN',
        },
      });

    const gateway = createMomentsGateway(session);
    await expect(gateway.fetchFeed('', 20)).resolves.toMatchObject({
      ok: false,
      error: { code: 'INVALID_MOMENTS_OUTCOME' },
    });
    await expect(gateway.getPost('post-1')).resolves.toMatchObject({
      ok: false,
      error: { code: 'INVALID_MOMENTS_OUTCOME' },
    });
  });
});

function snakePost() {
  return {
    id: 'post-1',
    author_ptid: 'ptid:alice',
    type: 'TEXT',
    created_at: '2026-09-16T10:00:00Z',
    stats: {
      comments_count: '4',
    },
    author: {
      id: 'ptid:alice',
      username: 'alice',
      display_name: 'Alice',
    },
    text_post: {
      text: 'Hello',
    },
    audience: {
      kind: 'PUBLIC',
    },
    reactions: [
      {
        kind: 'REACTION_LIKE',
        count: '2',
        reacted_by_viewer: true,
      },
    ],
  };
}

function snakeComment() {
  return {
    id: 'comment-1',
    post_id: 'post-1',
    author_ptid: 'ptid:bob',
    content: 'Reply',
    created_at: '2026-09-16T10:01:00Z',
    author: {
      id: 'ptid:bob',
      username: 'bob',
      display_name: 'Bob',
    },
    likes_count: '1',
    reply_to_comment_id: 'comment-root',
  };
}

function snakeCommentResource() {
  return {
    metadata: {
      comment_id: 'comment-1',
      content_id: 'comment-1',
      post_id: 'post-1',
      reply_to_comment_id: 'comment-root',
      author: {
        ptid: 'ptid:bob',
        acct: 'bob@example.test',
      },
      created_at: '2026-09-16T10:01:00Z',
      reactions_count: '1',
    },
    public_content: {
      text: 'Reply',
    },
  };
}
