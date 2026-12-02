import { create, equals, fromBinary, toBinary } from '@bufbuild/protobuf';
import {
  FeedBundleSchema, FeedPayloadSchema, FeedPostMutationSchema, FeedThreadEntrySchema, FeedEventKind,
  type FeedPayload,
} from './gen/proto/domain/social/feed_log_pb';
import { Audience_Kind, CreatePostRequestSchema, type Post } from './gen/proto/domain/social/post_pb';
import { type Comment } from './gen/proto/domain/social/comment_pb';
import { PublicFeedProjection } from './publicFeedProjection';

export function publicPostReferenceParts(ref: string): { homeStation: string; objectId: string } | undefined {
  const match = /^oss:\/\/([A-Za-z0-9][A-Za-z0-9._-]{0,254})\/post\/([1-9][0-9]{0,18})$/.exec(ref);
  if (!match || match[0] !== ref || BigInt(match[2]) > (1n << 63n) - 1n) return undefined;
  return { homeStation: match[1], objectId: match[2] };
}

export function feedBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}
function bytes(encoded: string): Uint8Array {
  return Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
}
export function publicObjectId(): string {
  const values = crypto.getRandomValues(new Uint32Array(2));
  return (((BigInt(values[0]) << 32n) | BigInt(values[1])) & ((1n << 63n) - 1n) || 1n).toString();
}
export async function publicOperationObjectId(operationId?: string): Promise<string> {
  if (!operationId) return publicObjectId();
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(operationId)));
  const prefix = Array.from(digest.slice(0, 8), value => value.toString(16).padStart(2, '0')).join('');
  return ((BigInt(`0x${prefix}`) & ((1n << 63n) - 1n)) || 1n).toString();
}

export function publicFeedErrorKey(error: unknown): string {
  const code = error instanceof Error ? error.message : String(error);
  if (/ACTOR_IDENTITY_INVALID_PROOF|FEED_(PROJECTION_TAMPERED|PROJECTION_UNVERIFIED|INVALID|FORK|(?:HEAD_)?ROLLBACK|SIGNATURE_INVALID|GAP)/.test(code)) return 'moments.publicFeed.verificationFailed';
  if (/FEED_(WRITER_NOT_AUTHORIZED|DEVICE_REQUIRED)/.test(code)) return 'moments.publicFeed.writerRequired';
  if (/FEED_(IDENTITY_REQUIRED|AUTHENTICATION_REQUIRED|SESSION_CHANGED)|MOMENTS_SESSION_STALE/.test(code)) return 'moments.publicFeed.identityRequired';
  if (/FEED_PENDING_ACK|FEED_COMMAND_CONFLICT/.test(code)) return 'moments.publicFeed.pending';
  if (/FEED_POLL_(ADMISSION_PENDING|ADMISSION_UNVERIFIED)/.test(code)) return 'moments.publicFeed.pending';
  return 'moments.publicFeed.retry';
}
type Pending = { commandId: string; kind: FeedEventKind; payloadB64: string };
type Status = { pending?: Pending[] };
type NativeSubmission = {
  state: string; sourceState?: string; bundleB64: string; homeStationPeerId: string;
  errorCode?: string;
};
type NativePage = {
  state: string; actorPtid: string; homeStationPeerId: string;
  bundleB64: string; nextSequence: string; hasMore: boolean;
  threadEntriesB64: string[]; nextThreadCursor: string; threadHasMore: boolean;
  threadCursor: string; sequence: string;
};

export function createPublicFeedClient(
  invoke: <T = unknown>(command: string, args?: Record<string, unknown>) => Promise<T>,
  currentViewer: () => string,
) {
let generation = 0;
let projection = new PublicFeedProjection();
const cursors = new Map<string, { sequence: string; thread: string }>();
const flights = new Map<string, Promise<void>>();
const postRefs = new Map<string, { actor: string; ref: string; handle: string }>();
const commentRefs = new Map<string, { ref: string; target: string }>();
let writeTail: Promise<unknown> = Promise.resolve();
let localHome = '';

function resetPublicFeed(): void {
  generation++;
  projection = new PublicFeedProjection();
  cursors.clear();
  flights.clear();
  postRefs.clear();
  commentRefs.clear();
  writeTail = Promise.resolve();
  localHome = '';
}

async function resumePublicFeed(): Promise<void> {
  const expected = generation;
  const status = await invoke<Status>('social_public_feed_status');
  if (expected !== generation) throw new Error('MOMENTS_SESSION_STALE');
  for (const pending of status.pending ?? []) {
    await enqueue(pending.kind, fromBinary(FeedPayloadSchema, bytes(pending.payloadB64)), pending.commandId, undefined, false);
    if (expected !== generation) throw new Error('MOMENTS_SESSION_STALE');
  }
}

// Reuse a retained command only for the same intent. Native is the sole owner
// of sequence, key selection and exact retry bytes, including process restart.
async function submitPublicFeed(kind: FeedEventKind, payload: FeedPayload, operationId?: string,
  onCommandId?: (commandId: string) => void): Promise<FeedPayload> {
  return enqueue(kind, payload, operationId, onCommandId, true);
}

function enqueue(kind: FeedEventKind, payload: FeedPayload, operationId: string | undefined,
  onCommandId: ((commandId: string) => void) | undefined, project: boolean): Promise<FeedPayload> {
  const expected = generation;
  const flight = writeTail.catch(() => undefined).then(() => {
    if (expected !== generation) throw new Error('MOMENTS_SESSION_STALE');
    return submit(kind, payload, operationId, onCommandId, project);
  });
  writeTail = flight;
  return flight;
}

async function submit(kind: FeedEventKind, payload: FeedPayload, operationId?: string,
  onCommandId?: (commandId: string) => void, project = true): Promise<FeedPayload> {
  const expected = generation;
  const status = await invoke<Status>('social_public_feed_status');
  if (expected !== generation) throw new Error('MOMENTS_SESSION_STALE');
  const pending = status.pending?.[0];
  let commandId = operationId ?? crypto.randomUUID();
  if (pending) {
    const retained = fromBinary(FeedPayloadSchema, bytes(pending.payloadB64));
    const comparison = create(FeedPayloadSchema, payload);
    if (kind === FeedEventKind.POST_CREATED && comparison.mutation.case === 'post' && retained.mutation.case === 'post') {
      comparison.mutation.value.postId = retained.mutation.value.postId;
    }
    if (kind === FeedEventKind.COMMENT_CREATED && comparison.mutation.case === 'comment' && retained.mutation.case === 'comment') {
      comparison.mutation.value.commentId = retained.mutation.value.commentId;
    }
    if (pending.kind !== kind || !equals(FeedPayloadSchema, comparison, retained)) throw new Error('FEED_PENDING_ACK');
    commandId = pending.commandId;
    payload = retained;
  }
  onCommandId?.(commandId);
  if (expected !== generation) throw new Error('MOMENTS_SESSION_STALE');
  const input = { command_id: commandId, kind, payload_b64: feedBase64(toBinary(FeedPayloadSchema, payload)) };
  await invoke('social_public_feed_prepare', { input });
  if (expected !== generation) throw new Error('MOMENTS_SESSION_STALE');
  const result = await invoke<NativeSubmission>('social_public_feed_submit', { input });
  if (expected !== generation) throw new Error('MOMENTS_SESSION_STALE');
  if ((result.state !== 'COMMITTED' && result.sourceState !== 'COMMITTED') || !result.homeStationPeerId) {
    throw new Error('FEED_INVALID_RESPONSE');
  }
  // Restart replay completes retained bytes first; the next verified read
  // reconstructs earlier versions needed for an edit or tombstone.
  if (project) {
    const bundle = fromBinary(FeedBundleSchema, bytes(result.bundleB64));
    for (const event of bundle.events) projection.apply(event, result.homeStationPeerId);
    localHome = result.homeStationPeerId;
  }
  return payload;
}

function committedPublicPost(id: string): Post {
  const ref = `oss://${localHome}/post/${id}`;
  const post = projection.posts.get(ref);
  if (!post) throw new Error('FEED_PROJECTION_UNVERIFIED');
  postRefs.set(id, { actor: post.authorPtid, ref, handle: '' });
  return projection.bindPost({ ...post, id }, currentViewer());
}

function committedPublicComment(postId: string, id: string, replyToCommentId?: string): Comment {
  const ref = `oss://${localHome}/comment/${id}`;
  const comment = projection.comments.get(ref);
  if (!comment || comment.postId !== publicPostRef(postId)) throw new Error('FEED_PROJECTION_UNVERIFIED');
  commentRefs.set(id, { ref, target: comment.postId });
  return { ...comment, id, postId, replyToCommentId: replyToCommentId ?? '' };
}

function verifiedPublicReactions(postId: string): Post['reactions'] {
  return projection.reactionSummaries(publicPostRef(postId), currentViewer());
}

function verifiedPublicCommentLike(commentId: string): Pick<Comment, 'likesCount' | 'isLiked'> {
  const known = commentRefs.get(commentId);
  const comment = known && projection.comments.get(known.ref);
  if (!known || !comment || comment.isDeleted || projection.posts.get(known.target)?.isDeleted) {
    throw new Error('FEED_PROJECTION_UNVERIFIED');
  }
  const bound = projection.bindComment(comment, known.target, currentViewer());
  return { likesCount: bound.likesCount, isLiked: bound.isLiked };
}

async function syncActor(actor: string, handle: string): Promise<void> {
  const existing = flights.get(actor);
  if (existing) return existing;
  const expected = generation;
  const flight = (async () => {
    let lastSynchronized = '';
    // A bounded pass; large histories continue from Native-verified prefixes.
    for (let page = 0; page < 64; page++) {
      const cursor = cursors.get(actor) ?? { sequence: '0', thread: '0' };
      const result = await invoke<NativePage>('social_public_feed_read', { input: {
        actor_ptid: actor, federated_handle: handle, limit: 64,
        after_sequence: cursor.sequence, after_thread_cursor: cursor.thread,
      } });
      if (expected !== generation) throw new Error('MOMENTS_SESSION_STALE');
      if (result.state !== 'VERIFIED' || result.actorPtid !== actor || !result.homeStationPeerId) {
        throw new Error('FEED_INVALID_RESPONSE');
      }
      const bundle = fromBinary(FeedBundleSchema, bytes(result.bundleB64));
      for (const event of bundle.events) projection.apply(event, result.homeStationPeerId);
      for (const encoded of result.threadEntriesB64) {
        const entry = fromBinary(FeedThreadEntrySchema, bytes(encoded));
        if (!entry.receipt?.event) throw new Error('FEED_INVALID_RESPONSE');
        projection.apply(entry.receipt.event, entry.interactionHomeStation);
      }
      const next = { sequence: result.nextSequence, thread: result.nextThreadCursor };
      cursors.set(actor, next);
      if (!result.hasMore && !result.threadHasMore) return;
      const synchronized = `${result.sequence}/${result.threadCursor}`;
      if (next.sequence === cursor.sequence && next.thread === cursor.thread && synchronized === lastSynchronized) {
        throw new Error('FEED_GAP');
      }
      lastSynchronized = synchronized;
    }
    throw new Error('FEED_SYNC_REQUIRED');
  })().finally(() => { if (flights.get(actor) === flight) flights.delete(actor); });
  flights.set(actor, flight);
  return flight;
}

async function verifyPublicPosts(posts: readonly Post[]): Promise<Post[]> {
  const expected = generation;
  const publicPosts = posts.filter(post => post.audience?.kind === Audience_Kind.PUBLIC);
  const actors = new Map(publicPosts.map(post => [post.authorPtid, post.author?.federatedHandle ?? '']));
  // Serialize distinct identity fetches; Native pins roots and owns trust.
  for (const [actor, handle] of actors) await syncActor(actor, handle);
  if (expected !== generation) throw new Error('MOMENTS_SESSION_STALE');
  const viewer = currentViewer();
  return posts.map(post => {
    if (post.audience?.kind !== Audience_Kind.PUBLIC) return post;
    const verified = projection.bindPost(post, viewer);
    postRefs.set(post.id, { actor: post.authorPtid, ref: post.publicFeedRef, handle: post.author?.federatedHandle ?? '' });
    return verified;
  });
}

function publicPostRef(id: string): string {
  const known = postRefs.get(id);
  if (!known) throw new Error('FEED_PROJECTION_UNVERIFIED');
  return known.ref;
}
function publicTextUpdatePayload(id: string, text: string): FeedPayload {
  const ref = publicPostRef(id);
  const request = projection.requestForEdit(ref, currentViewer());
  const content = request.content;
  if (!text.trim()) throw new Error('FEED_INVALID');
  if (content.case === 'repost') content.value.comment = text;
  else if (content.case) content.value.text = text;
  else throw new Error('FEED_UNSUPPORTED_POST_TYPE');
  return create(FeedPayloadSchema, { mutation: { case: 'post', value: create(FeedPostMutationSchema, {
    postId: ref.substring(ref.lastIndexOf('/') + 1),
    createRequest: toBinary(CreatePostRequestSchema, request),
  }) } });
}
function publicCommentRef(id: string): string {
  const known = commentRefs.get(id);
  if (!known) throw new Error('FEED_PROJECTION_UNVERIFIED');
  return known.ref;
}
function publicCommentTarget(id: string): string {
  const known = commentRefs.get(id);
  if (!known) throw new Error('FEED_PROJECTION_UNVERIFIED');
  return known.target;
}
async function verifyPublicComments(postId: string, comments: readonly Comment[]): Promise<Comment[]> {
  const known = postRefs.get(postId);
  if (!known) throw new Error('FEED_PROJECTION_UNVERIFIED');
  const expected = generation;
  await syncActor(known.actor, known.handle);
  if (expected !== generation) throw new Error('MOMENTS_SESSION_STALE');
  return comments.map(comment => {
    const verified = projection.bindComment(comment, known.ref, currentViewer());
    commentRefs.set(comment.id, { ref: verified.publicFeedRef, target: known.ref });
    return verified;
  });
}

return {
  resetPublicFeed, resumePublicFeed, submitPublicFeed, committedPublicPost, committedPublicComment,
  verifiedPublicReactions, verifiedPublicCommentLike, verifyPublicPosts, verifyPublicComments,
  publicPostRef, publicTextUpdatePayload, publicCommentRef, publicCommentTarget,
};
}
