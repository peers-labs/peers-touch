/** Prepare original Search rows and content targets from pre-write inputs. */
import type {
  ArtifactRef, CapturedActionInterval, CapturedFrame, CapturedReadObservation,
  MessagingProjection, PrototypeSearchReplay,
} from './search-replay.types';
import { capturedReadKey, capturedResourceKey, capturedRowRead, capturedRows } from './search-replay-reads';
import {
  artifactRefSchema, checkInputBudget, ensure, nativeEnvelopeSchema, readObservationSchema,
} from './search-replay-schema';
import { prepareSocialCommonObjects, socialCommonFingerprint } from './search-replay-social-common';
import type { SocialProjection } from './search-replay-social.types';
import { messagingCommonFingerprint, prepareMessagingCommonObjects } from './search-replay-chat-common';
import { prepareOriginalObservationSuccessors, prepareRecordedActions } from './search-replay-actions';
import { prepareRecordedFunctions, type CapturedFunctionTarget } from './search-replay-functions';
import { artifactDigest, ReplayArtifacts } from './search-replay-artifacts';
import { assembleOriginalReplay } from './search-replay-original';

type JsonObject = Record<string, unknown>;
type Digest = { sha256: string; byteLength: number };
export type CommonFixtureContext = {
  inputRef: ArtifactRef; samples: JsonObject[]; authorId: string; conversationId: string;
  load: (ref: ArtifactRef) => Promise<JsonObject>;
  digest: (text: string) => Promise<Digest>;
  sameRef: (value: unknown, ref: ArtifactRef) => boolean;
};
const approved = new WeakMap<PrototypeSearchReplay, {
  scope: string; rows: Map<string, string>; objects: Map<string, string>;
  actions: Map<string, CapturedActionInterval>; actionFingerprint: string;
  observationSuccessors: Map<string, string>;
  originalTrajectory: boolean;
}>();
const refKey = (ref: ArtifactRef) => JSON.stringify([
  ref.workspaceId, ref.gateId, ref.runId, ref.path, ref.sha256, ref.mediaType,
]);
const rowKey = (frame: string, row: string) => JSON.stringify([frame, row]);
const object = (value: unknown, detail: string): JsonObject => {
  ensure(value && typeof value === 'object' && !Array.isArray(value), 'INVALID_COMMON_FIXTURE', detail);
  return value as JsonObject;
};
const array = (value: unknown, detail: string): unknown[] => {
  ensure(Array.isArray(value), 'INVALID_COMMON_FIXTURE', detail);
  return value;
};
const sameRef = (value: unknown, ref: ArtifactRef) => {
  artifactRefSchema(value, 'common reference');
  return refKey(value as ArtifactRef) === refKey(ref);
};
async function digest(text: string): Promise<Digest> {
  const bytes = new TextEncoder().encode(text);
  ensure(new TextDecoder('utf-8', { fatal: true }).decode(bytes) === text,
    'INVALID_COMMON_TEXT', 'Unicode scalar input');
  return { sha256: await artifactDigest(bytes), byteLength: bytes.byteLength };
}
function matchesDigest(value: unknown, expected: Digest) {
  const actual = object(value, 'text digest');
  return actual.sha256 === expected.sha256 && actual.byteLength === expected.byteLength;
}
/** Rust str::lines().next().chars().take(80), then snippet .chars().take(240).
 * Private comment titles come from the verified parent post at read_document.
 * The original Desktop body-row adapter displays snippet and omits its subtitle.
 */
export function commonSocialText(text: string, titleText = text) {
  const end = titleText.indexOf('\n');
  let first = end < 0 ? titleText : titleText.slice(0, end);
  if (end >= 0 && first.endsWith('\r')) first = first.slice(0, -1);
  const title = Array.from(first).slice(0, 80).join('');
  const snippet = Array.from(text).slice(0, 240).join('');
  return { title, snippet, copyText: [title, snippet].filter(Boolean).join('\n') };
}
function fingerprint(frame: CapturedFrame, key: string) {
  return JSON.stringify([capturedRows(frame).find(row => row.rowKey === key),
    frame.readObservation, capturedRowRead(frame, key)]);
}
const scopeFingerprint = (replay: PrototypeSearchReplay) => JSON.stringify([
  replay.identity, replay.commonFixture, replay.integrity,
]);
/** Only the async, byte-verified mapper may qualify a private row for admission. */
export function approvedCommonRows(replay: PrototypeSearchReplay, frame: CapturedFrame) {
  const result = new Set<string>();
  const prepared = approved.get(replay);
  for (const binding of replay.commonFixture?.rows ?? []) if (binding.frameId === frame.id) {
    ensure(prepared?.scope === scopeFingerprint(replay)
      && prepared.rows.get(rowKey(frame.id, binding.rowKey)) === fingerprint(frame, binding.rowKey),
      'COMMON_FIXTURE_REQUIRED', binding.rowKey);
    result.add(binding.rowKey);
  }
  return result;
}
export function admitPreparedSocialObject(replay: PrototypeSearchReplay, projection: SocialProjection) {
  const prepared = approved.get(replay);
  ensure(prepared?.scope === scopeFingerprint(replay)
    && prepared.objects.get(projection.objectKey) === socialCommonFingerprint(replay, projection),
  'COMMON_SOCIAL_FIXTURE_REQUIRED', projection.objectKey);
}
export function admitPreparedMessagingObject(replay: PrototypeSearchReplay, projection: MessagingProjection) {
  const prepared = approved.get(replay);
  ensure(prepared?.scope === scopeFingerprint(replay)
    && prepared.objects.get(projection.objectKey) === messagingCommonFingerprint(replay, projection),
  'COMMON_MESSAGING_FIXTURE_REQUIRED', projection.objectKey);
}
export function approvedRecordedActions(replay: PrototypeSearchReplay) {
  if (!replay.transitions.length) return new Map<string, CapturedActionInterval>();
  const result = approved.get(replay);
  ensure(result?.actionFingerprint === JSON.stringify(replay),
    'ORIGINAL_ACTION_REQUIRED', 'unprepared or changed replay');
  return result.actions;
}
/** Keep the original IDs; advance only over byte-verified unchanged observations. */
export function approvedObservationFrame(replay: PrototypeSearchReplay, frame: CapturedFrame) {
  if (!replay.originalTrajectory) return frame;
  const prepared = approved.get(replay);
  ensure(prepared?.actionFingerprint === JSON.stringify(replay),
    'ORIGINAL_OBSERVATION_REQUIRED', 'unprepared or changed replay');
  let current = frame;
  while (prepared.observationSuccessors.has(current.id)) {
    const nextId = prepared.observationSuccessors.get(current.id)!;
    const next = replay.frames.find(item => item.id === nextId);
    ensure(next && next.revision > current.revision, 'WRONG_ORIGINAL_FRAME', nextId);
    current = next;
  }
  return current;
}
export function admitPreparedFunctionTarget(replay: PrototypeSearchReplay, target: CapturedFunctionTarget) {
  ensure(approved.get(replay)?.actionFingerprint === JSON.stringify(replay),
    'ORIGINAL_FUNCTION_REQUIRED', target.rowKey);
}
export function admitPreparedOriginalTrajectory(replay: PrototypeSearchReplay) {
  const prepared = approved.get(replay);
  if (!replay.originalTrajectory && !prepared?.originalTrajectory) return;
  ensure(replay.originalTrajectory && prepared?.originalTrajectory
    && prepared.actionFingerprint === JSON.stringify(replay),
  'ORIGINAL_REQUIRED_TRACE', 'unprepared or changed original trajectory');
}

/** The caller resolves original ArtifactRefs to bytes; this boundary verifies
 * their actual SHA-256, scope and relationships before installing any text.
 */
export async function prepareCommonFixture(
  value: unknown, readArtifact: (ref: ArtifactRef) => Promise<Uint8Array<ArrayBuffer>>,
): Promise<PrototypeSearchReplay> {
  checkInputBudget(value);
  nativeEnvelopeSchema(value, 'replay');
  const original = value as PrototypeSearchReplay;
  return prepareWithArtifacts(value, new ReplayArtifacts(
    original.identity.reportRef, readArtifact, original.integrity.verifiedArtifacts,
  ));
}
/** The final report supplies identity; this path never accepts caller-built PASS. */
export async function prepareOriginalReplay(
  reportRef: ArtifactRef, readArtifact: (ref: ArtifactRef) => Promise<Uint8Array<ArrayBuffer>>,
) {
  const artifacts = new ReplayArtifacts(reportRef, readArtifact);
  const replay = await assembleOriginalReplay(reportRef, artifacts);
  nativeEnvelopeSchema(replay, 'original replay');
  return prepareWithArtifacts(replay, artifacts);
}
async function prepareWithArtifacts(value: unknown, artifacts: ReplayArtifacts): Promise<PrototypeSearchReplay> {
  const replay = structuredClone(value) as PrototypeSearchReplay;
  const fixture = replay.commonFixture;
  const load = artifacts.load;
  if (!fixture) {
    const actions = await prepareRecordedActions(replay, load);
    await prepareRecordedFunctions(replay, load);
    approved.set(replay, { scope: scopeFingerprint(replay), rows: new Map(), objects: new Map(),
      actions, actionFingerprint: JSON.stringify(replay), observationSuccessors: new Map(),
      originalTrajectory: false });
    ensure(!replay.originalTrajectory, 'ORIGINAL_REQUIRED_TRACE', 'missing pre-write fixture');
    return replay;
  }
  const input = await load(fixture.inputRef);
  const scope = object(input.scope, 'pre-write scope');
  ensure(JSON.stringify(scope.replayRequirements) === JSON.stringify(replay.originalTrajectory?.requirements),
    'ORIGINAL_REQUIRED_TRACE', 'requirements differ from the original pre-write input');
  const actors = object(scope.actors, 'fixture actors');
  const viewer = object(actors.alice, 'viewer');
  const author = object(actors.bob, 'author');
  const source = object(scope.source, 'fixture source');
  ensure(input.artifactKind === 'search-common-fixture-input'
    && scope.workspaceId === fixture.inputRef.workspaceId && scope.gateId === fixture.inputRef.gateId
    && scope.runId === fixture.inputRef.runId && scope.fixtureEpoch === replay.identity.fixtureEpoch
    && source.commit === replay.identity.nativeCommit && source.workspaceDigest === replay.identity.sourceDigest
    && viewer.actorId === replay.identity.actorId && viewer.readIdentity === replay.identity.readIdentity
    && String(viewer.sessionEpoch) === replay.identity.activationId && typeof author.actorId === 'string',
  'WRONG_COMMON_FIXTURE_SCOPE', fixture.inputRef.path);
  artifactRefSchema(scope.identityRef, 'identityRef');
  const identities = await load(scope.identityRef as ArtifactRef);
  const identityActors = object(identities.actors, 'original identities');
  ensure(identities.artifactKind === 'search-common-fixture-identities'
    && ['alice', 'bob'].every(role => {
      const identity = object(identityActors[role], role);
      const actor = object(actors[role], role);
      return Object.keys(actor).length === Object.keys(identity).length
        && Object.keys(actor).every(key => actor[key] === identity[key]);
    }),
  'WRONG_COMMON_IDENTITY', fixture.inputRef.path);
  ensure([viewer, author].every(actor => Number.isSafeInteger(actor.sessionEpoch)
    && (actor.sessionEpoch as number) >= 0 && typeof actor.actorId === 'string' && !!actor.actorId)
    && viewer.readIdentity === JSON.stringify([viewer.sessionEpoch, viewer.actorId])
    && author.readIdentity === JSON.stringify([author.sessionEpoch, author.actorId]),
  'WRONG_COMMON_IDENTITY', fixture.inputRef.path);
  const samples = array(input.samples, 'samples').map(sample => object(sample, 'sample'));
  ensure(new Set(samples.map(sample => sample.sampleKey)).size === samples.length,
    'DUPLICATE_COMMON_SAMPLE', fixture.inputRef.path);
  const verifiedRows = new Map<string, string>();
  for (const mapping of fixture.rows) {
    const frame = replay.frames.find(frame => frame.id === mapping.frameId);
    const row = frame && capturedRows(frame).find(row => row.rowKey === mapping.rowKey);
    const association = frame && capturedRowRead(frame, mapping.rowKey);
    const read = frame?.readObservation?.reads.find(read => read.requestId === association?.requestId);
    const sample = samples.find(sample => sample.sampleKey === mapping.sampleKey);
    ensure(frame && row && association && read && sample
      && !verifiedRows.has(rowKey(frame.id, row.rowKey))
      && read.identity === replay.identity.readIdentity
      && read.sources.find(source => source.sourceId === association.sourceId)?.noStore === true
      && association.resource.kind === sample.kind && association.resource.authorityNamespace === 'social'
      && association.resource.contentRevision && sample.authorKey === 'bob'
      && typeof sample.text === 'string' && sample.text.length > 0
      && sample.audience === 'FRIENDS'
      && ['social-post', 'social-comment'].includes(association.resource.kind),
    'WRONG_COMMON_ROW', mapping.rowKey);
    const text = sample.text as string;
    let titleText = text;
    const bodyDigest = await digest(text);
    const idDigest = await digest(association.resource.id);
    const receipt = await load(mapping.receiptRef);
    const readback = await load(mapping.readbackRef);
    const original = object(readback.readback, 'original readback');
    const write = object(receipt.receipt, 'original write');
    const idField = sample.kind === 'social-comment' ? 'commentIdSha256' : 'postIdSha256';
    ensure(matchesDigest(sample.textDigest, bodyDigest) && matchesDigest(receipt.textDigest, bodyDigest)
      && sameRef(receipt.inputRef, fixture.inputRef) && sameRef(readback.inputRef, fixture.inputRef)
      && receipt.sampleKey === sample.sampleKey && readback.sampleKey === sample.sampleKey
      && receipt.resourceIdSha256 === idDigest.sha256 && write[idField] === idDigest.sha256
      && (receipt.resourceId === null || receipt.resourceId === association.resource.id)
      && original[idField] === idDigest.sha256 && original.textSha256 === bodyDigest.sha256
      && original.textByteLength === bodyDigest.byteLength
      && original.authorPtidSha256 === (await digest(author.actorId as string)).sha256,
    'WRONG_COMMON_RECEIPT', mapping.rowKey);
    if (sample.kind === 'social-comment') {
      ensure(mapping.parentReceiptRef && association.resource.parent?.kind === 'social-post'
        && association.resource.anchor?.kind === 'comment'
        && association.resource.anchor.id === association.resource.id
        && write.textSha256 === bodyDigest.sha256 && write.textByteLength === bodyDigest.byteLength,
      'WRONG_COMMON_PARENT', mapping.rowKey);
      const parent = await load(mapping.parentReceiptRef);
      const parentSample = samples.find(candidate => candidate.sampleKey === sample.parentKey);
      const parentId = association.resource.parent.id;
      const parentHash = (await digest(parentId)).sha256;
      ensure(parentSample && parentSample.kind === 'social-post' && parentSample.authorKey === sample.authorKey
        && typeof parentSample.text === 'string' && parent.sampleKey === sample.parentKey
        && matchesDigest(parent.textDigest, await digest(parentSample.text))
        && object(parent.receipt, 'original parent write').postIdSha256 === parentHash
        && sameRef(parent.inputRef, fixture.inputRef)
        && parent.resourceIdSha256 === parentHash && parent.resourceId === parentId
        && receipt.parentId === parentId && write.postIdSha256 === parentHash
        && original.postIdSha256 === parentHash,
      'WRONG_COMMON_PARENT', mapping.rowKey);
      titleText = parentSample.text as string;
    } else ensure(sample.parentKey === null && receipt.parentId === null && !mapping.parentReceiptRef
      && !association.resource.parent && association.resource.anchor?.kind === 'post'
      && association.resource.anchor.id === association.resource.id,
    'WRONG_COMMON_PARENT', mapping.rowKey);
    const owner = await load(mapping.ownerObservationRef);
    const ownerReads = object(owner.readObservation, 'original read observation');
    const readProjection = {
      responseRead: ownerReads.responseRead, reads: ownerReads.reads, rows: ownerReads.rows,
    };
    readObservationSchema(readProjection, 'original read observation');
    const nativeObservation = readProjection as CapturedReadObservation;
    const nativeOperation = nativeObservation.reads.find(operation => operation.requestId === read.requestId);
    const hashes = object(owner.textDigests, 'original text observation');
    const observed = array(hashes.rows, 'original text rows').map(row => object(row, 'original text row'))
      .filter(item => object(item.rowRead, 'row read').rowKey === row.rowKey);
    ensure(nativeOperation && capturedReadKey(nativeOperation) === capturedReadKey(read)
      && array(ownerReads.missingRows, 'missing original rows').length === 0
      && hashes.accepted === true && hashes.identity === read.identity && owner.identity === read.identity
      && owner.query === read.query && owner.mode === read.mode && owner.filter === read.filter
      && observed.length === 1, 'WRONG_COMMON_READ', mapping.rowKey);
    const nativeRead = object(observed[0].rowRead, 'original row read');
    readObservationSchema({ responseRead: null, reads: [], rows: [nativeRead] }, 'original digest association');
    // The original serialized association contains the entire ResourceRef.
    ensure(nativeRead.requestId === association.requestId && nativeRead.sourceId === association.sourceId
      && nativeRead.stage === association.stage
      && capturedResourceKey(nativeRead.resource as typeof association.resource) === capturedResourceKey(association.resource)
      && nativeObservation.rows.some(item => item.rowKey === association.rowKey
        && item.requestId === association.requestId && item.sourceId === association.sourceId
        && item.stage === association.stage
        && capturedResourceKey(item.resource) === capturedResourceKey(association.resource)),
    'WRONG_COMMON_READ', mapping.rowKey);
    const formatted = commonSocialText(text, titleText);
    ensure(matchesDigest(observed[0].title, await digest(formatted.title))
      && matchesDigest(observed[0].snippet, await digest(formatted.snippet))
      && matchesDigest(observed[0].copyText, await digest(formatted.copyText)),
    'WRONG_COMMON_FORMAT', mapping.rowKey);
    row.title = formatted.snippet || formatted.title;
    delete row.snippet;
    row.copyText = formatted.copyText;
    row.copyable = !!formatted.copyText;
    verifiedRows.set(rowKey(frame.id, row.rowKey), fingerprint(frame, row.rowKey));
  }
  ensure(typeof scope.conversationId === 'string' && !!scope.conversationId,
    'WRONG_COMMON_FIXTURE_SCOPE', 'original conversation');
  const context: CommonFixtureContext = {
    inputRef: fixture.inputRef, samples, authorId: author.actorId as string,
    conversationId: scope.conversationId, load, digest, sameRef,
  };
  const verifiedObjects = await prepareSocialCommonObjects(replay, context);
  for (const [key, fingerprint] of await prepareMessagingCommonObjects(replay, context)) {
    ensure(!verifiedObjects.has(key), 'DUPLICATE_COMMON_OBJECT', key);
    verifiedObjects.set(key, fingerprint);
  }
  ensure(new Set((fixture.objects ?? []).map(mapping =>
    JSON.stringify([mapping.objectKey, mapping.originalRequestId]))).size === (fixture.objects ?? []).length
    && (fixture.objects ?? []).every(mapping => verifiedObjects.has(mapping.objectKey)),
    'UNBOUND_COMMON_OBJECT', 'original content mappings');
  const actions = await prepareRecordedActions(replay, load);
  await prepareRecordedFunctions(replay, load);
  const observationSuccessors = await prepareOriginalObservationSuccessors(replay, artifacts);
  approved.set(replay, { scope: scopeFingerprint(replay), rows: verifiedRows, objects: verifiedObjects,
    actions, actionFingerprint: JSON.stringify(replay), observationSuccessors,
    originalTrajectory: !!replay.originalTrajectory });
  return replay;
}
