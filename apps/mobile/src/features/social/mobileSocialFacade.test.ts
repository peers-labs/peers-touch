// @ts-nocheck -- Vitest is supplied by the repository test runner.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const gateway = vi.hoisted(() => ({
  createMoment: vi.fn(),
  updatePostText: vi.fn(),
  fetchFeed: vi.fn(),
  fetchPublicFeed: vi.fn(),
  getPost: vi.fn(),
  deletePost: vi.fn(),
  reactToPost: vi.fn(),
  unreactToPost: vi.fn(),
  fetchComments: vi.fn(),
  createComment: vi.fn(),
  deleteComment: vi.fn(),
  resumePublicWrites: vi.fn(async () => undefined),
}));

const privateRuntime = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  return {
    listeners,
    snapshot: {
      active: true,
      reconciling: false,
      stationPeerId: 'station-a',
      actorPtid: 'ptid:alice',
      deviceId: 'device-a',
      lifecycleGeneration: '7',
      activationGeneration: 3,
      projections: [],
      postsById: {},
      commentDrafts: [],
      comments: [],
      reactionCommands: [],
      publishStateHistory: ['AUDIENCE_REQUIRED'],
      readStateHistoryByPostId: {},
      lastReport: null,
      errorMessage: null,
    },
    publishPrivateText: vi.fn(),
    publishPrivate: vi.fn(),
    readPrivate: vi.fn(),
    openPrivateMedia: vi.fn(),
    recoverPrivate: vi.fn(),
    submitPrivateComment: vi.fn(),
    readPrivateComments: vi.fn(),
    reconcilePrivate: vi.fn(),
    setPrivateReaction: vi.fn(),
    retryPrivateReaction: vi.fn(),
    invalidatePrivate: vi.fn(),
    trackPublicMomentPublish: vi.fn(async (operation, isPublished) => {
      const result = await operation();
      isPublished(result);
      return result;
    }),
  };
});

vi.mock('../../services/gateways/momentsGateway', () => ({
  createMomentsGateway: () => gateway,
}));

vi.mock('../../runtimes/privateMomentsRuntime', () => ({
  readPrivateMomentsSnapshot: () => privateRuntime.snapshot,
  subscribePrivateMomentsRuntime: (listener: () => void) => {
    privateRuntime.listeners.add(listener);
    return () => privateRuntime.listeners.delete(listener);
  },
  publishPrivateTextMoment: privateRuntime.publishPrivateText,
  publishPrivateMoment: privateRuntime.publishPrivate,
  readPrivateMoment: privateRuntime.readPrivate,
  openPrivateMomentMedia: privateRuntime.openPrivateMedia,
  recoverPrivateMoment: privateRuntime.recoverPrivate,
  submitPrivateComment: privateRuntime.submitPrivateComment,
  readPrivateComments: privateRuntime.readPrivateComments,
  reconcilePrivateMoments: privateRuntime.reconcilePrivate,
  setPrivateMomentReaction: privateRuntime.setPrivateReaction,
  retryPrivateMomentReaction: privateRuntime.retryPrivateReaction,
  invalidatePrivateMoments: privateRuntime.invalidatePrivate,
  trackPublicMomentPublish: privateRuntime.trackPublicMomentPublish,
}));

import {
  createMobileSocialFacade,
  readActiveMobileSocialFacade,
} from './mobileSocialFacade';
import { ReactionKind } from '../../gen/proto/domain/social/post_pb';

const session = {
  stationPeerId: 'station-a',
  stationUrl: 'https://station.example',
  sessionId: 'session-a',
  deviceId: 'device-a',
  lifecycleGeneration: 7,
  actorRef: { ptid: 'ptid:alice' },
  authenticatedAt: 1,
};

let facade: ReturnType<typeof createMobileSocialFacade> | null = null;

beforeEach(() => {
  for (const mock of Object.values(gateway)) mock.mockReset();
  for (const [name, mock] of Object.entries(privateRuntime)) {
    if (name !== 'listeners' && name !== 'snapshot' && vi.isMockFunction(mock)) {
      mock.mockReset();
    }
  }
  gateway.fetchFeed.mockResolvedValue({
    ok: true,
    data: { posts: [], nextCursor: '', hasMore: false, outcome: 2 },
  });
  gateway.getPost.mockResolvedValue({
    ok: true,
    data: {
      outcome: 1,
      post: { id: 'post-1', reactions: [], commentsCount: 1n },
    },
  });
  gateway.fetchComments.mockResolvedValue({
    ok: true,
    data: { comments: [], nextCursor: '', hasMore: false },
  });
  gateway.createComment.mockResolvedValue({
    ok: true,
    data: { comment: { id: 'comment-1' } },
  });
  gateway.reactToPost.mockResolvedValue({
    ok: true,
    data: { success: true, reactions: [{ kind: 2, count: 1n, reactedByMe: true }] },
  });
  gateway.deletePost.mockResolvedValue({
    ok: true,
    data: { success: true },
  });
  privateRuntime.invalidatePrivate.mockResolvedValue([]);
  privateRuntime.snapshot.active = true;
  privateRuntime.snapshot.stationPeerId = 'station-a';
  privateRuntime.snapshot.actorPtid = 'ptid:alice';
  privateRuntime.snapshot.deviceId = 'device-a';
  privateRuntime.snapshot.lifecycleGeneration = '7';
  privateRuntime.snapshot.projections = [];
  privateRuntime.snapshot.postsById = {};
  privateRuntime.snapshot.commentDrafts = [];
  privateRuntime.snapshot.comments = [];
  privateRuntime.snapshot.reactionCommands = [];
});

afterEach(() => {
  facade?.teardown();
  facade = null;
});

describe('Mobile Social facade', () => {
  it('publishes one immutable scope and composes matching public/private projections', () => {
    facade = createMobileSocialFacade(session, { retry: vi.fn(async () => true) });
    facade.activate();

    const projection = facade.state();
    expect(Object.isFrozen(projection)).toBe(true);
    expect(Object.isFrozen(projection.scope)).toBe(true);
    expect(projection.scope).toEqual({
      stationPeerId: 'station-a',
      actorPtid: 'ptid:alice',
      deviceId: 'device-a',
      lifecycleGeneration: '7',
    });
    expect(projection.runtime.privateSocial).not.toBe(privateRuntime.snapshot);
    expect(Object.isFrozen(projection.runtime.privateSocial)).toBe(true);
    expect('gateway' in facade).toBe(false);
    expect(readActiveMobileSocialFacade(session)).toBe(facade);
  });

  it('rejects nested projection mutation without changing current or future state', async () => {
    privateRuntime.snapshot.postsById = {
      'private-1': {
        postId: 'private-1',
        state: 'CONTENT_READY',
        payload: { text: 'private original' },
      },
    };
    facade = createMobileSocialFacade(session, { retry: vi.fn(async () => true) });
    facade.activate();
    gateway.createMoment.mockResolvedValue({
      ok: true,
      data: {
        post: {
          id: 'post-1',
          content: {
            case: 'textPost',
            value: { text: 'public original' },
          },
          reactions: [],
        },
      },
    });

    await facade.intents.publishMoment({
      draftId: 'draft-public-original',
      draftRevision: 1,
      draft: {
        kind: 'text',
        text: 'public original',
        audience: { kind: 1 },
      },
    });
    const projection = facade.state();

    expect(() => {
      projection.home.posts[0].content.value.text = 'mutated';
    }).toThrow(TypeError);
    expect(() => {
      projection.home.posts.push({ id: 'injected' });
    }).toThrow(TypeError);
    expect((projection.home.postIndex as Map<string, number>).set).toBeUndefined();
    expect(() => {
      projection.runtime.privateSocial.postsById['private-1'].payload.text =
        'mutated';
    }).toThrow(TypeError);

    expect(facade.state().home.posts[0].content.value.text)
      .toBe('public original');
    expect(facade.state().runtime.privateSocial.postsById['private-1'].payload.text)
      .toBe('private original');

    privateRuntime.listeners.forEach((listener) => listener());
    expect(facade.state().home.posts[0].content.value.text)
      .toBe('public original');
    expect(facade.state().runtime.privateSocial.postsById['private-1'].payload.text)
      .toBe('private original');
  });

  it('routes public mutations through one intent port and authoritative readback', async () => {
    facade = createMobileSocialFacade(session, { retry: vi.fn(async () => true) });
    facade.activate();
    gateway.createMoment.mockResolvedValue({
      ok: true,
      data: { post: { id: 'post-1', reactions: [] } },
    });

    await expect(facade.intents.publishMoment({
      draftId: 'draft-public',
      draftRevision: 1,
      draft: {
        kind: 'text',
        text: 'hello',
        audience: { kind: 1 },
      },
    })).resolves.toMatchObject({
      route: 'PUBLIC',
      outcome: { ok: true },
    });
    await expect(facade.intents.react('post-1', 2)).resolves.toBe(true);
    await expect(facade.intents.comment('post-1', 'reply')).resolves.toBe(true);

    expect(facade.state().home.posts).toHaveLength(1);
    expect(privateRuntime.trackPublicMomentPublish).toHaveBeenCalledOnce();
    expect(gateway.reactToPost).toHaveBeenCalledWith('post-1', 2);
    expect(gateway.createComment).toHaveBeenCalledWith('post-1', 'reply', undefined);
    expect(gateway.getPost).toHaveBeenCalledWith('post-1');
  });

  it('keeps both feed views unchanged until a signed edit is confirmed', async () => {
    facade = createMobileSocialFacade(session, { retry: vi.fn(async () => true) });
    facade.activate();
    const row = {
      id: 'post-1', authorPtid: 'ptid:alice', author: { displayName: 'Alice' },
      publicFeedRef: 'oss://station-a/post/1', reactions: [{ kind: 2, count: 1n }],
      content: { case: 'textPost', value: { text: 'before' } },
    };
    const edited = { case: 'textPost', value: { text: 'after' } };
    facade.feeds.home.prependPost(row);
    facade.feeds.explore.prependPost(row);
    gateway.updatePostText.mockResolvedValueOnce({
      ok: false, error: { code: 'FEED_PENDING_ACK', message: 'moments.publicFeed.pending' },
    }).mockResolvedValueOnce({
      ok: true, data: { ...row, author: undefined, content: edited, reactions: [] },
    });

    await expect(facade.intents.updatePublicMomentText(row.id, 'after', 'edit-1'))
      .resolves.toMatchObject({ ok: false, error: { code: 'FEED_PENDING_ACK' } });
    expect(facade.state().home.posts[0].content).toEqual(row.content);
    expect(facade.state().explore.posts[0].content).toEqual(row.content);

    await expect(facade.intents.updatePublicMomentText(row.id, 'after', 'edit-1'))
      .resolves.toMatchObject({ ok: true });
    expect(gateway.updatePostText.mock.calls).toEqual([
      [row.id, 'after', 'edit-1'], [row.id, 'after', 'edit-1'],
    ]);
    for (const feed of [facade.state().home, facade.state().explore]) {
      expect(feed.posts[0]).toMatchObject({ content: edited, author: row.author, reactions: row.reactions });
    }
  });

  it('routes every non-public Audience through the private Native owner', async () => {
    privateRuntime.publishPrivateText.mockResolvedValue({
      draftId: 'draft-private',
      draftRevision: 1,
      state: 'PUBLISHED',
      postId: 'private-1',
    });
    facade = createMobileSocialFacade(session, { retry: vi.fn(async () => true) });
    facade.activate();

    await expect(facade.intents.publishMoment({
      draftId: 'draft-private',
      draftRevision: 1,
      draft: {
        kind: 'text',
        text: 'friends only',
        audience: { kind: 8 },
      },
    })).resolves.toMatchObject({
      route: 'PRIVATE',
      projection: { state: 'PUBLISHED', postId: 'private-1' },
    });

    expect(privateRuntime.publishPrivateText).toHaveBeenCalledWith({
      draftId: 'draft-private',
      draftRevision: 1,
      text: 'friends only',
      audience: { kind: 'FRIENDS' },
    });
    expect(gateway.createMoment).not.toHaveBeenCalled();
  });

  it('deletes through Station before converging the local revocation path', async () => {
    gateway.createMoment.mockResolvedValue({
      ok: true,
      data: { post: { id: 'post-owned', reactions: [] } },
    });
    facade = createMobileSocialFacade(session, { retry: vi.fn(async () => true) });
    facade.activate();
    await facade.intents.publishMoment({
      draftId: 'draft-owned',
      draftRevision: 1,
      draft: {
        kind: 'text',
        text: 'owned',
        audience: { kind: 1 },
      },
    });

    await expect(facade.intents.deleteMoment('post-owned')).resolves.toBe(true);

    expect(gateway.deletePost).toHaveBeenCalledWith('post-owned', 'station.social.public');
    expect(facade.state().home.posts).toEqual([]);
    expect(privateRuntime.invalidatePrivate).toHaveBeenCalledWith([{
      reason: 'RESOURCE_DELETED',
      sourceCursor: 'author-delete:post-owned',
      postId: 'post-owned',
    }]);
    expect(gateway.deletePost.mock.invocationCallOrder[0])
      .toBeLessThan(privateRuntime.invalidatePrivate.mock.invocationCallOrder[0]);
  });

  it('routes a private Moment reaction through the Native owner', async () => {
    privateRuntime.snapshot.postsById = {
      'private-1': {
        postId: 'private-1',
        contentId: 'private-1',
        generation: '1',
        authorPtid: 'ptid:bob',
        audienceKind: 'FRIENDS',
        state: 'CONTENT_READY',
        content: { kind: 'TEXT', text: 'private' },
        reactions: [],
      },
    };
    privateRuntime.setPrivateReaction.mockResolvedValue({
      command: {
        commandId: 'reaction-1',
        postId: 'private-1',
        kind: 2,
        operation: 'REACT',
        state: 'REACTION_COMMITTED',
        attemptCount: 1,
        projectionRevision: '2',
      },
      reactions: [{ kind: 2, count: '1', reactedByViewer: true }],
      projectionRevision: '2',
      exactReplay: false,
    });
    facade = createMobileSocialFacade(session, { retry: vi.fn(async () => true) });
    facade.activate();

    await expect(facade.intents.react('private-1', 2)).resolves.toBe(true);

    expect(privateRuntime.setPrivateReaction).toHaveBeenCalledWith(
      'private-1',
      2,
      true,
    );
    expect(gateway.reactToPost).not.toHaveBeenCalled();
    expect(gateway.unreactToPost).not.toHaveBeenCalled();
  });

  it('rehydrates a visible private Moment before reacting', async () => {
    const privatePost = {
      postId: 'private-rollover-1',
      contentId: 'private-rollover-1',
      generation: '1',
      authorPtid: 'ptid:bob',
      audienceKind: 'FRIENDS',
      state: 'CONTENT_READY',
      content: { kind: 'TEXT', text: 'private' },
      reactions: [],
    };
    privateRuntime.snapshot.postsById = { 'private-rollover-1': privatePost };
    privateRuntime.snapshot.commentDrafts = [{
      postId: 'private-rollover-1',
    }];
    privateRuntime.readPrivate.mockResolvedValue(privatePost);
    privateRuntime.setPrivateReaction.mockResolvedValue({
      command: {
        commandId: 'reaction-1',
        postId: 'private-rollover-1',
        kind: 2,
        operation: 'REACT',
        state: 'REACTION_COMMITTED',
        attemptCount: 1,
        projectionRevision: '2',
      },
      reactions: [{ kind: 2, count: '1', reactedByViewer: true }],
      projectionRevision: '2',
      exactReplay: false,
    });
    facade = createMobileSocialFacade(session, { retry: vi.fn(async () => true) });
    facade.activate();
    facade.teardown();
    privateRuntime.snapshot.active = false;
    privateRuntime.snapshot.stationPeerId = null;
    privateRuntime.snapshot.actorPtid = null;
    privateRuntime.snapshot.postsById = {};
    privateRuntime.snapshot.commentDrafts = [];
    facade = createMobileSocialFacade(session, { retry: vi.fn(async () => true) });
    facade.activate();

    await expect(facade.intents.react('private-rollover-1', 2)).resolves.toBe(true);

    expect(privateRuntime.readPrivate).toHaveBeenCalledWith('private-rollover-1');
    expect(privateRuntime.setPrivateReaction).toHaveBeenCalledWith(
      'private-rollover-1',
      2,
      true,
    );
    expect(gateway.reactToPost).not.toHaveBeenCalled();
  });

  it('uses the generated LIKE kind and the original command for private comment intent and retry', async () => {
    privateRuntime.snapshot.postsById = {
      'private-1': {
        postId: 'private-1', contentId: 'private-1', generation: '1',
        authorPtid: 'ptid:bob', audienceKind: 'FRIENDS', state: 'CONTENT_READY',
        content: { kind: 'TEXT', text: 'private' }, reactions: [],
      },
    };
    privateRuntime.snapshot.comments = [{
      postId: 'private-1', commentId: 'root', state: 'COMMENT_POSTED',
      reactions: [{ kind: ReactionKind.REACTION_LIKE, count: '1', reactedByViewer: true }],
    }];
    const result = {
      command: {
        commandId: 'original-unlike', postId: 'private-1', commentId: 'root',
        kind: ReactionKind.REACTION_LIKE, operation: 'UNREACT',
        state: 'REACTION_UNKNOWN_OUTCOME', attemptCount: 1, projectionRevision: '1',
      },
      reactions: [], projectionRevision: '1', exactReplay: false,
    };
    privateRuntime.setPrivateReaction.mockResolvedValue(result);
    privateRuntime.retryPrivateReaction.mockResolvedValue({
      ...result, command: { ...result.command, state: 'REACTION_COMMITTED' },
    });
    facade = createMobileSocialFacade(session, { retry: vi.fn(async () => true) });
    facade.activate();
    await expect(facade.intents.reactComment('private-1', 'root')).resolves.toBe(false);
    expect(privateRuntime.setPrivateReaction).toHaveBeenCalledExactlyOnceWith(
      'private-1', ReactionKind.REACTION_LIKE, false, 'root',
    );
    privateRuntime.snapshot.reactionCommands = [result.command];
    await expect(facade.intents.retryCommentReaction('private-1', 'root')).resolves.toBe(true);
    expect(privateRuntime.retryPrivateReaction).toHaveBeenCalledExactlyOnceWith('original-unlike');
    expect(privateRuntime.setPrivateReaction).toHaveBeenCalledOnce();
    expect(gateway.reactToPost).not.toHaveBeenCalled();
  });

  it('fences an in-flight completion after teardown', async () => {
    let resolvePublish: (value: unknown) => void = () => undefined;
    gateway.createMoment.mockReturnValue(new Promise((resolve) => {
      resolvePublish = resolve;
    }));
    facade = createMobileSocialFacade(session, { retry: vi.fn(async () => true) });
    facade.activate();

    const completion = facade.intents.publishMoment({
      draftId: 'draft-stale',
      draftRevision: 1,
      draft: {
        kind: 'text',
        text: 'stale',
        audience: { kind: 1 },
      },
    });
    facade.teardown();
    resolvePublish({ ok: true, data: { post: { id: 'stale-post' } } });

    await expect(completion).rejects.toThrow('mobile.social.facadeTornDown');
    expect(readActiveMobileSocialFacade()).toBeNull();
  });

  it('keeps key and bearer material outside the Web projection', () => {
    facade = createMobileSocialFacade(session, { retry: vi.fn(async () => true) });
    facade.activate();

    const serialized = JSON.stringify(facade.state());
    const forbiddenSecretFields = [
      'bearer',
      'rootKey',
      'privateKey',
      ['recovery', 'Phrase'].join(''),
    ];
    expect(serialized).not.toMatch(new RegExp(forbiddenSecretFields.join('|'), 'i'));
  });
});
