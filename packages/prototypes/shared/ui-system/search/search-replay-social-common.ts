/** Social branch of the existing byte-verified pre-write sample mapper. */
import type { ArtifactRef, CapturedReadOperation, CapturedResourceRef, PrototypeSearchReplay } from './search-replay.types';
import type { SocialCommonObject, SocialProjection } from './search-replay-social.types';
import { capturedResourceSchema, checkInputBudget, ensure, nativeSocialSchema, readObservationSchema } from './search-replay-schema';
import { capturedReadKey, capturedResourceKey, capturedRowRead, capturedRows } from './search-replay-reads';

type JsonObject = Record<string, unknown>;
type Digest = { sha256: string; byteLength: number };
export type SocialCommonContext = {
  inputRef: ArtifactRef; samples: JsonObject[]; authorId: string;
  load: (ref: ArtifactRef) => Promise<JsonObject>;
  digest: (text: string) => Promise<Digest>;
  sameRef: (value: unknown, ref: ArtifactRef) => boolean;
};
const object = (value: unknown, detail: string): JsonObject => {
  ensure(value && typeof value === 'object' && !Array.isArray(value), 'INVALID_SOCIAL_OBSERVATION', detail);
  return value as JsonObject;
};
const list = (value: unknown, detail: string): unknown[] => {
  ensure(Array.isArray(value), 'INVALID_SOCIAL_OBSERVATION', detail);
  return value;
};
const pick = (value: JsonObject, keys: string[]) =>
  Object.fromEntries(keys.map(key => [key, value[key]]));
const acquired = (value: unknown) => value === undefined ? { status: 'unknown' } : { status: 'acquired', value };
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value)
    .sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, canonical(item)]));
  return value;
}
const same = (left: unknown, right: unknown) => JSON.stringify(canonical(left)) === JSON.stringify(canonical(right));
/** Bind preparation to the consumed row, complete read vector and actual Open.
 * Public frames need this fence too; they have no private-row normalization.
 */
export function socialCommonFingerprint(replay: PrototypeSearchReplay, projection: SocialProjection) {
  const context = projection.openedBy[0];
  const frame = replay.frames.find(frame => frame.id === context.frameId);
  return JSON.stringify([
    projection, frame && [frame.id, frame.revision, frame.mode, frame.filter],
    frame && capturedRows(frame).find(row => row.rowKey === context.rowKey),
    frame && capturedRowRead(frame, context.rowKey),
    frame?.readObservation?.reads.find(read => read.requestId === context.readRequestId),
    frame?.targets.find(target => target.rowKey === context.rowKey),
    replay.opens.find(open => open.originalRequestId === context.originalRequestId),
  ]);
}

async function verifyBody(
  context: SocialCommonContext, entry: SocialCommonObject, projection: SocialProjection, privateOwner: boolean,
) {
  const all = [projection.post, ...projection.comments];
  ensure(entry.bodies.length === all.length && new Set(entry.bodies.map(body => body.id)).size === all.length,
    'INCOMPLETE_SOCIAL_WINDOW', projection.key);
  for (const body of all) {
    const binding = entry.bodies.find(item => item.id === body.id);
    const sample = context.samples.find(item => item.sampleKey === binding?.sampleKey);
    const comment = 'postId' in body;
    ensure(binding && sample && sample.kind === (comment ? 'social-comment' : 'social-post')
      && sample.authorKey === 'bob' && typeof sample.text === 'string'
      && sample.text.length > 0 && body.authorId === context.authorId
      && sample.audience === (privateOwner ? 'FRIENDS' : 'PUBLIC')
      && projection.post.audienceKind.status === 'acquired'
      && (privateOwner ? ['FRIENDS', 8] : ['PUBLIC', 1]).includes(projection.post.audienceKind.value),
    'WRONG_SOCIAL_SAMPLE', body.id);
    const expected = await context.digest(sample.text);
    const idHash = (await context.digest(body.id)).sha256;
    const receipt = await context.load(binding.receiptRef);
    const readback = await context.load(binding.readbackRef);
    const write = object(receipt.receipt, 'Social original write');
    const original = object(readback.readback, 'Social original readback');
    const hashField = comment ? 'commentIdSha256' : 'postIdSha256';
    const publicIdField = comment ? 'commentId' : 'transientPostId';
    ensure(same(sample.textDigest, expected) && same(receipt.textDigest, expected)
      && context.sameRef(receipt.inputRef, context.inputRef) && context.sameRef(readback.inputRef, context.inputRef)
      && receipt.sampleKey === sample.sampleKey && readback.sampleKey === sample.sampleKey
      && receipt.resourceIdSha256 === idHash && (receipt.resourceId === null || receipt.resourceId === body.id)
      && (privateOwner ? write[hashField] === idHash : write[publicIdField] === body.id)
      && original[hashField] === idHash && original.textSha256 === expected.sha256
      && original.textByteLength === expected.byteLength
      && original.authorPtidSha256 === (await context.digest(context.authorId)).sha256,
    'WRONG_SOCIAL_BODY_RECEIPT', body.id);
    if (comment) {
      const parentBody = entry.bodies.find(item => item.id === projection.post.id)!;
      ensure(binding.parentReceiptRef && context.sameRef(binding.parentReceiptRef, parentBody.receiptRef)
        && sample.parentKey === parentBody.sampleKey && receipt.parentId === projection.post.id
        && (!privateOwner || write.postIdSha256 === (await context.digest(projection.post.id)).sha256)
        && original.postIdSha256 === (await context.digest(projection.post.id)).sha256,
      'WRONG_SOCIAL_BODY_PARENT', body.id);
      const replySample = body.replyToCommentId
        ? entry.bodies.find(item => item.id === body.replyToCommentId)?.sampleKey : null;
      ensure((sample.replyToKey ?? null) === replySample, 'WRONG_SOCIAL_BODY_REPLY', body.id);
    } else ensure(sample.parentKey === null && receipt.parentId === null && !binding.parentReceiptRef,
      'WRONG_SOCIAL_BODY_PARENT', body.id);
    // Only pre-write text is installed. Original body digests are checked below.
    body.text = sample.text;
  }
}

export async function prepareSocialCommonObjects(replay: PrototypeSearchReplay, context: SocialCommonContext) {
  const mappings = replay.commonFixture?.objects ?? [];
  const projections = replay.objects.filter((item): item is SocialProjection => item.kind === 'social');
  ensure(mappings.length === projections.length && new Set(mappings.map(item => item.objectKey)).size === mappings.length,
    'INCOMPLETE_SOCIAL_PROJECTION', 'common objects');
  const verified = new Map<string, string>();
  for (const projection of projections) {
    const mapping = mappings.find(item => item.objectKey === projection.key);
    const opened = projection.openedBy[0];
    const frame = replay.frames.find(item => item.id === opened.frameId);
    const target = frame?.targets.find(item => item.rowKey === opened.rowKey
      && item.originalRequestId === opened.originalRequestId);
    ensure(mapping && target && target.objectKey === projection.key && frame
      && (target.binding === 'social.device.open' || target.binding === 'social.station.public.open')
      && mapping.originalRequestId === opened.originalRequestId
      && opened.provenance.some(ref => context.sameRef(ref, mapping.targetObservationRef))
      && projection.provenance.some(ref => context.sameRef(ref, mapping.targetObservationRef)),
    'WRONG_SOCIAL_OBSERVATION_BINDING', projection.key);
    const observed = await context.load(mapping.targetObservationRef);
    capturedResourceSchema(observed.requested, 'Social original requested resource');
    capturedResourceSchema(observed.resolved, 'Social original resolved resource');
    const originalRead = object(observed.read, 'Social original read');
    readObservationSchema({ responseRead: originalRead, reads: [originalRead], rows: [] }, 'Social original read');
    const read = frame.readObservation?.reads.find(item => item.requestId === target.readRequestId);
    const destination = object(observed.destination, 'Social original destination');
    const originalPost = object(observed.post, 'Social original post');
    const originalComments = list(observed.comments, 'Social original window').map(item => object(item, 'Social comment'));
    const originalWindow = object(observed.window, 'Social original window state');
    ensure(observed.accepted === true && observed.identity === replay.identity.readIdentity
      && observed.actorId === projection.actorId && String(observed.sessionEpoch) === projection.activationId
      && observed.originalRequestId === opened.originalRequestId && observed.generation === opened.originalGeneration
      && observed.sourceId === target.sourceId && observed.rowKey === target.rowKey
      && observed.readRequestId === target.readRequestId && read
      && capturedReadKey(originalRead as CapturedReadOperation) === capturedReadKey(read)
      && observed.resolverBinding === target.binding && observed.noStore === projection.noStore
      && observed.retention === projection.retention
      && destination.postId === target.destination.postId && destination.commentId === target.destination.commentId
      && capturedResourceKey(observed.requested as CapturedResourceRef) === capturedResourceKey(target.requested)
      && capturedResourceKey(observed.resolved as CapturedResourceRef) === capturedResourceKey(target.resolved)
      && projection.revision === target.resolved.contentRevision,
    'WRONG_SOCIAL_ORIGINAL_OPERATION', projection.key);
    await verifyBody(context, mapping, projection, target.binding === 'social.device.open');
    const body = async (original: JsonObject, text: string) =>
      ensure(same(original.body, await context.digest(text)), 'WRONG_SOCIAL_LOADED_BODY', String(original.id));
    await body(originalPost, projection.post.text);
    ensure(originalComments.length === projection.comments.length, 'INCOMPLETE_SOCIAL_WINDOW', projection.key);
    for (let index = 0; index < originalComments.length; index++) {
      const original = originalComments[index];
      const comment = projection.comments[index];
      ensure(original.id === comment.id, 'WRONG_SOCIAL_WINDOW_ORDER', projection.key);
      await body(original, comment.text);
    }
    const fields = ['id', 'authorId', 'generation', 'createdAtMillis', 'reactions', 'display'];
    const expected = {
      ...projection,
      post: { ...pick(originalPost, [...fields, 'contentKind', 'state', 'audienceKind', 'commentsCount', 'trust']),
        text: projection.post.text },
      comments: originalComments.map((original, index) => ({
        ...pick(original, [...fields, 'postId', 'replyToCommentId', 'likesCount', 'isLiked', 'repliesCount']),
        text: projection.comments[index].text,
      })),
      authors: observed.authors,
      viewer: observed.viewer,
      window: Object.fromEntries(['loaded', 'loading', 'hasMore', 'nextCursor', 'state', 'errorCode']
        .map(key => [key, acquired(originalWindow[key])])),
    };
    nativeSocialSchema(expected, 'original Social projection');
    ensure(same(projection, expected), 'WRONG_SOCIAL_LOADED_FIELDS', projection.key);
    // Repeated opened windows must not multiply the shared sample beyond the
    // existing Portal budget before admission gets a chance to run.
    checkInputBudget(replay);
    verified.set(projection.key, socialCommonFingerprint(replay, projection));
  }
  return verified;
}
