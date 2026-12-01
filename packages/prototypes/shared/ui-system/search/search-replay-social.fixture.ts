/** Synthetic unit input only; never Native evidence or a runnable demo. */
import { webcrypto } from 'node:crypto';
import { vi } from 'vitest';
import type { ArtifactRef, CapturedReadOperation, CapturedResourceRef, CommonContentObject,
  PrototypeSearchReplay, OriginalReplayRequirements } from './search-replay.types';
import type { Acquired, SocialProjection } from './search-replay-social.types';
import { commonSocialText } from './search-replay-common';
import { decodeSearchTransport, encodeSearchTransport } from './search-replay-transport';

export async function socialReplayFixture(privateOwner = true, commentTarget = true, suffix = '',
  requirements?: OriginalReplayRequirements) {
  vi.stubGlobal('crypto', webcrypto);
  const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
  const hash = async (bytes: Uint8Array<ArrayBuffer>) => [...new Uint8Array(
    await crypto.subtle.digest('SHA-256', bytes),
  )].map(value => value.toString(16).padStart(2, '0')).join('');
  const digest = async (text: string) => ({
    sha256: await hash(new TextEncoder().encode(text)), byteLength: new TextEncoder().encode(text).length,
  });
  const artifacts = new Map<string, Uint8Array<ArrayBuffer>>();
  const refs: ArtifactRef[] = [];
  const add = async (path: string, value: unknown) => {
    const bytes = encode(encodeSearchTransport(value));
    const ref: ArtifactRef = { artifactKind: 'acceptance-artifact-ref', workspaceId: 'a'.repeat(16),
      gateId: 'unit', runId: 'unit', path, sha256: await hash(bytes), mediaType: 'application/json' };
    artifacts.set(path, bytes); refs.push(ref); return ref;
  };
  const known = <T>(value: T): Acquired<T> => ({ status: 'acquired', value });
  const unknown = () => ({ status: 'unknown' } as const);
  const actor = { actorId: 'viewer', sessionEpoch: 1, readIdentity: JSON.stringify([1, 'viewer']), deviceId: 'reader' };
  const author = { actorId: 'author', sessionEpoch: 2, readIdentity: JSON.stringify([2, 'author']), deviceId: 'writer' };
  const actors = { alice: actor, bob: author };
  const reportRef = await add('report.json', {});
  const identityRef = await add('identities.json', { artifactKind: 'search-common-fixture-identities', actors });
  const audience = privateOwner ? 'FRIENDS' : 'PUBLIC';
  // Deliberately record a window whose order differs from index/time sorting.
  const samples = await Promise.all(['post', 'comment-0', 'comment-2', 'comment-1'].map(async (sampleKey, index) => ({
    sampleKey, kind: index ? 'social-comment' : 'social-post', authorKey: 'bob',
    parentKey: index ? 'post' : null, audience, text: `pre-write-${sampleKey}${suffix}`,
    textDigest: await digest(`pre-write-${sampleKey}${suffix}`),
  })));
  const inputRef = await add('input.json', { artifactKind: 'search-common-fixture-input', scope: {
    workspaceId: reportRef.workspaceId, gateId: 'unit', runId: 'unit', suiteRunId: 'suite',
    fixtureEpoch: 'suite', source: { commit: 'b'.repeat(40), workspaceDigest: `sha256:${'c'.repeat(64)}` },
    actors, identityRef, conversationId: 'unused',
    ...(requirements ? { replayRequirements: requirements } : {}),
  }, samples });
  const bodies: CommonContentObject['bodies'] = [];
  for (const sample of samples) {
    const comment = sample.kind === 'social-comment';
    const idHash = (await digest(sample.sampleKey)).sha256;
    const postHash = (await digest('post')).sha256;
    const receiptRef = await add(`${sample.sampleKey}-receipt.json`, {
      inputRef, sampleKey: sample.sampleKey, resourceId: sample.sampleKey, resourceIdSha256: idHash,
      parentId: comment ? 'post' : null, textDigest: sample.textDigest,
      receipt: privateOwner ? {
        [comment ? 'commentIdSha256' : 'postIdSha256']: idHash,
        textSha256: sample.textDigest.sha256, textByteLength: sample.textDigest.byteLength,
        ...(comment ? { postIdSha256: postHash } : {}),
      } : { [comment ? 'commentId' : 'transientPostId']: sample.sampleKey },
    });
    const readbackRef = await add(`${sample.sampleKey}-readback.json`, { inputRef,
      sampleKey: sample.sampleKey, readback: {
        [comment ? 'commentIdSha256' : 'postIdSha256']: idHash,
        textSha256: sample.textDigest.sha256, textByteLength: sample.textDigest.byteLength,
        authorPtidSha256: (await digest('author')).sha256,
        ...(comment ? { postIdSha256: postHash } : {}),
      } });
    bodies.push({ id: sample.sampleKey, sampleKey: sample.sampleKey, receiptRef, readbackRef,
      ...(comment ? { parentReceiptRef: bodies[0].receiptRef } : {}) });
  }
  const resource: CapturedResourceRef = { kind: commentTarget ? 'social-comment' : 'social-post',
    id: commentTarget ? 'comment-1' : 'post', authorityNamespace: 'social', contentRevision: 'r',
    anchor: { kind: commentTarget ? 'comment' : 'post', id: commentTarget ? 'comment-1' : 'post' },
    ...(commentTarget ? { parent: { kind: 'social-post', id: 'post', authorityNamespace: 'social' } } : {}),
  };
  const read: CapturedReadOperation = { requestId: 'original-read', identity: actor.readIdentity,
    partition: 'partition', query: 'pre-write', mode: 'submit', filter: 'social', locale: 'en', cursor: '', refresh: false,
    sources: [{ sourceId: 'source', bindingId: 'binding', sourceRevision: 'r',
      readScope: 'actor', policyRevision: 'p', noStore: privateOwner }],
  };
  const rowRead = { requestId: read.requestId, rowKey: 'opaque', sourceId: 'source', resource, stage: 'final' as const };
  const observation = { responseRead: read, reads: [read], rows: [rowRead] };
  const text = samples.find(sample => sample.sampleKey === resource.id)!.text;
  const formatted = commonSocialText(text, privateOwner && commentTarget ? samples[0].text : text);
  const ownerObservationRef = await add('query-owner.json', { identity: actor.readIdentity,
    query: read.query, mode: read.mode, filter: read.filter, readObservation: { ...observation, missingRows: [] },
    textDigests: { accepted: true, identity: actor.readIdentity, rows: [{ rowRead,
      title: await digest(formatted.title), snippet: await digest(formatted.snippet), copyText: await digest(formatted.copyText),
    }] },
  });
  const originalResolveRef = await add('original-resolve.json', {});
  const originalOpenRef = await add('original-open.json', {});
  const destination = { kind: 'social' as const, postId: 'post', ...(commentTarget ? { commentId: 'comment-1' } : {}) };
  const binding = privateOwner ? 'social.device.open' as const : 'social.station.public.open' as const;
  const display = () => ({ name: unknown<string>(), tone: unknown<string>(),
    glyph: unknown<string>(), time: unknown<string>(), dateTime: unknown<string>(), timeTitle: unknown<string>() });
  const projection: SocialProjection = { kind: 'social', objectKey: 'opened-window', actorId: actor.actorId, activationId: '1',
    revision: 'r', authorityNamespace: 'social', sourceId: 'source', noStore: privateOwner,
    retention: 'fixture-presentation-only', completeness: 'opened-context-complete',
    post: { id: 'post', authorId: author.actorId, text: 'Native diagnostic body', contentKind: 'TEXT',
      state: privateOwner ? 'CONTENT_READY' : 'PUBLIC_LOADED', generation: privateOwner ? known('pg') : unknown(),
       createdAtMillis: unknown(), audienceKind: known(privateOwner ? 'FRIENDS' : 1), commentsCount: unknown(), reactions: unknown(),
       display: display(), trust: unknown() },
    comments: samples.slice(1).map(sample => ({ id: sample.sampleKey, postId: 'post', authorId: author.actorId,
      replyToCommentId: '', text: 'Native diagnostic comment', generation: privateOwner ? known('cg') : unknown(),
      createdAtMillis: known(1000), reactions: unknown(), likesCount: unknown(),
       isLiked: known(false), repliesCount: known('0'), display: display() })),
    commentTopology: known(['comment-2', 'comment-1', 'comment-0'].map(id => ({ id, depth: 0 as const }))),
    authors: [{ actorId: author.actorId, isSelf: false, profileAcquired: false,
      name: unknown(), avatar: unknown(), stationId: unknown(), stationName: unknown() }],
     viewer: { actorId: actor.actorId, isSelf: true, profileAcquired: true,
       name: known('Actual viewer'), avatar: unknown(), stationId: unknown(), stationName: unknown() },
    window: { loaded: known(true), loading: known(false), hasMore: known(true),
      nextCursor: known('original-history-cursor'), state: unknown(), errorCode: unknown() },
    provenance: [],
    openedBy: [{ originalRequestId: 'original-open', originalGeneration: 7, frameId: 'frame',
      readRequestId: read.requestId, rowKey: rowRead.rowKey, destination, resolved: resource, provenance: [] }],
  };
  const observedBody = (body: SocialProjection['post'] | SocialProjection['comments'][number]) => {
    const { text: _text, ...fields } = body;
    return { ...fields, body: samples.find(sample => sample.sampleKey === body.id)!.textDigest };
  };
  const targetObservationRef = await add('loaded-target.json', { accepted: true, identity: actor.readIdentity,
    originalRequestId: 'original-open', generation: 7, actorId: actor.actorId, sessionEpoch: 1,
    stationPeerId: 'station', destination: { postId: 'post', ...(commentTarget ? { commentId: 'comment-1' } : {}) },
    sourceId: 'source', readRequestId: read.requestId, rowKey: rowRead.rowKey,
    read, requested: resource, resolved: resource, resolverBinding: binding,
     retention: projection.retention, noStore: privateOwner, authors: projection.authors, viewer: projection.viewer,
    post: observedBody(projection.post), comments: projection.comments.map(observedBody),
    commentTopology: projection.commentTopology,
    window: { loaded: true, loading: false, hasMore: true, nextCursor: 'original-history-cursor' },
  });
  projection.provenance = [originalResolveRef, originalOpenRef, targetObservationRef];
  projection.openedBy[0].provenance = projection.provenance;
  const rowBody = bodies.find(body => body.id === resource.id)!;
  const replay: PrototypeSearchReplay = { version: 1,
    identity: { captureId: 'unit', nativeCommit: 'b'.repeat(40), nativeBuildDigest: 'd'.repeat(64),
      sourceDigest: `sha256:${'c'.repeat(64)}`, reportRef, reportStatus: 'FAIL', actorId: actor.actorId, activationId: '1',
      fixtureEpoch: 'suite', readIdentity: actor.readIdentity, fixtureKind: 'synthetic-acceptance',
      scenarioId: 'unit', scriptId: 'unit', generation: 1, viewport: { width: 1024, height: 800 },
      locale: 'en', theme: 'light', exportPolicy: 'fixture-presentation-only' },
    integrity: { assembledBy: 'device-search-journey', verifiedArtifacts: refs.map(ref => ({ ref, sha256: ref.sha256 })) },
    initialFrameId: 'frame', frames: [{ id: 'frame', revision: 1, mode: 'submit', filter: 'social',
      readObservation: observation, nativeObservationRef: ownerObservationRef, targets: [{
        frameId: 'frame', rowKey: 'opaque', objectKey: projection.objectKey, originalRequestId: 'original-open',
        binding, sourceId: 'source', readRequestId: read.requestId, requested: resource, resolved: resource, destination,
      }], presentation: { theme: {}, labels: {}, model: {
        query: read.query, displayedQuery: read.query, status: 'ready', isProgressive: false,
        groups: [{ key: 'social', labelKey: 'social', rows: [{ rowKey: 'opaque', kind: 'moment',
          title: formatted.snippet, resource: { kind: resource.kind, id: resource.id, sourceId: 'source' } }] }],
        showEmpty: false, filters: [{ id: 'social', labelKey: 'social', active: true }],
        pendingSources: [], coverage: [], hasMore: false, opening: false, groupTitleKey: 'results',
      } } }],
    objects: [projection], transitions: [], opens: [{
      captureId: 'unit', generation: 1, actorId: actor.actorId, activationId: '1',
      frameId: 'frame', rowKey: 'opaque', originalRequestId: 'original-open', readRequestId: read.requestId,
      outcome: 'accepted', originalResolveRef, originalOpenRef, destinationRefs: [targetObservationRef],
    }], commonFixture: { inputRef,
      rows: privateOwner ? [{ frameId: 'frame', rowKey: 'opaque', sampleKey: rowBody.sampleKey,
        receiptRef: rowBody.receiptRef, readbackRef: rowBody.readbackRef,
        ...(rowBody.parentReceiptRef ? { parentReceiptRef: rowBody.parentReceiptRef } : {}), ownerObservationRef }] : [],
      objects: [{ objectKey: projection.objectKey, originalRequestId: 'original-open', targetObservationRef, bodies }],
    },
  };
  return { replay, projection, targetObservationRef, addArtifact: add,
    readArtifact: async (ref: ArtifactRef) => artifacts.get(ref.path)!,
    rewrite: async (ref: ArtifactRef, mutate: (value: Record<string, any>) => void) => {
      const value = decodeSearchTransport(JSON.parse(new TextDecoder().decode(artifacts.get(ref.path)!)));
      mutate(value); const bytes = encode(encodeSearchTransport(value)); artifacts.set(ref.path, bytes); ref.sha256 = await hash(bytes);
      replay.integrity.verifiedArtifacts.find(item => item.ref === ref)!.sha256 = ref.sha256;
    } };
}
