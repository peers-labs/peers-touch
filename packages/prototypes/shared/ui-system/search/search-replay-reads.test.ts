import { describe, expect, it } from 'vitest';
import { admitReplay } from './search-replay';
import { prepareCommonFixture } from './search-replay-common';
import { messagingReplayFixture } from './search-replay-chat.fixture';
import type {
  ArtifactRef, CapturedFrame, CapturedReadOperation, CapturedResourceRef, PrototypeSearchReplay,
} from './search-replay.types';

// Closed-shape unit inputs, never Native runtime evidence.
function fixture(): PrototypeSearchReplay {
  const ref: ArtifactRef = { artifactKind: 'acceptance-artifact-ref', workspaceId: 'a'.repeat(16),
    gateId: 'unit', runId: 'unit', path: 'unit.json', sha256: 'b'.repeat(64), mediaType: 'application/json' };
  const resource = (id: string): CapturedResourceRef => ({
    kind: 'message', id, conversationId: 'conversation', messageId: id,
    authorityNamespace: 'device', contentRevision: '1', anchor: { kind: 'message', id },
  });
  const read = (requestId: string, cursor = ''): CapturedReadOperation => ({
    requestId, identity: 'actor:activation', partition: 'partition', query: 'sample',
    mode: 'submit', filter: 'all', locale: 'en', cursor, refresh: false,
    sources: [{ sourceId: 'device', bindingId: 'mounted-device', sourceRevision: '1',
      readScope: 'active', policyRevision: '1', noStore: false }],
  });
  const first = read('read-page-1');
  const second = read('read-page-2', 'cursor-2');
  const frame = (id: string, ids: string[], reads: CapturedReadOperation[]): CapturedFrame => ({
    id, revision: 1, mode: 'submit', filter: 'all',
    readObservation: { responseRead: reads.at(-1)!, reads,
      rows: ids.map((id, index) => ({
        requestId: index === 0 ? first.requestId : second.requestId,
        rowKey: `row-${id}`, sourceId: 'device', resource: resource(id), stage: 'final',
      })) },
    presentation: { labels: {}, theme: {}, model: {
      query: 'sample', displayedQuery: 'sample', status: 'ready', isProgressive: false,
      groups: [{ key: 'messages', labelKey: 'messages', rows: ids.map(id => ({
        rowKey: `row-${id}`, kind: 'message', title: `unit ${id}`,
        resource: { id, kind: 'message', sourceId: 'device' },
      })) }], showEmpty: false, filters: [{ id: 'all', labelKey: 'all', active: true }],
      pendingSources: [], coverage: [], hasMore: id === 'first', opening: false, groupTitleKey: 'results',
    } },
    nativeObservationRef: ref, targets: [],
    refusals: ids.map((id, index) => ({
      rowKey: `row-${id}`, readRequestId: index === 0 ? first.requestId : second.requestId,
      outcome: 'unavailable',
    })), ...(id === 'first' ? { continuation: 'cursor-2' } : {}),
  });
  const input: PrototypeSearchReplay = {
    version: 1, identity: {
      captureId: 'unit-capture', nativeCommit: 'c'.repeat(40), nativeBuildDigest: 'd'.repeat(64),
      sourceDigest: 'e'.repeat(64), reportRef: ref, reportStatus: 'FAIL', actorId: 'actor',
      activationId: 'activation', readIdentity: 'actor:activation', fixtureEpoch: 'epoch',
      fixtureKind: 'synthetic-acceptance', scenarioId: 'unit', scriptId: 'unit', generation: 1,
      viewport: { width: 1024, height: 800 }, locale: 'en', theme: 'light',
      exportPolicy: 'fixture-presentation-only',
    },
    integrity: { assembledBy: 'device-search-journey', verifiedArtifacts: [{ ref, sha256: ref.sha256 }] },
    initialFrameId: 'first',
    frames: [frame('first', ['m1'], [first]), frame('second', ['m1', 'm2'], [first, second])],
    objects: [], opens: [],
    transitions: [{
      id: 'more', generation: 1, fromFrameId: 'first', fromFrameRevision: 1,
      requestIds: [second.requestId], intent: { kind: 'more', continuation: 'cursor-2' },
      frameIds: ['second'], outcome: 'settled', nativeActionRef: ref, nativeObservationRefs: [ref],
    }],
  };
  // The loader parses JSON: each frame has independent serialized read values.
  return JSON.parse(JSON.stringify(input));
}
describe('original read relationships at Portal admission (unit counterexamples)', () => {
  it('keeps two original calls in a merged page rather than relabelling old rows', () => {
    const replay = admitReplay(fixture()) as PrototypeSearchReplay;
    expect(replay.frames[1].readObservation?.rows.map(row => row.requestId)).toEqual(['read-page-1', 'read-page-2']);
    expect(replay.identity.reportStatus).toBe('FAIL');
  });
  it('accepts a cached frame without inventing a new original call', () => {
    const input = fixture();
    input.frames[1] = { ...structuredClone(input.frames[0]), id: 'second' };
    input.transitions[0].requestIds = [];
    expect(() => admitReplay(input)).not.toThrow();
  });
  it('keeps an actual completed empty response with no row association', () => {
    const input = fixture();
    const observation = input.frames[1].readObservation!;
    observation.reads = [observation.responseRead!]; observation.rows = [];
    input.frames[1].presentation.model.groups = []; input.frames[1].refusals = [];
    expect(() => admitReplay(input)).not.toThrow();
  });
  const cases: [string, (input: PrototypeSearchReplay) => void, string][] = [
    ['invented action request', input => { input.transitions[0].requestIds = ['invented']; }, 'WRONG_RESPONSE_READ'],
    ['cache relabelled as new call', input => { input.transitions[0].requestIds.push('read-page-1'); }, 'DUPLICATE_READ_CALL'],
    ['wrong row call', input => { input.frames[1].readObservation!.rows[0].requestId = 'invented'; }, 'WRONG_ROW_READ'],
    ['wrong actor scope', input => { input.identity.readIdentity = 'other'; }, 'WRONG_READ_SCOPE'],
    ['wrong read query', input => { input.frames[1].readObservation!.reads[0].query = 'other'; }, 'WRONG_READ_SCOPE'],
    ['wrong read filter', input => { input.frames[1].readObservation!.reads[0].filter = 'social'; }, 'WRONG_READ_SCOPE'],
    ['wrong read locale', input => { input.frames[1].readObservation!.reads[0].locale = 'zh-CN'; }, 'WRONG_READ_SCOPE'],
    ['reissued call with new partition', input => { input.frames[1].readObservation!.reads[0].partition = 'other'; }, 'REISSUED_READ_ID'],
    ['reissued call with new revision', input => { input.frames[1].readObservation!.reads[0].sources[0].sourceRevision = '2'; }, 'REISSUED_READ_ID'],
    ['wrong source', input => { input.frames[1].readObservation!.rows[0].sourceId = 'other'; }, 'WRONG_ROW_READ'],
    ['wrong resource', input => { input.frames[1].readObservation!.rows[0].resource.id = 'other'; }, 'WRONG_ROW_RESOURCE'],
    ['missing association', input => { input.frames[1].readObservation!.rows.pop(); }, 'MISSING_ROW_READ'],
    ['duplicate association', input => { input.frames[1].readObservation!.rows.push(input.frames[1].readObservation!.rows[0]); }, 'WRONG_ROW_READ'],
    ['missing response read', input => { input.frames[1].readObservation!.reads.pop(); }, 'MISSING_RESPONSE_READ'],
    ['wrong refusal call', input => { input.frames[1].refusals![0].readRequestId = 'read-page-2'; }, 'WRONG_REFUSAL_READ'],
    ['direct no-store presentation', input => {
      const observation = input.frames[0].readObservation!;
      observation.reads[0].sources[0].noStore = true; observation.responseRead!.sources[0].noStore = true;
    }, 'COMMON_FIXTURE_REQUIRED'],
  ];
  it.each(cases)('rejects %s', (_, mutate, code) => {
    const input = fixture(); mutate(input);
    expect(() => admitReplay(input)).toThrow(code);
  });
  it.each(['contentRevision', 'anchor', 'parent', 'readRequestId', 'open'])(
    'does not bind a target to a different %s', field => {
      const input = openedFixture();
      const target = input.frames[0].targets[0];
      if (target.binding !== 'messaging.device.open') throw new Error('unit setup');
      if (field === 'contentRevision') target.requested.contentRevision = '2';
      if (field === 'anchor') target.requested.anchor!.id = 'other';
      if (field === 'parent') target.requested.parent = { ...target.requested, id: 'parent' };
      if (field === 'readRequestId') target.readRequestId = 'read-page-2';
      if (field === 'open') input.opens[0].originalRequestId = 'other';
      expect(() => admitReplay(input)).toThrow(field === 'open' ? 'MISSING_OPEN_RECEIPT' : 'WRONG_TARGET_READ');
    });
  it('binds the successful original Open and loaded context to the same read', async () => {
    const fixture = await messagingReplayFixture();
    const awaited = await prepareCommonFixture(fixture.replay, fixture.readArtifact);
    expect(() => admitReplay(awaited)).not.toThrow();
    const input = openedFixture(); input.opens[0].readRequestId = 'read-page-2';
    expect(() => admitReplay(input)).toThrow('STALE_OPEN_RECEIPT');
  });
});

function openedFixture() {
  const input = fixture();
  const frame = input.frames[0];
  const rowRead = frame.readObservation!.rows[0];
  const ref = frame.nativeObservationRef;
  frame.refusals = [];
  frame.targets = [{
    frameId: frame.id, rowKey: rowRead.rowKey, objectKey: 'context', originalRequestId: 'original-open',
    binding: 'messaging.device.open', sourceId: rowRead.sourceId, readRequestId: rowRead.requestId,
    requested: structuredClone(rowRead.resource), resolved: structuredClone(rowRead.resource),
    destination: { kind: 'conversation', conversationId: 'conversation', messageId: 'm1' },
  }];
  input.objects = [{
    kind: 'messaging', key: 'context', actorId: 'actor', activationId: 'activation', revision: '1',
    sourceId: 'device', authorityNamespace: 'device', retention: 'fixture-presentation-only',
    completeness: 'opened-context-complete', provenance: [ref],
    conversation: { id: 'conversation', name: 'unit', last: 'unit m1', lastAt: '12:00',
      unread: 0, tone: '#000', kind: 'person' },
    messages: [{ id: 'm1', from: 'peer', text: 'unit m1', at: '12:00' }], threads: {},
    openedBy: [{
      originalRequestId: 'original-open', frameId: frame.id, readRequestId: rowRead.requestId,
      rowKey: rowRead.rowKey, destination: frame.targets[0].destination,
      resolved: structuredClone(rowRead.resource), provenance: [ref],
    }],
  }];
  input.opens = [{
    captureId: input.identity.captureId, generation: 1, actorId: 'actor', activationId: 'activation',
    frameId: frame.id, rowKey: rowRead.rowKey, originalRequestId: 'original-open',
    readRequestId: rowRead.requestId, outcome: 'accepted', originalResolveRef: ref,
    originalOpenRef: ref, destinationRefs: [ref],
  }];
  return input;
}
