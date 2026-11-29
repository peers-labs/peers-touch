// @ts-nocheck -- fixtures intentionally cover the Native projection boundary.

import { create } from '@bufbuild/protobuf';
import { describe, expect, it } from 'vitest';

import {
  PostSchema,
  TextPostSchema,
  TimelinePageOutcome,
} from '../../gen/proto/domain/social/post_pb';
import {
  composeHomeFeedState,
  privateMomentFeedPost,
} from './privateMomentFeedProjection';

const baseProjection = {
  contentId: 'content-1',
  generation: 'generation-1',
  authorPtid: 'ptid:alice',
  audienceKind: 'FRIENDS',
  state: 'CONTENT_READY',
  createdAtMillis: 200,
};

describe('private Moment feed projection', () => {
  it.each(['POLL', 'FUTURE_UNKNOWN'])('refuses %s without a fallback Post or feed row', (kind) => {
    const projection = {
      ...baseProjection,
      postId: 'unsupported-private',
      content: { kind, text: 'must not become a default Post' },
    };
    expect(privateMomentFeedPost(projection)).toBeNull();
    const publicPost = create(PostSchema, {
      id: 'retained-public',
      content: { case: 'textPost', value: create(TextPostSchema, { text: 'retained' }) },
    });
    const home = {
      posts: [publicPost],
      postIndex: new Map([['retained-public', 0]]),
      feedExplanations: new Map(),
      reactionMutations: new Map(),
      selectedDetail: null,
      commentsByPost: new Map(),
      cursor: 'retained-cursor',
      hasMore: true,
      pageOutcome: TimelinePageOutcome.ITEMS,
      loadState: 'idle',
      errorMessage: '',
      failure: null,
    };
    const composed = composeHomeFeedState(home, {
      postsById: { [projection.postId]: projection },
      reactionCommands: [{
        commandId: 'unsupported-command', postId: projection.postId,
        kind: 2, state: 'REACTION_PENDING', attemptCount: 1,
      }],
    });
    expect(composed.posts).toEqual([publicPost]);
    expect(composed.postIndex.has(projection.postId)).toBe(false);
    expect(composed.reactionMutations.has(projection.postId)).toBe(false);
    expect(composed.cursor).toBe('retained-cursor');
  });

  it.each([
    ['TEXT', { kind: 'TEXT', text: 'text' }, 'textPost'],
    ['IMAGE', { kind: 'IMAGE', text: 'image', media: [] }, 'imagePost'],
    ['VIDEO', { kind: 'VIDEO', text: 'video', media: [] }, 'videoPost'],
    ['LINK', {
      kind: 'LINK', text: 'link', url: 'https://example.com', title: 'Example',
    }, 'linkPost'],
    ['REPOST', {
      kind: 'REPOST',
      comment: 'again',
      sourcePostId: 'source-1',
      sourceAuthorPtid: 'ptid:bob',
      sourceKind: 'TEXT',
      sourceText: 'source',
    }, 'repostPost'],
    ['LOCATION', {
      kind: 'LOCATION',
      text: 'here',
      name: 'Place',
      latitude: '1.5',
      longitude: '2.5',
      address: 'Address',
      media: [],
    }, 'locationPost'],
  ])('keeps %s as an explicit canonical Post content kind', (_kind, content, expected) => {
    const post = privateMomentFeedPost({
      ...baseProjection,
      postId: `post-${expected}`,
      content,
    });

    expect(post?.content.case).toBe(expected);
    expect(post?.publicFeedRef).toBe('');
  });

  it('projects authoritative private reaction summaries into the canonical Post', () => {
    const post = privateMomentFeedPost({
      ...baseProjection,
      postId: 'post-reactions',
      content: { kind: 'TEXT', text: 'private' },
      reactions: [{
        kind: 2,
        count: '3',
        reactedByViewer: true,
      }],
      reactionRevision: '7',
      reactionsHydrated: true,
    });

    expect(post?.reactions).toEqual([
      expect.objectContaining({
        kind: 2,
        count: 3n,
        reactedByViewer: true,
      }),
    ]);
  });

  it('deduplicates public and private rows by canonical Post ID', () => {
    const publicPost = create(PostSchema, {
      id: 'post-shared',
      content: {
        case: 'textPost',
        value: create(TextPostSchema, { text: 'encrypted shell' }),
      },
    });
    const home = {
      posts: [publicPost],
      postIndex: new Map([['post-shared', 0]]),
      feedExplanations: new Map(),
      reactionMutations: new Map(),
      selectedDetail: null,
      commentsByPost: new Map(),
      cursor: 'home-cursor',
      hasMore: true,
      pageOutcome: TimelinePageOutcome.ITEMS,
      loadState: 'idle',
      errorMessage: '',
      failure: null,
    };
    const composed = composeHomeFeedState(home, {
      postsById: {
        'post-shared': {
          ...baseProjection,
          postId: 'post-shared',
          content: { kind: 'TEXT', text: 'decrypted content' },
        },
      },
    });

    expect(composed.posts).toHaveLength(1);
    expect(composed.posts[0].content.value.text).toBe('decrypted content');
    expect(composed.cursor).toBe('home-cursor');
  });

  it('projects an unknown private command without optimistic final state', () => {
    const home = {
      posts: [],
      postIndex: new Map(),
      feedExplanations: new Map(),
      reactionMutations: new Map(),
      selectedDetail: null,
      commentsByPost: new Map(),
      cursor: '',
      hasMore: false,
      pageOutcome: TimelinePageOutcome.EMPTY,
      loadState: 'idle',
      errorMessage: '',
      failure: null,
    };
    const composed = composeHomeFeedState(home, {
      postsById: {
        'private-1': {
          ...baseProjection,
          postId: 'private-1',
          content: { kind: 'TEXT', text: 'private' },
          reactions: [],
        },
      },
      reactionCommands: [{
        commandId: 'reaction-1',
        postId: 'private-1',
        kind: 2,
        operation: 'REACT',
        state: 'REACTION_UNKNOWN_OUTCOME',
        attemptCount: 1,
        projectionRevision: '0',
        errorCode: 'REACTION_RESULT_UNKNOWN',
      }],
    });

    expect(composed.reactionMutations.get('private-1')).toMatchObject({
      reactionKind: 2,
      status: 'unknown-outcome',
      errorMessage: 'REACTION_RESULT_UNKNOWN',
    });
    expect(composed.posts[0].reactions).toEqual([]);
  });
});
