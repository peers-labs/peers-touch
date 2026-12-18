/** Synthetic relationship counterexamples only; never a Native replay/demo. */
import { webcrypto } from 'node:crypto';
import { vi } from 'vitest';
import type { ArtifactRef, CapturedReadOperation, CapturedResourceRef, CommonContentObject,
  MessagingProjection, PrototypeSearchReplay, OriginalReplayRequirements } from './search-replay.types';
import { decodeSearchTransport, encodeSearchTransport } from './search-replay-transport';

export async function messagingReplayFixture(threaded = false, requirements?: OriginalReplayRequirements) {
  vi.stubGlobal('crypto', webcrypto);
  const artifacts = new Map<string, Uint8Array<ArrayBuffer>>();
  const refs: ArtifactRef[] = [];
  const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
  const hash = async (bytes: Uint8Array<ArrayBuffer>) => [...new Uint8Array(
    await crypto.subtle.digest('SHA-256', bytes),
  )].map(byte => byte.toString(16).padStart(2, '0')).join('');
  const digest = async (text: string) => {
    const bytes = new TextEncoder().encode(text);
    return { sha256: await hash(bytes), byteLength: bytes.byteLength };
  };
  const add = async (path: string, value: unknown) => {
    const bytes = encode(encodeSearchTransport(value));
    const ref: ArtifactRef = { artifactKind: 'acceptance-artifact-ref', workspaceId: 'a'.repeat(16),
      gateId: 'unit', runId: 'unit', path, sha256: await hash(bytes), mediaType: 'application/json' };
    artifacts.set(path, bytes); refs.push(ref); return ref;
  };
  const known = <T>(value: T) => ({ status: 'acquired' as const, value });
  const actor = { actorId: 'viewer', sessionEpoch: 1, readIdentity: JSON.stringify([1, 'viewer']), deviceId: 'reader' };
  const author = { actorId: 'author', sessionEpoch: 2, readIdentity: JSON.stringify([2, 'author']), deviceId: 'writer' };
  const actors = { alice: actor, bob: author };
  const reportRef = await add('report.json', {});
  const identityRef = await add('identities.json', { artifactKind: 'search-common-fixture-identities', actors });
  const ids = threaded ? ['root', 'filler-1', 'reply'] : ['root', 'filler-1'];
  const samples = await Promise.all(ids.map(async id => ({
    sampleKey: id, kind: 'message', authorKey: 'bob', parentKey: id === 'reply' ? 'root' : null,
    audience: null, text: `pre-write-${id}😀`, textDigest: await digest(`pre-write-${id}😀`),
  })));
  const inputRef = await add('input.json', { artifactKind: 'search-common-fixture-input', scope: {
    workspaceId: reportRef.workspaceId, gateId: 'unit', runId: 'unit', suiteRunId: 'suite',
    fixtureEpoch: 'suite', source: { commit: 'b'.repeat(40), workspaceDigest: `sha256:${'c'.repeat(64)}` },
    actors, identityRef, conversationId: 'conversation',
    ...(requirements ? { replayRequirements: requirements } : {}),
  }, samples });
  const resource: CapturedResourceRef = { kind: 'message', id: threaded ? 'reply' : 'root',
    conversationId: 'conversation', messageId: threaded ? 'reply' : 'root',
    authorityNamespace: 'station:station', contentRevision: 'r',
    anchor: { kind: 'message', id: threaded ? 'reply' : 'root' } };
  const read: CapturedReadOperation = { requestId: 'original-read', identity: actor.readIdentity,
    partition: 'partition', query: 'pre-write', mode: 'submit', filter: 'messages', locale: 'en',
    cursor: '', refresh: false, sources: [{ sourceId: 'device.messaging', bindingId: 'original',
      sourceRevision: 'r', readScope: 'viewer', policyRevision: 'p', noStore: false }] };
  const rowRead = { requestId: read.requestId, rowKey: 'opaque', sourceId: 'device.messaging',
    resource, stage: 'final' as const };
  const ownerObservationRef = await add('owner.json', {});
  const originalOpenRef = await add('open.json', { artifactKind: 'search-original-open',
    frameRef: ownerObservationRef, rowKey: rowRead.rowKey, observation: {
      requestId: 'original-open', generation: 7, identity: actor.readIdentity,
      phase: 'original-target', outcome: 'opened', sourceId: read.sources[0].sourceId,
      rowRead, read, resource, resolved: { resource, resolverBinding: 'messaging.device.open' },
    } });
  const messages = samples.map(sample => ({
    id: sample.sampleKey, senderPtid: author.actorId, authorId: author.actorId, from: 'peer',
    conversationId: 'conversation', type: 1, attachments: [], sentAtMs: 12, recalled: false,
    body: sample.textDigest,
    ...(sample.parentKey ? { threadRootUlid: sample.parentKey, replyToUlid: sample.parentKey } : {}),
  }));
  const destination = threaded
    ? { kind: 'thread' as const, conversationId: 'conversation', rootId: 'root', replyId: 'reply' }
    : { kind: 'conversation' as const, conversationId: 'conversation', messageId: 'root' };
  const resolvedTime = new Date(12).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const display = (id: string, surface: 'main' | 'thread' = 'main') => {
    const excluded = surface === 'main' && id === 'reply';
    const at = excluded ? { status: 'unknown' as const } : known(resolvedTime);
    return { id, at, tone: known('rgb(1, 2, 3)'), timeEvidence: {
      owner: 'desktop.chatMessageModel.formatChatMessageTime' as const,
      surface, messageId: id, senderPtid: author.actorId, sentAtMs: 12, resolved: resolvedTime,
      domState: excluded ? 'not-on-surface' as const : 'mounted' as const, domAt: at,
    } };
  };
  const observed = { accepted: true, identity: actor.readIdentity, originalRequestId: 'original-open',
    generation: 7, actorId: actor.actorId, sessionEpoch: 1, destination, sourceId: read.sources[0].sourceId,
    readRequestId: read.requestId, rowKey: rowRead.rowKey, read, requested: resource, resolved: resource,
    resolverBinding: 'messaging.device.open', retention: 'fixture-presentation-only', noStore: false,
    conversation: { conversationId: 'conversation', authorityStationPeerId: 'station', kind: 'CONVERSATION_KIND_DIRECT' },
    conversationDisplay: { id: 'conversation', kind: 'friend', title: 'Original Author', lastActivityMs: 12, muted: false },
    preview: { id: ids[1], type: 1, senderPtid: author.actorId, body: samples[1].textDigest },
    window: { loaded: true, hasMore: true, nextBeforeCursor: 'mp1.cursor-10' },
    senders: [{ id: author.actorId, name: 'Original Author', avatar: '', isSelf: false }],
    messages, ...(threaded ? { thread: { rootId: 'root', replies: [messages[2]], window: { loaded: true },
      loadedMessageIds: ['reply'], replySource: 'loaded-thread' } } : {}),
    reactions: { root: [{ actorPtid: actor.actorId, emoji: '👍' }] }, pins: {},
    presentation: { conversation: { name: known('Original Author'), lastAt: known('actual-conversation-time'),
      unread: known(3), tone: known('rgb(1, 2, 3)'), pinned: known(false) },
      messages: ids.map(id => display(id)),
      ...(threaded ? { threadRoot: display('root', 'thread'), replies: [display('reply', 'thread')] } : {}) },
  };
  const targetObservationRef = await add('target.json', observed);
  const bodies: CommonContentObject['bodies'] = [];
  for (const sample of samples) {
    const receiptRef = await add(`${sample.sampleKey}-receipt.json`, {
      inputRef, sampleKey: sample.sampleKey, resourceId: sample.sampleKey,
      resourceIdSha256: (await digest(sample.sampleKey)).sha256,
      parentId: sample.parentKey, textDigest: sample.textDigest,
      receipt: { messageId: sample.sampleKey, ...(sample.sampleKey === 'filler-1' ? {
        batchIndex: 1, batchReceipt: { conversationId: 'conversation', count: 1, messageIds: ['filler-1'] },
      } : { projection: { messageId: sample.sampleKey, conversationId: 'conversation', senderPtid: author.actorId,
        content: sample.text, threadRootMessageId: sample.parentKey ?? '', replyToMessageId: sample.parentKey ?? '' } }) },
    });
    const readbackRef = await add(`${sample.sampleKey}-readback.json`, { inputRef,
      sampleKey: sample.sampleKey, originalRequestId: 'original-open', targetObservationRef,
      readback: { messageId: sample.sampleKey, conversationId: 'conversation',
        authorPtidSha256: (await digest(author.actorId)).sha256, textSha256: sample.textDigest.sha256,
        textByteLength: sample.textDigest.byteLength, threadRootMessageId: sample.parentKey,
        replyToMessageId: sample.parentKey } });
    bodies.push({ id: sample.sampleKey, sampleKey: sample.sampleKey, receiptRef, readbackRef,
      ...(sample.parentKey ? { parentReceiptRef: bodies[0].receiptRef } : {}) });
  }
  const provenance = [originalOpenRef, targetObservationRef];
  const projection: MessagingProjection = { kind: 'messaging', objectKey: 'opened-conversation',
    actorId: actor.actorId, activationId: '1', revision: 'r', authorityNamespace: resource.authorityNamespace,
    sourceId: read.sources[0].sourceId, retention: 'fixture-presentation-only', completeness: 'opened-context-complete',
    provenance, openedBy: [{ originalRequestId: 'original-open', frameId: 'frame',
      readRequestId: read.requestId, rowKey: rowRead.rowKey, destination, resolved: resource, provenance }],
    timeEvidence: [{ originalRequestId: 'original-open',
      main: observed.presentation.messages.map(item => item.timeEvidence),
      ...(threaded ? { thread: { rootId: 'root', root: display('root', 'thread').timeEvidence,
        replies: [display('reply', 'thread').timeEvidence] } } : {}) }],
    conversation: { id: 'conversation', name: 'Original Author', last: 'Native diagnostic preview',
      lastAt: 'actual-conversation-time', lastTs: 12, unread: 3, tone: 'rgb(1, 2, 3)', kind: 'person',
      pinned: false, muted: false },
    messages: ids.map(id => ({ id, from: 'peer', senderName: 'Original Author', senderTone: 'rgb(1, 2, 3)',
      text: 'Native diagnostic body', at: resolvedTime, ts: 12, kind: 'text', recalled: false,
      ...(id === 'root' ? { reactions: { counts: { like: 1 }, viewer: ['like' as const] } } : {}),
      ...(id === 'reply' ? { replyTo: { who: 'Original Author', text: samples[0].text } } : {}) })),
    threads: threaded ? { root: [{ id: 'reply', from: 'peer', senderName: 'Original Author',
      text: 'Native diagnostic reply', at: resolvedTime }] } : {},
  };
  const replay: PrototypeSearchReplay = { version: 1, identity: {
    captureId: 'unit', nativeCommit: 'b'.repeat(40), nativeBuildDigest: 'd'.repeat(64), sourceDigest: `sha256:${'c'.repeat(64)}`,
    reportRef, reportStatus: 'FAIL', actorId: actor.actorId, activationId: '1', readIdentity: actor.readIdentity,
    fixtureEpoch: 'suite', fixtureKind: 'synthetic-acceptance', scenarioId: 'unit', scriptId: 'unit',
    generation: 1, viewport: { width: 1024, height: 800 }, locale: 'en', theme: 'light', exportPolicy: 'fixture-presentation-only',
  }, integrity: { assembledBy: 'device-search-journey', verifiedArtifacts: refs.map(ref => ({ ref, sha256: ref.sha256 })) },
    initialFrameId: 'frame', frames: [{ id: 'frame', revision: 1, mode: 'submit', filter: 'messages',
      readObservation: { responseRead: read, reads: [read], rows: [rowRead] }, nativeObservationRef: ownerObservationRef,
      targets: [{ frameId: 'frame', rowKey: rowRead.rowKey, objectKey: projection.objectKey,
        originalRequestId: 'original-open', binding: 'messaging.device.open', sourceId: read.sources[0].sourceId,
        readRequestId: read.requestId, requested: resource, resolved: resource, destination }],
      presentation: { labels: {}, theme: {}, model: { query: read.query, displayedQuery: read.query,
        status: 'ready', isProgressive: false, groups: [{ key: 'messages', labelKey: 'messages', rows: [{
          rowKey: rowRead.rowKey, kind: 'message', title: 'Original result',
          resource: { id: resource.id, kind: resource.kind, sourceId: read.sources[0].sourceId },
        }] }], filters: [{ id: 'messages', labelKey: 'messages', active: true }],
        pendingSources: [], coverage: [], hasMore: false, opening: false, showEmpty: false, groupTitleKey: 'results' } },
    }], objects: [projection], transitions: [], opens: [{ captureId: 'unit', generation: 1,
      actorId: actor.actorId, activationId: '1', frameId: 'frame', rowKey: rowRead.rowKey,
      originalRequestId: 'original-open', readRequestId: read.requestId, outcome: 'accepted',
      originalResolveRef: originalOpenRef, originalOpenRef, destinationRefs: [targetObservationRef] }],
    commonFixture: { inputRef, rows: [], objects: [{ objectKey: projection.objectKey,
      originalRequestId: 'original-open', targetObservationRef, bodies }] },
  };
  return { replay, projection, observed, targetObservationRef, originalOpenRef, addArtifact: add,
    readArtifact: async (ref: ArtifactRef) => artifacts.get(ref.path)!,
    rewrite: async (ref: ArtifactRef, mutate: (value: Record<string, any>) => void) => {
      const value = decodeSearchTransport(JSON.parse(new TextDecoder().decode(artifacts.get(ref.path)!))) as Record<string, any>;
      mutate(value); const bytes = encode(encodeSearchTransport(value)); artifacts.set(ref.path, bytes); ref.sha256 = await hash(bytes);
      replay.integrity.verifiedArtifacts.find(item => item.ref === ref)!.sha256 = ref.sha256;
      // Counterexamples about loaded fields retain a current reference chain;
      // otherwise the earlier stale-target-reference fence catches them first.
      if (ref.path === targetObservationRef.path) for (const body of bodies) {
        const original = decodeSearchTransport(JSON.parse(new TextDecoder().decode(artifacts.get(body.readbackRef.path)!)));
        original.targetObservationRef = ref;
        const updated = encode(encodeSearchTransport(original));
        artifacts.set(body.readbackRef.path, updated);
        body.readbackRef.sha256 = await hash(updated);
        replay.integrity.verifiedArtifacts.find(item => item.ref === body.readbackRef)!.sha256 = body.readbackRef.sha256;
      }
    } };
}
