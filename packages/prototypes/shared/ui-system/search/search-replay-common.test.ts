import { webcrypto } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { admitReplay } from './search-replay';
import { commonSocialText, prepareCommonFixture } from './search-replay-common';
import { loadNativeReplay } from './search-replay-loader';
import { decodeSearchTransport, encodeSearchTransport } from './search-replay-transport';
import type { ArtifactRef, CapturedReadOperation, CapturedResourceRef, PrototypeSearchReplay } from './search-replay.types';

// Synthetic unit counterexamples only. No data in this file is Native proof.
async function fixture(comment = false) {
  vi.stubGlobal('crypto', webcrypto);
  const encode = (data: unknown) => new TextEncoder().encode(JSON.stringify(data));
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
    refs.push(ref); artifacts.set(path, bytes); return ref;
  };
  const report = await add('report.json', {});
  const actor = { actorId: 'actor', sessionEpoch: 1, readIdentity: JSON.stringify([1, 'actor']), deviceId: 'viewer' };
  const author = { actorId: 'author', sessionEpoch: 2, readIdentity: JSON.stringify([2, 'author']), deviceId: 'writer' };
  const actors = { alice: actor, bob: author };
  const identityRef = await add('identities.json', { artifactKind: 'search-common-fixture-identities', actors });
  const text = `共同😀${'多'.repeat(90)}\r\n${'文'.repeat(170)}`;
  const bodyDigest = await digest(text);
  const parentText = '父帖子';
  const sample = { sampleKey: 'sample', kind: comment ? 'social-comment' : 'social-post', authorKey: 'bob',
    parentKey: comment ? 'parent' : null, audience: 'FRIENDS', text, textDigest: bodyDigest };
  const inputRef = await add('input.json', {
    artifactKind: 'search-common-fixture-input', scope: {
      workspaceId: report.workspaceId, gateId: 'unit', runId: 'unit', suiteRunId: 'suite',
      fixtureEpoch: 'suite', source: { commit: 'b'.repeat(40), workspaceDigest: `sha256:${'c'.repeat(64)}` },
      actors, identityRef, conversationId: 'conversation',
    },
    samples: [sample, ...(comment ? [{
      sampleKey: 'parent', kind: 'social-post', authorKey: 'bob', parentKey: null, audience: 'FRIENDS',
      text: parentText, textDigest: await digest(parentText),
    }] : [])],
  });
  const resource: CapturedResourceRef = {
    kind: sample.kind, id: 'actual-resource', authorityNamespace: 'social', contentRevision: 'revision',
    anchor: { kind: comment ? 'comment' : 'post', id: 'actual-resource' },
    ...(comment ? { parent: { kind: 'social-post', id: 'actual-parent', authorityNamespace: 'social' } } : {}),
  };
  const read: CapturedReadOperation = {
    requestId: 'original-read', identity: actor.readIdentity, partition: 'partition', query: '共同',
    mode: 'submit', filter: 'social', locale: 'en', cursor: '', refresh: false,
    sources: [{ sourceId: 'original-social', bindingId: 'private', sourceRevision: 'r',
      readScope: 'actor', policyRevision: 'p', noStore: true }],
  };
  const association = { requestId: read.requestId, rowKey: 'opaque', sourceId: 'original-social',
    resource, stage: 'final' as const };
  const observation = { responseRead: read, reads: [read], rows: [association] };
  const idField = comment ? 'commentIdSha256' : 'postIdSha256';
  const idHash = (await digest(resource.id)).sha256;
  const receiptRef = await add('receipt.json', {
    inputRef, sampleKey: 'sample', resourceId: resource.id, resourceIdSha256: idHash,
    parentId: comment ? 'actual-parent' : null, textDigest: bodyDigest,
    receipt: { [idField]: idHash, textSha256: bodyDigest.sha256, textByteLength: bodyDigest.byteLength,
      ...(comment ? { postIdSha256: (await digest('actual-parent')).sha256 } : {}) },
  });
  const readbackRef = await add('readback.json', { inputRef, sampleKey: 'sample', readback: {
    [idField]: idHash, textSha256: bodyDigest.sha256, textByteLength: bodyDigest.byteLength,
    authorPtidSha256: (await digest(author.actorId)).sha256,
    ...(comment ? { postIdSha256: (await digest('actual-parent')).sha256 } : {}),
  } });
  const parentReceiptRef = comment ? await add('parent-receipt.json', {
    inputRef, sampleKey: 'parent', resourceId: 'actual-parent', resourceIdSha256: (await digest('actual-parent')).sha256,
    textDigest: await digest(parentText), receipt: { postIdSha256: (await digest('actual-parent')).sha256 },
  }) : undefined;
  const formatted = commonSocialText(text, comment ? parentText : text);
  const ownerObservationRef = await add('owner.json', {
    identity: actor.readIdentity, query: read.query, mode: read.mode, filter: read.filter,
    readObservation: { ...observation, missingRows: [] },
    textDigests: { accepted: true, identity: actor.readIdentity, rows: [{
      rowRead: association, title: await digest(formatted.title), snippet: await digest(formatted.snippet),
      copyText: await digest(formatted.copyText),
    }] },
  });
  const replay: PrototypeSearchReplay = {
    version: 1, identity: {
      captureId: 'unit', nativeCommit: 'b'.repeat(40), nativeBuildDigest: 'd'.repeat(64),
      sourceDigest: `sha256:${'c'.repeat(64)}`, reportRef: report, reportStatus: 'FAIL', actorId: actor.actorId,
      activationId: '1', readIdentity: actor.readIdentity, fixtureEpoch: 'suite',
      fixtureKind: 'synthetic-acceptance', scenarioId: 'unit', scriptId: 'unit', generation: 1,
      viewport: { width: 1024, height: 800 }, locale: 'en', theme: 'light', exportPolicy: 'fixture-presentation-only',
    },
    integrity: { assembledBy: 'device-search-journey', verifiedArtifacts: refs.map(ref => ({ ref, sha256: ref.sha256 })) },
    initialFrameId: 'frame', frames: [{
      id: 'frame', revision: 1, mode: 'submit', filter: 'social', nativeObservationRef: ownerObservationRef,
      readObservation: observation, targets: [], refusals: [{ rowKey: 'opaque', readRequestId: read.requestId, outcome: 'unavailable' }],
      presentation: { labels: {}, theme: {}, model: {
        query: read.query, displayedQuery: read.query, status: 'ready', isProgressive: false,
        groups: [{ key: 'social', labelKey: 'social', rows: [{
          rowKey: 'opaque', kind: 'moment', title: 'untrusted Native diagnostic title',
          snippet: 'untrusted Native diagnostic snippet', copyText: 'untrusted Native diagnostic copy',
          resource: { kind: resource.kind, id: resource.id, sourceId: association.sourceId },
        }] }],
        showEmpty: false, filters: [{ id: 'social', labelKey: 'social', active: true }],
        pendingSources: [], coverage: [], hasMore: false, opening: false, groupTitleKey: 'results',
      } },
    }], objects: [], opens: [], transitions: [],
    commonFixture: { inputRef, rows: [{
      frameId: 'frame', rowKey: 'opaque', sampleKey: 'sample', receiptRef, readbackRef,
      ...(parentReceiptRef ? { parentReceiptRef } : {}), ownerObservationRef,
    }] },
  };
  return {
    replay, text, formatted,
    encode, hash, artifacts,
    readArtifact: async (ref: ArtifactRef) => artifacts.get(ref.path)!,
    rewrite: async (ref: ArtifactRef, modify: (value: any) => void) => {
      const value = decodeSearchTransport(JSON.parse(new TextDecoder().decode(artifacts.get(ref.path))));
      modify(value); const bytes = encode(encodeSearchTransport(value)); artifacts.set(ref.path, bytes);
      ref.sha256 = await hash(bytes);
      replay.integrity.verifiedArtifacts.find(item => item.ref === ref)!.sha256 = ref.sha256;
    },
  };
}
afterEach(() => vi.unstubAllGlobals());

describe('common pre-write presentation admission', () => {
  it.each([false, true])('replaces post/comment=%s diagnostic strings only after original hashes agree', async comment => {
    const input = await fixture(comment);
    expect(() => admitReplay(input.replay)).toThrow('COMMON_FIXTURE_REQUIRED');
    const prepared = await prepareCommonFixture(input.replay, input.readArtifact);
    expect(() => admitReplay(prepared)).not.toThrow();
    const row = prepared.frames[0].presentation.model.groups[0].rows[0];
    expect(row.title).toBe(input.formatted.snippet);
    expect(row.copyText).toBe(input.formatted.copyText);
    expect(row.snippet).toBeUndefined();
    expect(JSON.stringify(prepared.frames)).not.toContain('untrusted Native');
    expect(prepared.frames[0].readObservation!.reads[0].sources[0].noStore).toBe(true);
    expect(prepared.identity.reportStatus).toBe('FAIL');
  });
  it('uses Rust Unicode scalar and CRLF rules rather than UTF-16 offsets', async () => {
    const text = `${'😀'.repeat(85)}\r\n${'文'.repeat(200)}`;
    expect(Array.from(commonSocialText(text).title)).toHaveLength(80);
    expect(Array.from(commonSocialText(text).snippet)).toHaveLength(240);
    expect(commonSocialText('first\r\nsecond').title).toBe('first');
    expect(commonSocialText('first\r').title).toBe('first\r');
  });
  it('uses the parent post title and the comment snippet for private comment copy', () => {
    const formatted = commonSocialText('comment\ncontinued', 'parent\r\ncontinued');
    expect(formatted).toEqual({
      title: 'parent', snippet: 'comment\ncontinued', copyText: 'parent\ncomment\ncontinued',
    });
  });
  it('rejects a private comment formatted with its own title despite fresh artifact hashes', async () => {
    const input = await fixture(true);
    const wrong = commonSocialText(input.text);
    const titleBytes = new TextEncoder().encode(wrong.title);
    const copyBytes = new TextEncoder().encode(wrong.copyText);
    const title = { sha256: await input.hash(titleBytes), byteLength: titleBytes.byteLength };
    const copyText = { sha256: await input.hash(copyBytes), byteLength: copyBytes.byteLength };
    await input.rewrite(input.replay.commonFixture!.rows[0].ownerObservationRef, data => {
      Object.assign(data.textDigests.rows[0], { title, copyText });
    });
    await expect(prepareCommonFixture(input.replay, input.readArtifact)).rejects.toThrow('WRONG_COMMON_FORMAT');
  });
  it.each(['row', 'read', 'sample', 'identity'])('invalidates normalization after its %s changes', async field => {
    const input = await fixture();
    const prepared = await prepareCommonFixture(input.replay, input.readArtifact);
    if (field === 'row') prepared.frames[0].presentation.model.groups[0].rows[0].copyText = 'changed';
    if (field === 'read') prepared.frames[0].readObservation!.reads[0].sources[0].policyRevision = 'changed';
    if (field === 'sample') prepared.commonFixture!.rows[0].sampleKey = 'changed';
    if (field === 'identity') prepared.identity.fixtureEpoch = 'changed';
    expect(() => admitReplay(prepared)).toThrow('COMMON_FIXTURE_REQUIRED');
    expect(() => admitReplay(structuredClone(prepared))).toThrow('COMMON_FIXTURE_REQUIRED');
  });
  it.each(['identity', 'source', 'fixture', 'mapping', 'missing'])('rejects wrong %s scope', async field => {
    const input = await fixture();
    if (field === 'identity') input.replay.identity.activationId = '2';
    if (field === 'source') input.replay.identity.nativeCommit = 'e'.repeat(40);
    if (field === 'fixture') input.replay.identity.fixtureEpoch = 'other';
    if (field === 'mapping') input.replay.commonFixture!.rows[0].sampleKey = 'missing';
    if (field === 'missing') input.replay.integrity.verifiedArtifacts.pop();
    await expect(prepareCommonFixture(input.replay, input.readArtifact))
      .rejects.toThrow(field === 'mapping' ? 'WRONG_COMMON_ROW' : field === 'missing'
        ? 'WRONG_COMMON_ARTIFACT_SCOPE' : 'WRONG_COMMON_FIXTURE_SCOPE');
  });
  it.each(['read', 'revision', 'format', 'body', 'resource', 'author', 'parent'])(
    'rejects wrong original %s despite a freshly hashed artifact', async field => {
      const input = await fixture(field === 'parent');
      const mapping = input.replay.commonFixture!.rows[0];
      const ref = ['body', 'resource', 'author', 'parent'].includes(field) ? mapping.readbackRef : mapping.ownerObservationRef;
      await input.rewrite(ref, data => {
        if (field === 'read') data.textDigests.rows[0].rowRead.requestId = 'another';
        if (field === 'revision') data.readObservation.reads[0].sources[0].policyRevision = 'another';
        if (field === 'format') data.textDigests.rows[0].copyText.sha256 = '0'.repeat(64);
        if (field === 'body') data.readback.textSha256 = '0'.repeat(64);
        if (field === 'resource') data.readback.postIdSha256 = '0'.repeat(64);
        if (field === 'author') data.readback.authorPtidSha256 = '0'.repeat(64);
        if (field === 'parent') data.readback.postIdSha256 = '0'.repeat(64);
      });
      await expect(prepareCommonFixture(input.replay, input.readArtifact)).rejects.toThrow(
        ['read', 'revision'].includes(field) ? 'WRONG_COMMON_READ' : field === 'format' ? 'WRONG_COMMON_FORMAT'
          : field === 'parent' ? 'WRONG_COMMON_PARENT' : 'WRONG_COMMON_RECEIPT',
      );
    },
  );
  it('verifies actual bytes rather than the envelope hash claim', async () => {
    const input = await fixture();
    await expect(prepareCommonFixture(input.replay, async ref => ref.path === 'owner.json'
      ? new TextEncoder().encode('{}') : input.readArtifact(ref))).rejects.toThrow('COMMON_ARTIFACT_DIGEST_MISMATCH');
  });
  it('loads the common sample through the actual Portal manifest entry', async () => {
    const input = await fixture();
    const root = '/linked-worktree';
    const base = `http://localhost/@fs/${root}/.local/unit/`;
    const payload = input.encode(encodeSearchTransport(input.replay));
    const responses = new Map<string, Uint8Array<ArrayBuffer>>([
      [base + 'manifest.json', input.encode({
        fixtureKind: 'synthetic-acceptance', path: base + 'payload.json',
        sha256: await input.hash(payload), artifactRoot: base + 'original/',
      })], [base + 'payload.json', payload],
      ...[...input.artifacts].map(([path, bytes]) => [base + 'original/' + path, bytes] as const),
    ]);
    vi.stubGlobal('fetch', vi.fn(async (url: URL) => {
      const bytes = responses.get(String(url));
      return new Response(bytes ?? null, { status: bytes ? 200 : 404 });
    }));
    const replay = await loadNativeReplay(base + 'manifest.json', root, 'http://localhost', new AbortController().signal);
    expect(replay.frames[0].presentation.model.groups[0].rows[0].title).toBe(input.formatted.snippet);
    expect(() => admitReplay(replay)).not.toThrow();
  });
});
