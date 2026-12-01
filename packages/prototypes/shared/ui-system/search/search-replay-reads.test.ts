import { describe, expect, it } from 'vitest';
import { admitReplay } from './search-replay';
import { prepareCommonFixture } from './search-replay-common';
import { messagingReplayFixture } from './search-replay-chat.fixture';
import { encodeSearchTransport } from './search-replay-transport';
import { admitFrameReads } from './search-replay-reads';
import type {
  ArtifactRef, CapturedAction, CapturedFrame, CapturedReadOperation, CapturedResourceRef, PrototypeSearchReplay,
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
      sourceDigest: `sha256:${'e'.repeat(64)}`, reportRef: ref, reportStatus: 'FAIL', actorId: 'actor',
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
  function publicNoStoreFrame(kind: 'social-post' | 'social-comment') {
    const replay = fixture(), frame = replay.frames[0];
    const sourceId = 'station.social.public', namespace = 'social:public:station.test';
    const observation = frame.readObservation!;
    for (const read of [...observation.reads, observation.responseRead!]) {
      Object.assign(read.sources[0], { sourceId, bindingId: 'social.station.public.read', noStore: true });
    }
    const association = observation.rows[0];
    association.sourceId = sourceId;
    association.resource = {
      kind, id: 'public-body', authorityNamespace: namespace, contentRevision: '1',
      ...(kind === 'social-comment'
        ? { anchor: { kind: 'comment' as const, id: 'public-body' },
          parent: { kind: 'social-post' as const, id: 'public-parent', authorityNamespace: namespace } } : {}),
    };
    const row = frame.presentation.model.groups[0].rows[0];
    row.kind = 'content';
    row.resource = { kind, id: association.resource.id, sourceId };
    return { replay, frame, association, source: observation.reads[0].sources[0] };
  }
  it.each(['social-post', 'social-comment'] as const)(
    'retains a declared public no-store %s without applying private presentation rules', kind => {
      const { replay, frame, source } = publicNoStoreFrame(kind);
      const before = JSON.stringify(frame);
      expect(() => admitFrameReads(replay, frame, new Map())).not.toThrow();
      expect(source.noStore).toBe(true);
      expect(JSON.stringify(frame)).toBe(before);
    },
  );
  it('refuses a public post reference with a foreign explicit anchor', () => {
    const { replay, frame, association } = publicNoStoreFrame('social-post');
    association.resource.anchor = { kind: 'post', id: 'foreign' };
    expect(() => admitFrameReads(replay, frame, new Map())).toThrow('COMMON_FIXTURE_REQUIRED');
  });
  it.each(['source', 'binding', 'namespace', 'empty-namespace', 'anchor', 'parent'] as const)(
    'does not exempt an unqualified no-store public row with wrong %s', field => {
      const { replay, frame, association, source } = publicNoStoreFrame('social-comment');
      if (field === 'source') {
        source.sourceId = association.sourceId = 'foreign';
        frame.presentation.model.groups[0].rows[0].resource!.sourceId = 'foreign';
      }
      if (field === 'binding') source.bindingId = 'social.device.read';
      if (field === 'namespace') association.resource.authorityNamespace = 'social';
      if (field === 'empty-namespace') association.resource.authorityNamespace = 'social:public:';
      if (field === 'anchor') association.resource.anchor!.id = 'foreign';
      if (field === 'parent') association.resource.parent!.authorityNamespace = 'social';
      frame.readObservation!.responseRead = structuredClone(frame.readObservation!.reads[0]);
      expect(() => admitFrameReads(replay, frame, new Map())).toThrow('COMMON_FIXTURE_REQUIRED');
    },
  );
  it('keeps two original calls in a merged page rather than relabelling old rows', async () => {
    const replay = admitReplay(await prepareFixture(fixture())) as PrototypeSearchReplay;
    expect(replay.frames[1].readObservation?.rows.map(row => row.requestId)).toEqual(['read-page-1', 'read-page-2']);
    expect(replay.identity.reportStatus).toBe('FAIL');
  });
  it('accepts a cached frame without inventing a new original call', async () => {
    const input = fixture();
    input.frames[1] = { ...structuredClone(input.frames[0]), id: 'second' };
    input.transitions[0].requestIds = [];
    const prepared = await prepareFixture(input);
    expect(() => admitReplay(prepared)).not.toThrow();
  });
  it('keeps an actual completed empty response with no row association', async () => {
    const input = fixture();
    const observation = input.frames[1].readObservation!;
    observation.reads = [observation.responseRead!]; observation.rows = [];
    input.frames[1].presentation.model.groups = []; input.frames[1].refusals = [];
    const prepared = await prepareFixture(input);
    expect(() => admitReplay(prepared)).not.toThrow();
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
  it.each(cases)('rejects %s', async (_, mutate, code) => {
    const input = fixture(); mutate(input);
    const prepared = await prepareFixture(input);
    expect(() => admitReplay(prepared)).toThrow(code);
  });
  it.each(['contentRevision', 'anchor', 'parent', 'readRequestId', 'open'])(
    'does not bind a target to a different %s', async field => {
      const input = openedFixture();
      const target = input.frames[0].targets[0];
      if (target.binding !== 'messaging.device.open') throw new Error('unit setup');
      if (field === 'contentRevision') target.requested.contentRevision = '2';
      if (field === 'anchor') target.requested.anchor!.id = 'other';
      if (field === 'parent') target.requested.parent = { ...target.requested, id: 'parent' };
      if (field === 'readRequestId') target.readRequestId = 'read-page-2';
      if (field === 'open') input.opens[0].originalRequestId = 'other';
      const prepared = await prepareFixture(input);
      expect(() => admitReplay(prepared)).toThrow(field === 'open' ? 'MISSING_OPEN_RECEIPT' : 'WRONG_TARGET_READ');
    });
  it('binds the successful original Open and loaded context to the same read', async () => {
    const fixture = await messagingReplayFixture();
    const awaited = await prepareCommonFixture(fixture.replay, fixture.readArtifact);
    expect(() => admitReplay(awaited)).not.toThrow();
    const input = openedFixture(); input.opens[0].readRequestId = 'read-page-2';
    const prepared = await prepareFixture(input);
    expect(() => admitReplay(prepared)).toThrow('STALE_OPEN_RECEIPT');
  });
  it('requires actual action bytes and rejects a changed prepared replay', async () => {
    expect(() => admitReplay(fixture())).toThrow('ORIGINAL_ACTION_REQUIRED');
    const prepared = await prepareFixture(fixture());
    prepared.transitions[0].nativeActionRef.sha256 = '0'.repeat(64);
    expect(() => admitReplay(prepared)).toThrow('ORIGINAL_ACTION_REQUIRED');
  });
  it('accepts an undisplayed completed intermediate page and cancelled input prelude', async () => {
    const input = fixture();
    input.transitions[0].requestIds.unshift('cancelled-input', 'intermediate');
    const prepared = await prepareFixture(input, action => {
      const final = (action.actions as CapturedAction[])[0];
      const intermediate = structuredClone(final.calls.at(-1)!);
      intermediate.requestId = 'intermediate';
      intermediate.responseRead!.requestId = 'intermediate';
      intermediate.responseRead!.cursor = '';
      intermediate.cursor = '';
      const cancelled = { ...structuredClone(intermediate), requestId: 'cancelled-input',
        outcome: 'pending' as const, responseRead: null };
      final.calls = [intermediate, final.calls.at(-1)!];
      final.sequence = 3;
      action.toSequence = 3;
      action.actions = [{ ...structuredClone(final), sequence: 2, outcome: 'cancelled', calls: [cancelled] }, final];
    });
    expect(() => admitReplay(prepared)).not.toThrow();
  });
  it.each(['pending', 'response', 'sources', 'scope', 'dropped_call', 'truncated'])(
    'rejects an original action with %s evidence', async defect => {
      const prepared = await prepareFixture(fixture(), action => {
        const last = (action.actions as CapturedAction[]).at(-1)!;
        if (defect === 'pending') last.calls[0].outcome = 'pending';
        if (defect === 'response') last.calls[0].responseRead = null;
        if (defect === 'sources') last.calls[0].responseRead!.sources.push(
          structuredClone(last.calls[0].responseRead!.sources[0]));
        if (defect === 'scope') last.calls[0].identity = 'another';
        if (defect === 'dropped_call') last.calls = [];
        if (defect === 'truncated') last.truncated = true;
      });
      expect(() => admitReplay(prepared)).toThrow(/WRONG_ORIGINAL|MISSING_OPERATION/);
    });
});

/** Real SHA-256 relationships over synthetic unit bytes, never Native proof. */
async function prepareFixture(input: PrototypeSearchReplay, mutate?: (action: Record<string, unknown>) => void) {
  const artifacts = new Map<string, Uint8Array<ArrayBuffer>>();
  const refs = input.integrity.verifiedArtifacts;
  const put = async (path: string, data: unknown) => {
    const bytes = new TextEncoder().encode(JSON.stringify(encodeSearchTransport(data)));
    const sha256 = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
      .map(value => value.toString(16).padStart(2, '0')).join('');
    const ref = { ...input.identity.reportRef, path, sha256 };
    artifacts.set(path, bytes); refs.push({ ref, sha256 }); return ref;
  };
  const transition = input.transitions[0];
  const before = input.frames[0], after = input.frames[1];
  const action: Record<string, unknown> = {
    artifactKind: 'search-original-action', inputRef: input.identity.reportRef,
    fromSequence: 1, toSequence: 2, intent: transition.intent,
    outcome: transition.outcome, requestIds: transition.requestIds,
    actions: [{
      sequence: 2, identity: input.identity.readIdentity, intent: transition.intent,
      query: after.presentation.model.query, mode: after.mode, filter: after.filter,
      outcome: transition.outcome, errorKey: null, truncated: false,
      calls: transition.requestIds.map(requestId => {
        const read = after.readObservation?.reads.find(item => item.requestId === requestId);
        return { requestId, identity: input.identity.readIdentity, query: after.presentation.model.query,
          mode: after.mode, filter: after.filter, locale: input.identity.locale,
          cursor: read?.cursor ?? '', refresh: read?.refresh ?? false,
          outcome: read ? 'succeeded' : 'failed', responseRead: read ? structuredClone(read) : null };
      }),
    }],
  };
  mutate?.(action);
  const beforeOwner = await put('before-owner.json', {
    identity: input.identity.readIdentity, actionObservation: { sequence: 1 }, readObservation: before.readObservation,
  });
  const originals = action.actions as CapturedAction[];
  const afterOwner = await put('after-owner.json', {
    identity: input.identity.readIdentity, actionHistoryFloor: 0,
    actionHistory: originals.slice(0, -1), actionObservation: originals.at(-1),
    readObservation: after.readObservation,
  });
  before.nativeObservationRef = await put('before-frame.json', {
    artifactKind: 'search-original-frame', inputRef: action.inputRef, ownerObservationRef: beforeOwner,
  });
  after.nativeObservationRef = await put('after-frame.json', {
    artifactKind: 'search-original-frame', inputRef: action.inputRef, ownerObservationRef: afterOwner,
  });
  Object.assign(action, { beforeOwnerRef: beforeOwner, afterOwnerRef: afterOwner,
    beforeFrameRef: before.nativeObservationRef, afterFrameRef: after.nativeObservationRef });
  transition.nativeActionRef = await put('action.json', action);
  transition.nativeObservationRefs = [after.nativeObservationRef];
  return prepareCommonFixture(input, async ref => {
    const bytes = artifacts.get(ref.path);
    if (!bytes) throw new Error('missing unit bytes');
    return bytes;
  });
}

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
    kind: 'messaging', objectKey: 'context', actorId: 'actor', activationId: 'activation', revision: '1',
    sourceId: 'device', authorityNamespace: 'device', retention: 'fixture-presentation-only',
    completeness: 'opened-context-complete', provenance: [ref],
    conversation: { id: 'conversation', name: 'unit', last: 'unit m1', lastAt: '12:00',
      unread: 0, tone: '#000', kind: 'person' },
    messages: [{ id: 'm1', from: 'peer', text: 'unit m1', at: '12:00' }], threads: {},
    timeEvidence: [{ originalRequestId: 'original-open', main: [{
      owner: 'desktop.chatMessageModel.formatChatMessageTime', surface: 'main',
      messageId: 'm1', senderPtid: 'unit-sender', sentAtMs: 12, resolved: '12:00',
      domState: 'mounted', domAt: { status: 'acquired', value: '12:00' },
    }] }],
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
