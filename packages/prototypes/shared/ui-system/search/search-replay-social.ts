/** Social owner/resource relationships at the existing Portal admission boundary. */
import type { CapturedFrame, CapturedTarget, PrototypeSearchReplay } from './search-replay.types';
import type { SocialProjection } from './search-replay-social.types';
import { ensure, isPublicSocialAuthority } from './search-replay-schema';
import { capturedResourceKey, capturedRowRead, capturedRows } from './search-replay-reads';

export function admitSocialObject(projection: SocialProjection) {
  const ids = new Set(projection.comments.map(comment => comment.id));
  const authors = new Set(projection.authors.map(author => author.actorId));
  ensure(ids.size === projection.comments.length && !ids.has(projection.post.id),
    'DUPLICATE_SOCIAL_OBJECT', projection.objectKey);
  ensure(authors.size === projection.authors.length
    && projection.viewer.actorId === projection.actorId && projection.viewer.isSelf
    && projection.authors.every(author => author.isSelf === (author.actorId === projection.actorId))
    && authors.has(projection.post.authorId)
    && projection.comments.every(comment => comment.postId === projection.post.id && authors.has(comment.authorId)),
  'WRONG_SOCIAL_AUTHOR', projection.objectKey);
  for (const comment of projection.comments) {
    const visited = new Set([comment.id]);
    let parent = comment.replyToCommentId;
    while (parent) {
      ensure(ids.has(parent) && !visited.has(parent), 'INVALID_SOCIAL_REPLY', comment.id);
      visited.add(parent);
      parent = projection.comments.find(candidate => candidate.id === parent)!.replyToCommentId;
    }
  }
  ensure(projection.commentTopology.status === 'acquired',
    'INCOMPLETE_SOCIAL_PRESENTATION', projection.objectKey);
  const topology = projection.commentTopology.value;
  ensure(topology.length === ids.size && new Set(topology.map(row => row.id)).size === ids.size
    && topology.every(row => ids.has(row.id)), 'INCOMPLETE_SOCIAL_PRESENTATION', projection.objectKey);
  let rootId: string | undefined;
  for (const row of topology) {
    const comment = projection.comments.find(comment => comment.id === row.id)!;
    let root = comment;
    while (root.replyToCommentId) root = projection.comments.find(item => item.id === root.replyToCommentId)!;
    if (root.id === row.id) {
      ensure(row.depth === 0 && row.parentId === undefined, 'WRONG_SOCIAL_PRESENTATION_PARENT', row.id);
      rootId = row.id;
    } else {
      ensure(row.depth === 1 && row.parentId === root.id && row.parentId === rootId,
        'WRONG_SOCIAL_PRESENTATION_PARENT', row.id);
    }
  }
  for (const reactions of [projection.post.reactions, ...projection.comments.map(comment => comment.reactions)]) {
    if (reactions.status === 'acquired') ensure(new Set(reactions.value.map(item => item.kind)).size
      === reactions.value.length, 'DUPLICATE_SOCIAL_REACTION', projection.objectKey);
  }
}

export function admitSocialTarget(
  replay: PrototypeSearchReplay, frame: CapturedFrame, target: CapturedTarget,
  projection: SocialProjection,
) {
  ensure(target.binding === 'social.device.open' || target.binding === 'social.station.public.open',
    'WRONG_SOCIAL_BINDING', target.rowKey);
  const row = capturedRows(frame).find(row => row.rowKey === target.rowKey)!;
  const rowRead = capturedRowRead(frame, target.rowKey);
  const read = frame.readObservation?.reads.find(read => read.requestId === target.readRequestId);
  const source = read?.sources.find(source => source.sourceId === target.sourceId);
  ensure(rowRead?.requestId === target.readRequestId && rowRead.sourceId === target.sourceId
    && capturedResourceKey(rowRead.resource) === capturedResourceKey(target.requested),
  'WRONG_TARGET_READ', target.rowKey);
  const destination = target.destination;
  const resource = target.resolved;
  const comment = destination.commentId !== undefined;
  ensure((row.kind === 'moment' || row.kind === 'content') && row.resource?.sourceId === target.sourceId
    && row.resource.id === resource.id && row.resource.kind === resource.kind
    && resource.authorityNamespace === projection.authorityNamespace
    && projection.sourceId === target.sourceId && projection.post.id === destination.postId
    && source && projection.noStore === (target.binding === 'social.device.open' || source.noStore === true),
  'WRONG_SOCIAL_SOURCE', target.rowKey);
  if (isPublicSocialAuthority(resource.authorityNamespace)) {
    ensure(target.binding === 'social.station.public.open'
      && source.sourceId === 'station.social.public' && source.bindingId === 'social.station.public.read',
    'WRONG_SOCIAL_SOURCE', target.rowKey);
  }
  const unanchoredPublicPost = !comment && !resource.anchor
    && target.binding === 'social.station.public.open' && isPublicSocialAuthority(resource.authorityNamespace);
  ensure(resource.contentRevision && resource.kind === (comment ? 'social-comment' : 'social-post')
    && resource.id === (destination.commentId ?? destination.postId)
    && (unanchoredPublicPost
      || resource.anchor?.kind === (comment ? 'comment' : 'post') && resource.anchor.id === resource.id)
    && (comment ? resource.parent?.kind === 'social-post' && resource.parent.id === destination.postId
      && resource.parent.authorityNamespace === projection.authorityNamespace : resource.parent === undefined),
  'WRONG_RESOLVED_ANCHOR', target.rowKey);
  if (comment) ensure(projection.comments.some(item => item.id === destination.commentId)
    && projection.window.loaded.status === 'acquired' && projection.window.loaded.value,
  'MISSING_SOCIAL_COMMENT', target.rowKey);
  const open = replay.opens.find(open => open.originalRequestId === target.originalRequestId
    && open.frameId === frame.id && open.rowKey === target.rowKey);
  if (open?.outcome === 'accepted') {
    const context = projection.openedBy[0];
    ensure(context.originalRequestId === target.originalRequestId && context.frameId === frame.id
      && context.readRequestId === target.readRequestId && context.rowKey === target.rowKey
      && context.destination.postId === destination.postId && context.destination.commentId === destination.commentId
      && capturedResourceKey(context.resolved) === capturedResourceKey(resource),
    'WRONG_OPENED_CONTEXT', target.rowKey);
  }
}
