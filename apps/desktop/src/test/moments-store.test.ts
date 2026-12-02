// Tests for the Moments store reducer paths.
//
// Why these specific shapes get tested:
//   - `loadFeed` must dedupe across pages (server can return overlap
//     when a new post lands between requests). A naive concat would
//     show duplicates in the timeline.
//   - `createPost` must place the new id at the head of the HOME
//     feed and ingest the author for cheap re-render.
//   - `deletePost` must scrub the id from EVERY feed (home, explore,
//     userFeeds, circleFeeds) — partial removal would leave a ghost
//     row that 404s on click.
//   - `loadComments` must update the per-post cursor + has_more so
//     pagination keeps working. Reactions must be replaced wholesale
//     (not merged) since the server returns the full summary list.
//   - Optimistic follow flip in `relationships` must roll back on
//     failure — otherwise the follow button stays in the wrong state
//     after a network error.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { toBinary, fromBinary, create } from '@bufbuild/protobuf';
import type { DescMessage, MessageInitShape } from '@bufbuild/protobuf';
import {
  AudienceSchema,
  Audience_Kind,
  GetTimelineResponseSchema,
  SyncMomentsProjectionResponseSchema,
  ListPostsResponseSchema,
  ReactToPostResponseSchema,
  ReactionSummarySchema,
  UpsertStationModerationPolicyResponseSchema,
  DeleteStationModerationPolicyResponseSchema,
  PostType,
  PostSchema,
  ReactionKind,
  RelationshipReason_Kind,
  type Audience,
} from '../gen/proto/domain/social/post_pb';
import {
  CommentSchema,
} from '../gen/proto/domain/social/comment_pb';
import {
  GetMomentResourceResponseSchema,
  ListMomentCommentsResponseSchema,
} from '../gen/proto/domain/social/private_content_pb';
import {
  FollowResponseSchema,
} from '../gen/proto/domain/social/relationship_pb';
import { ListMyCirclesResponseSchema } from '../gen/proto/domain/social/circle_pb';
import { selectMomentComments, useMomentsStore } from '../store/moments';
import { usePrivateMomentsStore } from '../store/privateMoments';
import { privateReactionTargetKey } from '../services/privateMomentsNative';
import {
  selectPrivateCommentDraft,
  selectPrivateCommentThread,
  usePrivateCommentsStore,
} from '../store/privateComments';
import { normalizePrivateMomentProjection } from '../services/privateMomentsNative';
import { useRelationshipsStore } from '../store/relationships';
import { useSessionStore } from '../store/session';
import { EVENT, eventBus } from '../kernel/events';
import {
  ensureMomentDetailProjection,
  isPrivateMomentPost,
  momentsRuntime,
} from '../runtimes/momentsRuntime';
import {
  socialStationModerationDelete,
  socialStationModerationUpsert,
  type MomentDraft,
} from '../services/social_api';
import {
  ResourceRefSchema, ResolvedResourceSchema, SearchReadStateSchema, SearchResponseSchema, SubmitRequestSchema, SourceState,
  SearchErrorCode,
} from '../gen/proto/domain/search/search_pb';
import { emptySearchState, useSearchStore } from '../store/search';
import { clearSearchQueries, invalidateSearchSources, reconcileSearchQuery, runSearchQuery } from '../runtimes/searchQueries';
import { searchActions } from '../runtimes/searchRuntime';
import { useMomentsNavigationStore } from '../store/momentsNavigation';
import * as socialApi from '../services/social_api';
import * as publicFeedNative from '../services/publicFeedNative';
import { QueryClient } from '@tanstack/query-core';
import { searchRowKey, searchService } from '../services/search';
import * as searchApi from '../services/search';
import * as searchOpeners from '../runtimes/searchOpeners';
import { RustCommandException } from '../services/desktop_api';

vi.mock('@tauri-apps/api/core', () => ({
  convertFileSrc: vi.fn((path: string, protocol = 'asset') => (
    `${protocol}://localhost/${encodeURIComponent(path)}`
  )),
  invoke: vi.fn(),
}));

vi.mock('../storage/desktopClientStorage', () => ({
  readDesktopPreferenceSync: vi.fn(() => undefined),
}));

const invokeMock = vi.mocked(invoke);

// Helpers — build proto-shaped fixtures and serialize them as the
// Tauri command would. The store consumes the byte array via
// `invokeRustProto`, so we mirror that wire layer faithfully.
//
// Why a command-aware mock dispatcher (vs `mockResolvedValueOnce`):
//   The store's logger calls `invoke('frontend_log', ...)` on every
//   error path. Those side-channel calls consume slots from a naive
//   `mockResolvedValueOnce` queue and shift the real social_*
//   responses, breaking the test in a way that LOOKS like a store
//   bug. Dispatching by command name keeps the queue stable and the
//   logger silent.

function bytesOk<Desc extends DescMessage>(
  schema: Desc,
  value: MessageInitShape<Desc>,
) {
  const msg = create(schema, value);
  const bytes = Array.from(toBinary(schema, msg));
  return { ok: true, data: bytes };
}

interface QueuedReply {
  match: (cmd: string, args?: unknown) => boolean;
  result: unknown;
}

let pending: QueuedReply[] = [];

function enqueue(cmd: string, result: unknown) {
  pending.push({ match: (c) => c === cmd, result });
}

function enqueueMatch(match: QueuedReply['match'], result: unknown) {
  pending.push({ match, result });
}

function statusOk(value: unknown) {
  return { ok: true, data: { status: JSON.stringify(value) } };
}

function audience(): Audience {
  return create(AudienceSchema, { kind: 1 /* PUBLIC */ }) as Audience;
}

function installEventWindowStub(): Array<() => void> {
  const target = new EventTarget();
  const intervalCallbacks: Array<() => void> = [];
  vi.stubGlobal('window', {
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    dispatchEvent: target.dispatchEvent.bind(target),
    setInterval: vi.fn((callback: () => void) => {
      intervalCallbacks.push(callback);
      return intervalCallbacks.length;
    }),
    clearInterval: vi.fn(),
  });
  return intervalCallbacks;
}

function dataOk(status: unknown) {
  return { ok: true, data: { status: JSON.stringify(status) } };
}

beforeEach(() => {
  momentsRuntime.teardown();
  clearSearchQueries();
  useSearchStore.setState(emptySearchState());
  invokeMock.mockReset();
  pending = [];
  useMomentsStore.getState().reset();
  useMomentsNavigationStore.getState().reset();
  usePrivateCommentsStore.getState().reset();
  usePrivateMomentsStore.getState().reset();
  useRelationshipsStore.getState().reset();
  useSessionStore.getState().reset();
  invokeMock.mockImplementation((cmd: string, _args?: unknown) => {
    if (cmd === 'frontend_log') return Promise.resolve(undefined);
    const idx = pending.findIndex((p) => p.match(cmd, _args));
    if (idx === -1) {
      return Promise.reject(new Error(`unexpected invoke(${cmd}) — no fixture queued`));
    }
    const [{ result }] = pending.splice(idx, 1);
    return Promise.resolve(result);
  });
});

afterEach(() => {
  momentsRuntime.teardown();
  clearSearchQueries();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Desktop Search no-store page continuity', () => {
  function searchFixture(remoteOwner = false, noStore = true) {
    useSessionStore.setState({
      authenticated: true, currentUser: { actorPtid: 'alice' } as never, sessionEpoch: 1,
    });
    useSearchStore.setState({
      open: true, query: 'history', mode: 'submit', contentFilter: 'social',
    });
    let pages = [['first'], ['later-a', 'later-b'], ['last']];
    let traversal = 0;
    let readRevision = '1';
    const continuations = new Map<string, number>();
    const sourcesView = () => {
      const source = {
        sourceId: 'social-private', bindingId: 'private', readScope: 'alice',
        sourceRevision: readRevision, policyRevision: readRevision,
        state: SourceState.READY, noStore,
      };
      const publicSource = { ...source, sourceId: 'social-public', bindingId: 'public' };
      return [source, publicSource];
    };
    const submit = vi.fn(async (input: ReturnType<typeof fromBinary<typeof SubmitRequestSchema>>) => {
      let ordinal = 0;
      if (input.cursor) {
        const next = continuations.get(input.cursor);
        if (next === undefined) throw new Error('consumed cursor');
        ordinal = next;
        continuations.delete(input.cursor);
      } else traversal++;
      const nextCursor = ordinal + 1 < pages.length ? `${traversal}:${ordinal + 1}` : '';
      if (nextCursor) continuations.set(nextCursor, ordinal + 1);
      const sources = sourcesView();
      return bytesOk(SearchResponseSchema, {
        partition: 'alice', sources,
        expiresAtUnixMs: BigInt(Date.now() + 60_000),
        coverage: sources.map(item => ({ sourceId: item.sourceId, state: SourceState.READY })),
        nextCursor, hasMore: !!nextCursor,
        items: (pages[ordinal] ?? []).map(id => ({
          sourceId: id.startsWith('public-') ? sources[1].sourceId : sources[0].sourceId, title: id,
          resource: {
            authorityNamespace: 'social-private:alice', kind: 'social-comment', id,
            contentRevision: String(traversal), anchor: { kind: 'comment', id },
          },
          readValidity: { readScope: 'alice', policyRevision: readRevision, ownerCheckRequired: remoteOwner },
        })),
      });
    });
    invokeMock.mockImplementation(async (cmd, args) => {
      if (cmd === 'frontend_log' || cmd === 'search_cancel') return undefined;
      if (cmd === 'search_read_state') {
        return bytesOk(SearchReadStateSchema, { partition: 'alice', sources: sourcesView().map(source =>
          remoteOwner ? { ...source, sourceRevision: '', policyRevision: '' } : source) });
      }
      if (cmd === 'search_submit') {
        return submit(fromBinary(SubmitRequestSchema, Uint8Array.from(
          (args as { input: { request_bytes: number[] } }).input.request_bytes,
        )));
      }
      throw new Error(`unexpected invoke(${cmd})`);
    });
    return {
      submit,
      changePages: (next: string[][]) => { pages = next; },
      // Simulate an owner revision change event: read-state and subsequent
      // FIND responses advance together, which is the new lease/revision
      // reason for reconciliation.
      changeReadRevision: () => { readRevision = String(Number(readRevision) + 1); },
    };
  }

  const resultIds = () => useSearchStore.getState().response?.items.map(item => item.resource?.id);
  function selectResult(index: number): string {
    const selectedKey = searchRowKey(useSearchStore.getState().response!.items[index].resource);
    useSearchStore.setState({ selectedKey, scrollTop: 93 });
    return selectedKey;
  }
  async function settle() {
    await vi.waitFor(() => expect(useSearchStore.getState().status).toBe('ready'));
  }

  it('associates stored pages and reconstruction with their actual request IDs', async () => {
    const { submit } = searchFixture(false, false);
    await runSearchQuery('en');
    await settle();
    const firstId = submit.mock.calls[0][0].requestId;
    await runSearchQuery('en', false, true);
    await settle();
    expect(useSearchStore.getState().readObservation?.rows.map(row => row.requestId))
      .toEqual([firstId, submit.mock.calls[1][0].requestId, submit.mock.calls[1][0].requestId]);
    await runSearchQuery('en', true);
    await settle();
    const observation = useSearchStore.getState().readObservation!;
    expect(new Set(observation.reads.map(read => read.requestId)))
      .toEqual(new Set(submit.mock.calls.slice(2).map(([request]) => request.requestId)));
    expect(observation.rows.every(row => row.stage === 'final')).toBe(true);
    expect(observation.reads.map(read => [read.query, read.mode, read.filter, read.locale, read.identity]))
      .toEqual(observation.reads.map(() => ['history', 'submit', 'social', 'en', searchApi.captureSearchIdentity()]));
  });

  it('retains the actual first issuance on a stored cache hit', async () => {
    const { submit } = searchFixture(false, false);
    await runSearchQuery('en');
    await settle();
    const observation = useSearchStore.getState().readObservation;
    await runSearchQuery('en');
    await settle();
    expect(submit).toHaveBeenCalledOnce();
    expect(useSearchStore.getState().readObservation).toEqual(observation);
  });

  it('observes only calls started by original submit, cached submit and More actions', async () => {
    const { submit } = searchFixture(false, false);
    searchActions.submit();
    await settle();
    const firstId = submit.mock.calls[0][0].requestId;
    const first = useSearchStore.getState().actionObservation!;
    expect(first).toMatchObject({
      intent: { kind: 'submit' }, outcome: 'settled', truncated: false,
      calls: [{ requestId: firstId, query: 'history', filter: 'social', outcome: 'succeeded' }],
    });
    searchActions.submit();
    await settle();
    expect(submit).toHaveBeenCalledOnce();
    const cached = useSearchStore.getState().actionObservation!;
    expect(cached.sequence).toBeGreaterThan(first.sequence);
    expect(cached).toMatchObject({ intent: { kind: 'submit' }, outcome: 'settled', calls: [] });
    expect(useSearchStore.getState().readObservation!.responseRead!.requestId).toBe(firstId);
    const cursor = useSearchStore.getState().response!.nextCursor;
    searchActions.more();
    await settle();
    expect(useSearchStore.getState().actionObservation).toMatchObject({
      intent: { kind: 'more', continuation: cursor }, outcome: 'settled',
      calls: [{ requestId: submit.mock.calls[1][0].requestId, cursor, outcome: 'succeeded' }],
    });
    expect(useSearchStore.getState().readObservation!.rows[0].requestId).toBe(firstId);
  });

  it('records every original reconstruction call, including pages absent from a no-store display', async () => {
    const { submit } = searchFixture();
    searchActions.submit();
    await settle();
    searchActions.more();
    await settle();
    searchActions.more();
    await settle();
    const start = submit.mock.calls.length;
    searchActions.submit(true);
    await settle();
    const originalIds = submit.mock.calls.slice(start).map(([call]) => call.requestId);
    expect(originalIds).toHaveLength(3);
    expect(useSearchStore.getState().actionObservation).toMatchObject({
      intent: { kind: 'refresh' }, outcome: 'settled',
    });
    expect(useSearchStore.getState().actionObservation!.calls.map(call => call.requestId)).toEqual(originalIds);
    expect(useSearchStore.getState().actionObservation!.calls.map(call => call.responseRead!.requestId)).toEqual(originalIds);
    expect(useSearchStore.getState().actionObservation!.calls.every(call =>
      call.responseRead!.sources.some(source => source.noStore))).toBe(true);
    expect(useSearchStore.getState().readObservation!.reads.map(read => read.requestId)).toEqual(originalIds.slice(-1));
  });

  it('retains the real failed call even without a completed response and distinguishes Retry', async () => {
    const { submit } = searchFixture();
    submit.mockResolvedValueOnce({ ok: false, error: {
      code: 'CONFLICT', message: 'original failure',
      details: { search_error_code: SearchErrorCode.INVALID_QUERY },
    } } as never);
    searchActions.submit();
    await vi.waitFor(() => expect(useSearchStore.getState().status).toBe('error'));
    const failed = useSearchStore.getState().actionObservation!;
    expect(failed).toMatchObject({
      outcome: 'retryable', errorKey: 'search.error.invalidQuery',
      calls: [{ requestId: submit.mock.calls[0][0].requestId, outcome: 'failed' }],
    });
    expect(useSearchStore.getState().readObservation).toBeNull();
    searchActions.submit(true);
    await settle();
    expect(useSearchStore.getState().actionObservation).toMatchObject({
      intent: { kind: 'retry' }, outcome: 'settled',
      calls: [{ requestId: submit.mock.calls[1][0].requestId, outcome: 'succeeded' }],
    });
    expect(failed.calls[0].outcome).toBe('failed');
  });

  it('observes local functions and unfinished composition without a business call', async () => {
    const { submit } = searchFixture();
    searchActions.mode('functions');
    expect(useSearchStore.getState().actionObservation).toMatchObject({
      intent: { kind: 'filter', filterId: 'functions' }, mode: 'functions', outcome: 'settled', calls: [],
    });
    searchActions.query('设置', false);
    expect(useSearchStore.getState().actionObservation).toMatchObject({
      intent: { kind: 'query', value: '设置', admitted: false }, outcome: 'settled', calls: [],
    });
    expect(submit).not.toHaveBeenCalled();
  });

  it('observes the admitted draft call and does not attribute passive reconciliation to that action', async () => {
    const { submit, changeReadRevision } = searchFixture();
    searchActions.query('history changed', false);
    expect(useSearchStore.getState().actionObservation!.calls).toEqual([]);
    searchActions.query('history changed', true);
    await settle();
    const action = useSearchStore.getState().actionObservation!;
    expect(action).toMatchObject({
      intent: { kind: 'query', value: 'history changed', admitted: true },
      outcome: 'settled', calls: [{ requestId: submit.mock.calls[0][0].requestId }],
    });
    const history = useSearchStore.getState().actionHistory;
    expect(history[history.length - 1]).toMatchObject({
      intent: { kind: 'query', value: 'history changed', admitted: false }, calls: [],
    });
    changeReadRevision();
    await reconcileSearchQuery('en');
    await settle();
    expect(submit).toHaveBeenCalledTimes(2);
    expect(useSearchStore.getState().actionObservation).toEqual(action);
    clearSearchQueries();
    expect(useSearchStore.getState().actionObservation).toBeNull();
  });

  it('fences a cancelled original call from a newer action and clears observations on scope reset', async () => {
    const { submit } = searchFixture();
    let release!: (response: Awaited<ReturnType<typeof submit>>) => void;
    const reply = await submit(create(SubmitRequestSchema, { requestId: 'fixture-only' }));
    submit.mockClear();
    submit.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    searchActions.submit();
    await vi.waitFor(() => expect(submit).toHaveBeenCalledOnce());
    const originalSequence = useSearchStore.getState().actionObservation!.sequence;
    searchActions.close();
    expect(useSearchStore.getState().actionObservation).toMatchObject({ sequence: originalSequence, outcome: 'cancelled' });
    useSearchStore.setState({ open: true });
    searchActions.filter('messages');
    await settle();
    const current = useSearchStore.getState().actionObservation!;
    release(reply);
    await Promise.resolve();
    await Promise.resolve();
    expect(current.sequence).toBeGreaterThan(originalSequence);
    expect(useSearchStore.getState().actionObservation).toEqual(current);
    expect(useSearchStore.getState().actionHistory.find(action => action.sequence === originalSequence))
      .toMatchObject({ outcome: 'cancelled', calls: [{ requestId: submit.mock.calls[0][0].requestId }] });
    useSearchStore.setState(emptySearchState());
    expect(useSearchStore.getState().actionObservation).toBeNull();
  });

  it('keeps the original merge winner when another source issues the same resource', async () => {
    const { submit } = searchFixture(false, false);
    await runSearchQuery('en');
    await settle();
    const previous = useSearchStore.getState().response!;
    const oldId = submit.mock.calls[0][0].requestId;
    const next = structuredClone(previous);
    next.hasMore = false;
    next.nextCursor = '';
    const alternate = structuredClone(previous.items[0]);
    alternate.sourceId = 'social-public';
    const fresh = structuredClone(previous.items[0]);
    fresh.resource!.id = 'new-row';
    fresh.resource!.anchor!.id = 'new-row';
    next.items = [alternate, fresh];
    submit.mockImplementationOnce(async () => bytesOk(SearchResponseSchema, next));
    await runSearchQuery('en', false, true);
    await settle();
    expect(useSearchStore.getState().readObservation!.rows.map(row => [row.resource.id, row.sourceId, row.requestId]))
      .toEqual([
        ['first', 'social-private', oldId],
        ['new-row', 'social-private', submit.mock.calls[1][0].requestId],
      ]);
  });

  it('keeps the actual completed empty read but removes it on concealment', async () => {
    const { submit, changePages } = searchFixture();
    changePages([[]]);
    await runSearchQuery('en');
    await settle();
    expect(useSearchStore.getState().readObservation).toMatchObject({
      responseRead: { requestId: submit.mock.calls[0][0].requestId }, rows: [],
    });
    invalidateSearchSources(['social-private']);
    expect(useSearchStore.getState().readObservation).toEqual({ responseRead: null, reads: [], rows: [] });
  });

  it('retains only the addressed no-store page read and prunes concealed rows', async () => {
    const { submit } = searchFixture();
    await runSearchQuery('en');
    await settle();
    await runSearchQuery('en', false, true);
    await settle();
    const observation = useSearchStore.getState().readObservation!;
    expect(observation.reads.map(read => read.requestId)).toEqual([submit.mock.calls[1][0].requestId]);
    expect(observation.rows.map(row => row.resource.id)).toEqual(['later-a', 'later-b']);
    expect(observation.reads[0].sources.every(source => source.noStore)).toBe(true);
    invalidateSearchSources(['social-private']);
    expect(useSearchStore.getState().readObservation).toEqual({ responseRead: null, reads: [], rows: [] });
    clearSearchQueries();
    expect(useSearchStore.getState()).toMatchObject({ readObservation: null, progressiveReadObservation: null });
  });

  it('installs a new read even when the complete row object is reused', async () => {
    const { submit } = searchFixture();
    const reply = await submit(create(SubmitRequestSchema, { requestId: 'fixture-only' }));
    submit.mockClear();
    submit.mockImplementation(async () => reply);
    await runSearchQuery('en');
    await settle();
    const originalRow = useSearchStore.getState().response!.items[0];
    const firstId = useSearchStore.getState().readObservation!.rows[0].requestId;
    await runSearchQuery('en', true);
    await settle();
    expect(useSearchStore.getState().response!.items[0]).toBe(originalRow);
    expect(useSearchStore.getState().readObservation!.rows[0].requestId)
      .toBe(submit.mock.calls[1][0].requestId);
    expect(useSearchStore.getState().readObservation!.rows[0].requestId).not.toBe(firstId);
  });

  it('keeps the retained source issuance but installs the replacement source read', async () => {
    const { submit, changePages } = searchFixture();
    changePages([['private-old', 'public-old']]);
    await runSearchQuery('en');
    await settle();
    const oldId = submit.mock.calls[0][0].requestId;
    changePages([['public-new']]);
    const replacement = await submit(create(SubmitRequestSchema));
    const response = fromBinary(SearchResponseSchema, Uint8Array.from(replacement.data));
    response.coverage[0].state = SourceState.PARTIAL;
    submit.mockImplementationOnce(async () => bytesOk(SearchResponseSchema, response));
    await runSearchQuery('en', true);
    await settle();
    expect(useSearchStore.getState().readObservation!.rows.map(row => [row.resource.id, row.requestId]))
      .toEqual([['private-old', oldId], ['public-new', submit.mock.calls[submit.mock.calls.length - 1][0].requestId]]);
    expect(useSearchStore.getState().readObservation!.reads).toHaveLength(2);
  });

  it.each(['opened', 'cancelled', 'native-cancelled', 'failed'] as const)(
    'observes the one original resolve and target completion (%s)', async outcome => {
      searchFixture();
      await runSearchQuery('en');
      await settle();
      const item = useSearchStore.getState().response!.items[0];
      const resolved = create(ResolvedResourceSchema, { resource: item.resource, resolverBinding: 'private' });
      const resolve = vi.spyOn(searchService, 'resolve').mockResolvedValue(resolved);
      let release!: () => void;
      const target = vi.spyOn(searchOpeners, 'openSearchResource').mockImplementation(async (_resolved, _navigation, current) => {
        expect(current()).toBe(true);
        await new Promise<void>(done => { release = done; });
        if (outcome === 'failed' || outcome === 'native-cancelled') throw new RustCommandException('search', {
          code: 'CONFLICT', message: 'original target unavailable',
          details: { search_error_code: outcome === 'native-cancelled'
            ? SearchErrorCode.CANCELLED : SearchErrorCode.RESOURCE_UNAVAILABLE },
        });
      });
      const opened = searchActions.openResult(item, {} as never);
      await vi.waitFor(() => expect(target).toHaveBeenCalledOnce());
      const pendingOpen = useSearchStore.getState().openObservation!;
      expect(pendingOpen).toMatchObject({
        phase: 'original-target', outcome: 'pending', sourceId: item.sourceId,
        rowRead: { requestId: useSearchStore.getState().readObservation!.rows[0].requestId },
        resolved,
      });
      expect(resolve).toHaveBeenCalledWith(item.resource, item.sourceId, pendingOpen.requestId);
      if (outcome === 'cancelled') searchActions.close();
      release();
      expect(await opened).toBe(outcome === 'opened');
      expect(resolve).toHaveBeenCalledOnce();
      expect(target).toHaveBeenCalledOnce();
      expect(useSearchStore.getState().openObservation).toMatchObject({
        requestId: pendingOpen.requestId, outcome: outcome === 'native-cancelled' ? 'cancelled' : outcome,
        errorCode: outcome === 'failed' ? SearchErrorCode.RESOURCE_UNAVAILABLE
          : outcome === 'native-cancelled' ? SearchErrorCode.CANCELLED : null,
      });
      if (outcome === 'opened') expect(useSearchStore.getState().readObservation).toBeNull();
    },
  );

  it('cannot republish an old Open after reset and identity replacement', async () => {
    searchFixture();
    await runSearchQuery('en');
    await settle();
    const item = useSearchStore.getState().response!.items[0];
    let release!: (value: ReturnType<typeof create<typeof ResolvedResourceSchema>>) => void;
    vi.spyOn(searchService, 'resolve').mockImplementation(() => new Promise(done => { release = done; }));
    const target = vi.spyOn(searchOpeners, 'openSearchResource').mockResolvedValue(undefined);
    const opened = searchActions.openResult(item, {} as never);
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    searchActions.close();
    useSearchStore.setState(emptySearchState());
    useSessionStore.setState({ sessionEpoch: 2 });
    release(create(ResolvedResourceSchema, { resource: item.resource }));
    expect(await opened).toBe(false);
    expect(target).not.toHaveBeenCalled();
    expect(useSearchStore.getState().openObservation).toBeNull();
  });

  it.each([true, false])('binds a progressive Open to its same-flight final read (final row present: %s)', async present => {
    const { submit } = searchFixture();
    let deliver!: Parameters<typeof searchApi.subscribeSearchFrames>[0];
    vi.spyOn(searchApi, 'subscribeSearchFrames').mockImplementation(async callback => {
      deliver = callback;
      return () => {};
    });
    const reply = await submit(create(SubmitRequestSchema));
    const response = fromBinary(SearchResponseSchema, Uint8Array.from(reply.data));
    response.items[0].resource!.parent = create(ResourceRefSchema, {
      kind: 'social-post', id: 'original-parent', contentRevision: 'parent-revision',
    });
    let release!: () => void;
    submit.mockClear();
    submit.mockImplementationOnce(async () => {
      await new Promise<void>(done => { release = done; });
      return bytesOk(SearchResponseSchema, response);
    });
    const resolve = vi.spyOn(searchService, 'resolve').mockImplementation(async resource => {
      expect(useSearchStore.getState().openObservation?.rowRead?.stage).toBe('final');
      expect(useSearchStore.getState().openObservation?.resource).toEqual(response.items[0].resource);
      return create(ResolvedResourceSchema, { resource });
    });
    vi.spyOn(searchOpeners, 'openSearchResource').mockResolvedValue(undefined);
    await runSearchQuery('en');
    await vi.waitFor(() => expect(submit).toHaveBeenCalledOnce());
    const id = submit.mock.calls[0][0].requestId;
    const progressive = structuredClone(response);
    progressive.items[0].resource!.contentRevision = 'progressive-revision';
    deliver({ requestId: id, sourceId: response.items[0].sourceId, response: progressive });
    expect(useSearchStore.getState().progressiveReadObservation?.rows[0]).toMatchObject({ requestId: id, stage: 'progressive' });
    const opened = searchActions.openResult(useSearchStore.getState().progressive!.items[0], {} as never);
    if (!present) response.items = [];
    release();
    expect(await opened).toBe(present);
    expect(submit).toHaveBeenCalledOnce();
    expect(resolve).toHaveBeenCalledTimes(present ? 1 : 0);
    if (present) {
      expect(useSearchStore.getState().openObservation?.rowRead).toMatchObject({ requestId: id, stage: 'final' });
    } else {
      expect(useSearchStore.getState().openObservation).toBeNull();
    }
  });

  it.each(['lease expiry', 'explicit refresh'] as const)(
    'retains all 55 loaded stored results through %s without publishing intermediate pages',
    async reason => {
      const { submit, changePages } = searchFixture(false, false);
      const ids = Array.from({ length: 55 }, (_, index) => `message-${index}`);
      changePages([ids.slice(0, 20), ids.slice(20, 40), ids.slice(40)]);
      await runSearchQuery('en');
      await settle();
      for (let page = 0; page < 2; page++) {
        await runSearchQuery('en', false, true);
        await settle();
      }
      const previous = useSearchStore.getState().response!;
      const selectedKey = selectResult(37);
      const complete = submit.getMockImplementation()!;
      let release!: () => void;
      submit.mockImplementationOnce(async input => {
        const reply = await complete(input);
        await new Promise<void>(resolve => { release = resolve; });
        return reply;
      });
      const publications: number[] = [];
      const remove = useSearchStore.subscribe(state => {
        if (state.response) publications.push(state.response.items.length);
      });
      vi.useFakeTimers();
      try {
        if (reason === 'lease expiry') {
          vi.setSystemTime(Date.now() + 60_001);
          await reconcileSearchQuery('en');
        } else {
          await runSearchQuery('en', true);
        }
        await vi.waitFor(() => expect(release).toBeTypeOf('function'));
        expect(useSearchStore.getState()).toMatchObject({
          status: 'loading',
          response: reason === 'lease expiry' ? null : previous,
          selectedKey, scrollTop: 93,
        });
        release();
        await settle();
        expect(resultIds()).toEqual(ids);
        expect(useSearchStore.getState()).toMatchObject({
          selectedKey, scrollTop: 93, traversal: { ordinal: 2, noStore: false },
        });
        expect(useSearchStore.getState().response!.items[37].resource!.contentRevision).toBe('2');
        expect(submit.mock.calls.slice(3).map(([input]) => [input.cursor, input.refresh]))
          .toEqual([['', true], ['2:1', false], ['2:2', false]]);
        expect(publications.every(count => count === 55)).toBe(true);
        await runSearchQuery('en');
        await settle();
        expect(resultIds()).toEqual(ids);
        expect(submit).toHaveBeenCalledTimes(6);
      } finally {
        remove();
        vi.useRealTimers();
      }
    },
  );

  it('accepts a qualified shorter stored traversal without carrying over removed rows', async () => {
    const { changePages, changeReadRevision } = searchFixture(false, false);
    await runSearchQuery('en');
    await settle();
    await runSearchQuery('en', false, true);
    await settle();
    selectResult(2);
    changePages([['first']]);
    changeReadRevision();
    await reconcileSearchQuery('en');
    await settle();
    expect(resultIds()).toEqual(['first']);
    expect(useSearchStore.getState()).toMatchObject({
      selectedKey: null, scrollTop: 0,
      traversal: { ordinal: 0 }, response: { hasMore: false, nextCursor: '' },
    });
  });

  it.each([false, true])('keeps an in-flight continuation on focus reconciliation (noStore=%s)', async noStore => {
    const { submit } = searchFixture(false, noStore);
    await runSearchQuery('en');
    await settle();
    await runSearchQuery('en', false, true);
    await settle();
    const selectedKey = selectResult(0);
    const complete = submit.getMockImplementation()!;
    let release!: () => void;
    submit.mockImplementationOnce(async input => {
      const reply = await complete(input);
      await new Promise<void>(resolve => { release = resolve; });
      return reply;
    });
    await runSearchQuery('en', false, true);
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    try {
      await reconcileSearchQuery('en');
      expect(submit).toHaveBeenCalledTimes(3);
      expect(useSearchStore.getState().status).toBe('loading');
    } finally {
      release();
    }
    await settle();
    expect(resultIds()).toEqual(noStore ? ['last'] : ['first', 'later-a', 'later-b', 'last']);
    expect(submit).toHaveBeenCalledTimes(3);
    expect(useSearchStore.getState().traversal?.ordinal).toBe(2);
    if (!noStore) expect(useSearchStore.getState()).toMatchObject({ selectedKey, scrollTop: 93 });
  });

  it.each([
    ['history', ['first']],
    ['changed', ['first']],
    ['changed', []],
  ] as const)('keeps the committed %s frame during progressive delivery (%j)', async (query, priorIds) => {
    let receiveFrame!: Parameters<typeof searchApi.subscribeSearchFrames>[0];
    vi.spyOn(searchApi, 'subscribeSearchFrames').mockImplementation(async handler => {
      receiveFrame = handler;
      return () => {};
    });
    const { submit, changePages } = searchFixture();
    changePages([[...priorIds]]);
    await runSearchQuery('en');
    await settle();
    const prior = useSearchStore.getState().response!;
    useSearchStore.setState({ query, status: 'loading', selectedKey: 'retained', scrollTop: 93 });
    const complete = submit.getMockImplementation()!;
    let release!: () => void;
    submit.mockImplementationOnce(async input => {
      const reply = await complete(input);
      receiveFrame({
        requestId: input.requestId, sourceId: 'social-private',
        response: create(SearchResponseSchema, {
          sources: prior.sources, items: [], coverage: prior.coverage,
        }),
      });
      await new Promise<void>(resolve => { release = resolve; });
      return reply;
    });
    const request = runSearchQuery('en', true);
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    try {
      expect(useSearchStore.getState()).toMatchObject({
        response: prior, displayedQuery: 'history', progressive: null,
        progressiveRequestId: null, selectedKey: 'retained', scrollTop: 93,
      });
      expect(resultIds()).toEqual([...priorIds]);
    } finally {
      release();
      await request;
    }
    await settle();
    expect(useSearchStore.getState().displayedQuery).toBe(query);
  });

  it('reacquires after invalidation supersedes an already shared read-state check', async () => {
    const { submit, changePages, changeReadRevision } = searchFixture();
    changePages([[]]);
    await runSearchQuery('en');
    await settle();
    const originalInvoke = invokeMock.getMockImplementation()!;
    let release!: () => void;
    let hold = true;
    invokeMock.mockImplementation((command, args) => {
      const reply = originalInvoke(command, args);
      if (command !== 'search_read_state' || !hold) return reply;
      hold = false;
      return new Promise(resolve => { release = () => resolve(reply); });
    });
    const readsBefore = invokeMock.mock.calls.filter(([command]) =>
      command === 'search_read_state').length;
    const stale = reconcileSearchQuery('en');
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    const shared = reconcileSearchQuery('en');
    let current: Promise<void> | undefined;
    try {
      expect(invokeMock.mock.calls.filter(([command]) =>
        command === 'search_read_state')).toHaveLength(readsBefore + 1);
      changePages([['received-attachment']]);
      changeReadRevision();
      expect(invalidateSearchSources(['social-private'])).toBe(true);
      useSearchStore.setState({ status: 'idle' });
      current = reconcileSearchQuery('en');
    } finally {
      release();
      await Promise.all([stale, shared, current]);
    }
    await settle();
    expect(resultIds()).toEqual(['received-attachment']);
    expect(submit).toHaveBeenCalledTimes(2);
    expect(useSearchStore.getState().response?.coverage.every(
      source => source.state === SourceState.READY,
    )).toBe(true);
  });

  it('reacquires an invalidated remote no-store result even without an owner revision change', async () => {
    const { submit, changePages } = searchFixture(true);
    changePages([['public-original']]);
    await runSearchQuery('en');
    await settle();
    await reconcileSearchQuery('en');
    expect(submit).toHaveBeenCalledTimes(1);
    changePages([[]]);
    expect(invalidateSearchSources(['social-public'])).toBe(true);
    useSearchStore.setState({ status: 'idle' });
    expect(resultIds()).toEqual([]);
    await reconcileSearchQuery('en');
    await settle();
    expect(submit).toHaveBeenCalledTimes(2);
    expect(useSearchStore.getState()).toMatchObject({
      status: 'ready', displayedQuery: 'history',
      response: { items: [], coverage: [
        { sourceId: 'social-private', state: SourceState.READY },
        { sourceId: 'social-public', state: SourceState.READY },
      ] },
    });
    await reconcileSearchQuery('en');
    expect(submit).toHaveBeenCalledTimes(2);
  });

  it('installs a fresh payload and issued cursor when unchanged row keys are refreshed', async () => {
    const { submit } = searchFixture();
    await runSearchQuery('en');
    await settle();
    const previous = useSearchStore.getState().response!;
    const key = selectResult(0);
    await runSearchQuery('en');
    await settle();
    const current = useSearchStore.getState();
    expect(current.response!.items[0].resource!.id).toBe(previous.items[0].resource!.id);
    expect(current.response!.items[0].resource!.contentRevision).toBe('2');
    expect(current.response!.nextCursor).toBe('2:1');
    expect(current.response).not.toBe(previous);
    expect(current.traversal!.ordinal).toBe(0);
    expect(current.selectedKey).toBe(key);
    expect(current.scrollTop).toBe(93);
    expect(submit).toHaveBeenCalledTimes(2);
  });

  it('does not replay a fresh no-store frame when lease and revisions are current', async () => {
    const { submit } = searchFixture();
    const removals = vi.spyOn(QueryClient.prototype, 'removeQueries');
    await runSearchQuery('en');
    await settle();
    await runSearchQuery('en', false, true);
    await settle();
    expect(resultIds()).toEqual(['later-a', 'later-b']);
    const selectedKey = selectResult(1);

    await reconcileSearchQuery('en');
    await settle();
    expect(resultIds()).toEqual(['later-a', 'later-b']);
    // Lease/revision-driven reconciliation sends no refresh and never
    // replays the consumed continuation cursor.
    expect(submit.mock.calls.map(([input]) => [input.cursor, input.refresh]))
      .toEqual([['', false], ['1:1', false]]);
    expect(useSearchStore.getState()).toMatchObject({
      selectedKey, scrollTop: 93,
    });
    const client = removals.mock.contexts[0] as QueryClient;
    expect(client.getQueryCache().getAll().some(entry =>
      (entry.state.data as { traversal?: { noStore: boolean } } | undefined)?.traversal?.noStore,
    )).toBe(false);
  });

  it('restores the later page on same-scope reopen without retaining no-store rows', async () => {
    searchFixture();
    await runSearchQuery('en');
    await settle();
    await runSearchQuery('en', false, true);
    await settle();
    const selectedKey = selectResult(1);
    searchActions.close();
    expect(useSearchStore.getState().response).toBeNull();
    searchActions.open('moments', 'en');
    await settle();
    expect(resultIds()).toEqual(['later-a', 'later-b']);
    expect(useSearchStore.getState()).toMatchObject({ selectedKey, scrollTop: 93 });
  });

  it.each(['current', 'superseded'] as const)(
    'restores selected ResourceKey after a %s no-store Return read failure',
    async failureOwner => {
      const { submit, changePages } = searchFixture();
      const ids = ['private-comment', 'public-comment', 'private-post', '360890531888234499'];
      changePages([ids]);
      await runSearchQuery('en');
      await settle();
      const selectedKey = selectResult(3);
      const before = useSearchStore.getState().traversal!;
      searchActions.close();
      expect(useSearchStore.getState().response).toBeNull();

      let fail!: () => void;
      submit.mockImplementationOnce(() => new Promise(resolve => {
        fail = () => resolve({
          ok: false, error: { code: 'INVALID_ARGUMENT', message: 'search cancelled' },
        } as never);
      }) as never);
      searchActions.open('moments', 'en');
      await vi.waitFor(() => expect(fail).toBeTypeOf('function'));
      if (failureOwner === 'superseded') {
        await runSearchQuery('en');
        await settle();
      }
      fail();
      if (failureOwner === 'current') {
        await vi.waitFor(() => expect(useSearchStore.getState().status).toBe('error'));
        expect(useSearchStore.getState().response).toBeNull();
        searchActions.close();
        searchActions.open('moments', 'en');
      }
      await settle();
      expect(resultIds()).toEqual(ids);
      expect(useSearchStore.getState().traversal).toMatchObject({
        identity: before.identity, ordinal: before.ordinal, rowKeys: before.rowKeys,
      });
      expect(useSearchStore.getState()).toMatchObject({
        selectedKey, scrollTop: 93,
      });
    },
  );

  it('does not select another resource when an authorized Return page loses the selected key', async () => {
    const { changePages } = searchFixture();
    await runSearchQuery('en');
    await settle();
    selectResult(0);
    searchActions.close();
    changePages([['replacement']]);
    searchActions.open('moments', 'en');
    await settle();
    expect(resultIds()).toEqual(['replacement']);
    expect(useSearchStore.getState()).toMatchObject({
      selectedKey: null, scrollTop: 0,
    });
  });

  it('retains addressed selection through source concealment and unchanged reacquisition', async () => {
    searchFixture();
    await runSearchQuery('en');
    await settle();
    await runSearchQuery('en', false, true);
    await settle();
    const selectedKey = selectResult(1);
    const before = useSearchStore.getState().traversal!;

    expect(invalidateSearchSources(['social-private'])).toBe(true);
    expect(resultIds()).toEqual([]);
    expect(useSearchStore.getState().traversal).toEqual(before);
    expect(useSearchStore.getState()).toMatchObject({
      selectedKey, scrollTop: 93,
    });
    searchActions.close();
    searchActions.open('moments', 'en');
    await settle();
    expect(resultIds()).toEqual(['later-a', 'later-b']);
    expect(useSearchStore.getState()).toMatchObject({
      selectedKey, scrollTop: 93,
    });
  });

  it('ignores concealed viewport clamping and records scroll again after qualification', async () => {
    searchFixture();
    await runSearchQuery('en');
    await settle();
    const selectedKey = selectResult(0);
    invalidateSearchSources(['social-private']);
    searchActions.scroll(0);
    expect(useSearchStore.getState()).toMatchObject({ selectedKey, scrollTop: 93 });
    searchActions.close();
    searchActions.scroll(0);
    expect(useSearchStore.getState().scrollTop).toBe(93);
    searchActions.open('moments', 'en');
    await settle();
    searchActions.scroll(47);
    expect(useSearchStore.getState()).toMatchObject({ selectedKey, scrollTop: 47 });
  });

  it.each(['private-a', 'public-b'])(
    'keeps the user-selected %s authoritative across partial concealment',
    async selectedId => {
      const { changePages } = searchFixture();
      changePages([['private-a', 'public-a', 'public-b']]);
      await runSearchQuery('en');
      await settle();
      const selectedKey = selectResult(0);
      const before = useSearchStore.getState().traversal!;
      invalidateSearchSources(['social-private']);
      expect(resultIds()).toEqual(['public-a', 'public-b']);
      expect(useSearchStore.getState().traversal).toEqual(before);
      expect(useSearchStore.getState().selectedKey).toBe(selectedKey);
      const chosenKey = selectedId === 'public-b' ? selectResult(1) : selectedKey;
      searchActions.scroll(0);
      expect(useSearchStore.getState().scrollTop).toBe(93);
      await runSearchQuery('en');
      await settle();
      expect(resultIds()).toEqual(['private-a', 'public-a', 'public-b']);
      expect(useSearchStore.getState()).toMatchObject({ selectedKey: chosenKey, scrollTop: 93 });
    },
  );

  it('clears a concealed selection only when the qualified final page loses that resource', async () => {
    const { changePages } = searchFixture();
    changePages([['private-a', 'public-a']]);
    await runSearchQuery('en');
    await settle();
    const selectedKey = selectResult(0);
    invalidateSearchSources(['social-private']);
    expect(useSearchStore.getState().selectedKey).toBe(selectedKey);
    changePages([['public-a']]);
    await runSearchQuery('en');
    await settle();
    expect(resultIds()).toEqual(['public-a']);
    expect(useSearchStore.getState()).toMatchObject({ selectedKey: null, scrollTop: 0 });
  });

  it('resets concealed browsing metadata on a qualified new query intent', async () => {
    searchFixture();
    await runSearchQuery('en');
    await settle();
    selectResult(0);
    invalidateSearchSources(['social-private']);
    useSearchStore.setState({ query: 'different' });
    await runSearchQuery('en');
    await settle();
    expect(useSearchStore.getState()).toMatchObject({
      displayedQuery: 'different', selectedKey: null, scrollTop: 0,
    });
  });

  it('adjusts changed snapshot rows and ResourceKey selection in one publication', async () => {
    const { changePages, changeReadRevision } = searchFixture();
    await runSearchQuery('en');
    await settle();
    await runSearchQuery('en', false, true);
    await settle();
    const selectedKey = selectResult(1);
    changePages([['new-first'], ['later-b', 'new-later']]);
    // An owner revision event is what now licenses a reconcile re-read.
    changeReadRevision();
    const publications: Array<{ ids: string[]; selected: string | null; scroll: number }> = [];
    const remove = useSearchStore.subscribe(state => {
      if (state.response?.items[0]?.resource?.id === 'later-b') publications.push({
        ids: state.response.items.map(item => item.resource!.id),
        selected: state.selectedKey, scroll: state.scrollTop,
      });
    });
    await reconcileSearchQuery('en');
    await settle();
    remove();
    expect(publications.length).toBeGreaterThan(0);
    expect(publications.every(value => value.selected === selectedKey && value.scroll === 0)).toBe(true);
    expect(resultIds()).toEqual(['later-b', 'new-later']);
    expect(useSearchStore.getState().selectedKey).toBe(selectedKey);
  });

  it('fails a shortened traversal without publishing its first page or losing the addressed ordinal', async () => {
    const { changePages, changeReadRevision } = searchFixture();
    await runSearchQuery('en');
    await settle();
    await runSearchQuery('en', false, true);
    await settle();
    changePages([['new-first']]);
    changeReadRevision();
    await reconcileSearchQuery('en');
    await vi.waitFor(() => expect(useSearchStore.getState().status).toBe('error'));
    expect(useSearchStore.getState()).toMatchObject({
      response: null, errorKey: 'search.error.sourceChanged', traversal: { ordinal: 1 },
    });
  });

  it('bounds a stalled fresh traversal and fences its late completion', async () => {
    const { submit, changeReadRevision } = searchFixture();
    await runSearchQuery('en');
    await settle();
    await runSearchQuery('en', false, true);
    await settle();
    let release!: (value: unknown) => void;
    submit.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }) as never);
    vi.useFakeTimers();
    try {
      // Revision change is the event that licenses the reconcile re-read.
      changeReadRevision();
      await reconcileSearchQuery('en');
      await vi.advanceTimersByTimeAsync(5_001);
      expect(useSearchStore.getState()).toMatchObject({
        status: 'error', response: null, errorKey: 'search.error.timeout', traversal: { ordinal: 1 },
      });
      release(bytesOk(SearchResponseSchema, {}));
      await vi.advanceTimersByTimeAsync(0);
      expect(useSearchStore.getState().response).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('caps traversal metadata instead of silently restarting outside its page budget', async () => {
    const { submit } = searchFixture();
    await runSearchQuery('en');
    await settle();
    useSearchStore.setState({
      traversal: { ...useSearchStore.getState().traversal!, ordinal: 32 },
    });
    await runSearchQuery('en');
    expect(submit).toHaveBeenCalledTimes(1);
    expect(useSearchStore.getState()).toMatchObject({
      status: 'error', errorKey: 'search.error.cursorExpired', traversal: { ordinal: 32 },
    });
  });

  it('settles unresolved preflight read-state at the same request deadline', async () => {
    const { submit } = searchFixture();
    const readState = vi.spyOn(searchService, 'readState')
      .mockImplementationOnce(() => new Promise(() => {}));
    vi.useFakeTimers();
    try {
      const pending = runSearchQuery('en');
      await vi.advanceTimersByTimeAsync(5_001);
      await pending;
      expect(useSearchStore.getState()).toMatchObject({
        status: 'error', errorKey: 'search.error.timeout', response: null,
      });
      expect(submit).not.toHaveBeenCalled();
    } finally {
      readState.mockRestore();
      vi.useRealTimers();
    }
  });

  it('cannot clear a newer stalled/deadline timer from a superseded query finalizer', async () => {
    const { submit } = searchFixture();
    let releaseOld!: (value: unknown) => void;
    submit.mockImplementationOnce(() => new Promise(resolve => { releaseOld = resolve; }) as never)
      .mockImplementationOnce(() => new Promise(() => {}) as never);
    vi.useFakeTimers();
    try {
      await runSearchQuery('en');
      await vi.advanceTimersByTimeAsync(1_000);
      useSearchStore.setState({ query: 'new-history' });
      await runSearchQuery('en');
      releaseOld(bytesOk(SearchResponseSchema, {}));
      await vi.advanceTimersByTimeAsync(201);
      expect(useSearchStore.getState()).toMatchObject({ status: 'loading', stalled: true });
      await vi.advanceTimersByTimeAsync(4_800);
      expect(useSearchStore.getState()).toMatchObject({
        status: 'error', stalled: false, errorKey: 'search.error.timeout',
      });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('moments store: loadFeed', () => {
  it('ingests posts and dedupes across two pages', async () => {
    enqueue('social_get_timeline',
      bytesOk(GetTimelineResponseSchema, {
        posts: [
          { id: 'p1', authorPtid: 'a', type: PostType.TEXT },
          { id: 'p2', authorPtid: 'a', type: PostType.TEXT },
        ],
        explanations: [
          {
            objectId: 'p1',
            relationshipReason: {
              kind: RelationshipReason_Kind.RELATIONSHIP_REASON_FOLLOWING,
            },
          },
        ],
        nextCursor: 'cur1',
        hasMore: true,
      }),
    );
    enqueue('social_get_timeline',
      bytesOk(GetTimelineResponseSchema, {
        // Server returned p2 again (race with new insert) plus p3.
        // The store must not emit p2 a second time.
        posts: [
          { id: 'p2', authorPtid: 'a', type: PostType.TEXT },
          { id: 'p3', authorPtid: 'a', type: PostType.TEXT },
        ],
        nextCursor: 'cur2',
        hasMore: false,
      }),
    );

    await useMomentsStore.getState().loadFeed('home');
    await useMomentsStore.getState().loadFeed('home');

    const ids = useMomentsStore.getState().feeds.home.postIds;
    expect(ids).toEqual(['p1', 'p2', 'p3']);
    expect(useMomentsStore.getState().feeds.home.hasMore).toBe(false);
    expect(useMomentsStore.getState().feedExplanations['p1']?.relationshipReason?.kind).toBe(
      RelationshipReason_Kind.RELATIONSHIP_REASON_FOLLOWING,
    );
  });

  it('replaces (not appends) when refresh=true', async () => {
    enqueue('social_get_timeline',
      bytesOk(GetTimelineResponseSchema, {
        posts: [{ id: 'p1', authorPtid: 'a', type: PostType.TEXT }],
        nextCursor: '',
        hasMore: false,
      }),
    );
    enqueue('social_get_timeline',
      bytesOk(GetTimelineResponseSchema, {
        posts: [{ id: 'p9', authorPtid: 'a', type: PostType.TEXT }],
        nextCursor: '',
        hasMore: false,
      }),
    );

    await useMomentsStore.getState().loadFeed('home');
    await useMomentsStore.getState().loadFeed('home', { refresh: true });

    expect(useMomentsStore.getState().feeds.home.postIds).toEqual(['p9']);
  });
});

describe('moments store: syncProjection', () => {
  it('replaces HOME and Explore from the projection sync snapshot', async () => {
    enqueue('social_sync_moments_projection',
      bytesOk(SyncMomentsProjectionResponseSchema, {
        homeTimeline: {
          posts: [{ id: 'home-new', authorPtid: 'a', type: PostType.TEXT }],
          explanations: [
            {
              objectId: 'home-new',
              relationshipReason: {
                kind: RelationshipReason_Kind.RELATIONSHIP_REASON_SELF,
              },
            },
          ],
          nextCursor: 'home-cur',
          hasMore: true,
        },
        publicTimeline: {
          posts: [{ id: 'pub-new', authorPtid: 'b', type: PostType.TEXT }],
          nextCursor: 'pub-cur',
          hasMore: false,
        },
        syncToken: 'home-cur:pub-cur',
      }),
    );

    await useMomentsStore.getState().syncProjection('test');

    const state = useMomentsStore.getState();
    expect(state.feeds.home.postIds).toEqual(['home-new']);
    expect(state.feeds.home.nextCursor).toBe('home-cur');
    expect(state.feeds.home.hasMore).toBe(true);
    expect(state.feeds.explore.postIds).toEqual(['pub-new']);
    expect(state.feeds.explore.nextCursor).toBe('pub-cur');
    expect(state.postsById['home-new']?.id).toBe('home-new');
    expect(state.postsById['pub-new']?.id).toBe('pub-new');
    expect(state.feedExplanations['home-new']?.relationshipReason?.kind).toBe(
      RelationshipReason_Kind.RELATIONSHIP_REASON_SELF,
    );
  });

  it('composes authored Native private projections into HOME without copying plaintext', async () => {
    usePrivateMomentsStore.getState().activateActor('ptid:author', 7);
    usePrivateMomentsStore.setState({
      postsById: {
        'private-author-post': {
          postId: 'private-author-post',
          contentId: 'private-author-post',
          generation: '1',
          authorPtid: 'ptid:author',
          audienceKind: 'FRIENDS',
          state: 'CONTENT_READY',
          mentions: [],
          content: {
            kind: 'TEXT',
            text: 'private author plaintext',
          },
          createdAtMillis: 2_000,
          updatedAtMillis: 2_000,
        },
      },
    });
    enqueue('social_sync_moments_projection',
      bytesOk(SyncMomentsProjectionResponseSchema, {
        homeTimeline: {
          posts: [{ id: 'public-home-post', authorPtid: 'ptid:author', type: PostType.TEXT }],
          nextCursor: '',
          hasMore: false,
        },
        publicTimeline: { posts: [], nextCursor: '', hasMore: false },
      }),
    );

    await useMomentsStore.getState().syncProjection('private-author-recovery');

    const state = useMomentsStore.getState();
    expect(state.feeds.home.postIds).toEqual([
      'private-author-post',
      'public-home-post',
    ]);
    expect(state.postsById['private-author-post']).toMatchObject({
      id: 'private-author-post',
      authorPtid: 'ptid:author',
      type: PostType.TEXT,
      audience: { kind: Audience_Kind.FRIENDS },
      content: { case: undefined },
    });
    expect(state.postsById['private-author-post']?.content.case).toBeUndefined();
  });

  it('composes authorized recipient Native private projections into HOME', async () => {
    usePrivateMomentsStore.getState().activateActor('ptid:viewer', 7);
    usePrivateMomentsStore.setState({
      postsById: {
        'private-recipient-post': {
          postId: 'private-recipient-post',
          contentId: 'private-recipient-post',
          generation: '1',
          authorPtid: 'ptid:author',
          audienceKind: 'FRIENDS',
          state: 'CONTENT_READY',
          mentions: [],
          content: {
            kind: 'TEXT',
            text: 'private recipient plaintext',
          },
          createdAtMillis: 2_000,
          updatedAtMillis: 2_000,
        },
      },
    });
    enqueue('social_sync_moments_projection',
      bytesOk(SyncMomentsProjectionResponseSchema, {
        homeTimeline: { posts: [], nextCursor: '', hasMore: false },
        publicTimeline: { posts: [], nextCursor: '', hasMore: false },
      }),
    );

    await useMomentsStore.getState().syncProjection('private-recipient-recovery');

    const state = useMomentsStore.getState();
    expect(state.feeds.home.postIds).toEqual(['private-recipient-post']);
    expect(state.postsById['private-recipient-post']).toMatchObject({
      id: 'private-recipient-post',
      authorPtid: 'ptid:author',
      type: PostType.TEXT,
      audience: { kind: Audience_Kind.FRIENDS },
      content: { case: undefined },
    });
    expect(state.postsById['private-recipient-post']?.content.case).toBeUndefined();
  });

  it('drops a projection response that completes after actor reset', async () => {
    let resolveResponse:
      | ((value: ReturnType<typeof bytesOk<typeof SyncMomentsProjectionResponseSchema>>) => void)
      | undefined;
    const response = new Promise<
      ReturnType<typeof bytesOk<typeof SyncMomentsProjectionResponseSchema>>
    >((resolve) => {
      resolveResponse = resolve;
    });
    enqueue('social_sync_moments_projection', response);

    const pendingSync = useMomentsStore.getState().syncProjection('stale-actor');
    useMomentsStore.getState().reset();
    resolveResponse?.(bytesOk(SyncMomentsProjectionResponseSchema, {
      homeTimeline: {
        posts: [{ id: 'stale-private', authorPtid: 'old-actor', type: PostType.TEXT }],
      },
      publicTimeline: {
        posts: [],
      },
    }));
    await pendingSync;

    expect(useMomentsStore.getState().feeds.home.postIds).toEqual([]);
    expect(useMomentsStore.getState().postsById['stale-private']).toBeUndefined();
  });
});

describe('moments store: createPost / deletePost', () => {
  it('createPost prepends id to HOME and stores the post', async () => {
    const publish = vi.spyOn(socialApi, 'socialCreateMoment').mockResolvedValue(create(PostSchema, {
      id: 'pNEW', authorPtid: 'a', type: PostType.TEXT,
    }));

    const id = await useMomentsStore
      .getState()
      .createPost({ kind: 'text', text: 'hi', audience: audience() });

    expect(id).toBe('pNEW');
    expect(useMomentsStore.getState().feeds.home.postIds[0]).toBe('pNEW');
    expect(useMomentsStore.getState().postsById['pNEW']?.id).toBe('pNEW');
    expect(publish).toHaveBeenCalledWith(expect.objectContaining({ kind: 'text', text: 'hi' }));
  });

  it('createPost(image) delegates the complete intent to the signed feed adapter', async () => {
    const publish = vi.spyOn(socialApi, 'socialCreateMoment').mockResolvedValue(create(PostSchema, {
      id: 'pIMG', authorPtid: 'a', type: PostType.IMAGE,
    }));

    const id = await useMomentsStore.getState().createPost({
      kind: 'image',
      text: 'family weekend',
      imageIds: [
        'oss://station.local/2026/04/29/aaa.png',
        'oss://station.local/2026/04/29/bbb.jpg',
      ],
      audience: audience(),
    });

    expect(id).toBe('pIMG');
    const stored = useMomentsStore.getState().postsById['pIMG'];
    expect(stored?.type).toBe(PostType.IMAGE);
    expect(useMomentsStore.getState().feeds.home.postIds[0]).toBe('pIMG');
    expect(publish).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'image', imageIds: [
        'oss://station.local/2026/04/29/aaa.png',
        'oss://station.local/2026/04/29/bbb.jpg',
      ],
    }));
  });

  it('createPost(private image) delegates local file intent to Native only', async () => {
    const authorPtid = 'did:peers:author';
    installEventWindowStub();
    Object.assign(window, { __TAURI_INTERNALS__: {} });
    useSessionStore.setState({
      authenticated: true,
      currentUser: {
        actorPtid: authorPtid,
        name: 'author',
        email: '',
        loginMethod: 'password',
      },
    });
    usePrivateMomentsStore.getState().reset();
    usePrivateMomentsStore.getState().activateActor(authorPtid, 1);

    let nativeInput: Record<string, unknown> | undefined;
    enqueueMatch((cmd, args) => {
      if (cmd !== 'social_private_moment_publish') return false;
      nativeInput = (args as { input?: Record<string, unknown> }).input;
      return true;
    }, statusOk({
      state: 'PUBLISHED',
      draft_id: 'draft-private-image',
      post_id: 'pPRIVATE',
      projection: {
        post_id: 'pPRIVATE',
        content_id: 'pPRIVATE',
        generation: '1',
        author_ptid: authorPtid,
        audience_kind: 'FRIENDS',
        state: 'CONTENT_READY',
        content: {
          kind: 'IMAGE',
          text: 'private family photo',
          media: [],
        },
      },
    }));

    const id = await useMomentsStore.getState().createPost({
      kind: 'image',
      text: 'private family photo',
      imageIds: [],
      audience: create(AudienceSchema, { kind: Audience_Kind.FRIENDS }),
      draftId: 'draft-private-image',
      draftRevision: 3,
      localFiles: [{
        intentId: 'image-1',
        filePath: '/private/family.png',
        previewSrc: 'asset://localhost/private/family.png',
      }],
    });

    expect(id).toBe('pPRIVATE');
    expect(nativeInput).toMatchObject({
      actor_ptid: authorPtid,
      renderer_generation: 1,
      draft_id: 'draft-private-image',
      draft_revision: 3,
      audience: { kind: 'FRIENDS' },
      text: 'private family photo',
      files: [{ intent_id: 'image-1', file_path: '/private/family.png' }],
    });
    expect(invokeMock).not.toHaveBeenCalledWith(
      'social_create_moment',
      expect.anything(),
    );
    expect(invokeMock).not.toHaveBeenCalledWith(
      'signaling_envelope_seal',
      expect.anything(),
    );
    expect(invokeMock).not.toHaveBeenCalledWith(
      'oss_upload_encrypted_attachment_social',
      expect.anything(),
    );
    expect(useMomentsStore.getState().feeds.home.postIds[0]).toBe('pPRIVATE');
    expect(useMomentsStore.getState().postsById.pPRIVATE).toMatchObject({
      id: 'pPRIVATE',
      authorPtid,
      type: PostType.IMAGE,
      audience: { kind: Audience_Kind.FRIENDS },
      content: { case: undefined },
    });
    expect(useMomentsStore.getState().postsById.pPRIVATE?.content.case)
      .toBeUndefined();
  });

  it('invalidates stale remote recipient readiness after a draft edit', async () => {
    const authorPtid = 'ptid:author';
    installEventWindowStub();
    Object.assign(window, { __TAURI_INTERNALS__: {} });
    useSessionStore.setState({
      authenticated: true,
      currentUser: {
        actorPtid: authorPtid,
        name: 'author',
        email: '',
        loginMethod: 'password',
      },
    });
    usePrivateMomentsStore.getState().reset();
    usePrivateMomentsStore.getState().activateActor(authorPtid, 1);

    let resolveAdmission!: (value: unknown) => void;
    let nativeInput: Record<string, unknown> | undefined;
    enqueueMatch(
      (cmd, args) => {
        if (cmd !== 'social_private_moment_publish') return false;
        nativeInput = (args as { input?: Record<string, unknown> }).input;
        return true;
      },
      new Promise((resolve) => {
        resolveAdmission = resolve;
      }),
    );

    const admission = usePrivateMomentsStore.getState().admitMoment(
      {
        draftId: 'draft-remote',
        draftRevision: 1,
        audience: { kind: 'FRIENDS' },
        momentKind: 'TEXT',
        text: 'before edit',
        files: [],
      },
      'CHECKING_REMOTE_READINESS',
    );
    expect(usePrivateMomentsStore.getState().publish).toMatchObject({
      state: 'CHECKING_REMOTE_READINESS',
      draftId: 'draft-remote',
    });
    expect(nativeInput).toMatchObject({
      draft_id: 'draft-remote',
      draft_revision: 1,
      admission_only: true,
    });

    usePrivateMomentsStore.getState().clearPublishState();
    resolveAdmission(statusOk({
      state: 'READY_PRIVATE',
      draft_id: 'draft-remote',
    }));

    await expect(admission).resolves.toMatchObject({
      state: 'READY_PRIVATE',
      draftId: 'draft-remote',
    });
    expect(usePrivateMomentsStore.getState().publish).toEqual({ state: 'IDLE' });
  });

  it('createPost(private repost) delegates the source identity to Native', async () => {
    const authorPtid = 'ptid:author';
    installEventWindowStub();
    Object.assign(window, { __TAURI_INTERNALS__: {} });
    useSessionStore.setState({
      authenticated: true,
      currentUser: {
        actorPtid: authorPtid,
        name: 'author',
        email: '',
        loginMethod: 'password',
      },
    });
    usePrivateMomentsStore.getState().reset();
    usePrivateMomentsStore.getState().activateActor(authorPtid, 1);

    let nativeInput: Record<string, unknown> | undefined;
    enqueueMatch((cmd, args) => {
      if (cmd !== 'social_private_moment_publish') return false;
      nativeInput = (args as { input?: Record<string, unknown> }).input;
      return true;
    }, statusOk({
      state: 'PUBLISHED',
      draft_id: 'draft-private-repost',
      post_id: 'private-repost',
      projection: {
        post_id: 'private-repost',
        content_id: 'private-repost',
        generation: '1',
        author_ptid: authorPtid,
        audience_kind: 'FRIENDS',
        state: 'CONTENT_READY',
        content: {
          kind: 'REPOST',
          comment: 'quoted source',
          source_post_id: '701',
          source_author_ptid: 'ptid:source',
          source_kind: 'TEXT',
          source_text: 'public source',
        },
      },
    }));

    const id = await useMomentsStore.getState().createPost({
      kind: 'repost',
      originalPostId: '701',
      comment: 'quoted source',
      audience: create(AudienceSchema, {
        kind: Audience_Kind.FRIENDS,
      }),
      draftId: 'draft-private-repost',
      draftRevision: 2,
    });

    expect(id).toBe('private-repost');
    expect(nativeInput).toMatchObject({
      moment_kind: 'REPOST',
      text: 'quoted source',
      files: [],
      repost: { source_post_id: '701' },
    });
  });

  it('routes every remaining private subtype through the production store', async () => {
    const authorPtid = 'ptid:author';
    installEventWindowStub();
    Object.assign(window, { __TAURI_INTERNALS__: {} });
    useSessionStore.setState({
      authenticated: true,
      currentUser: {
        actorPtid: authorPtid,
        name: 'author',
        email: '',
        loginMethod: 'password',
      },
    });
    usePrivateMomentsStore.getState().reset();
    usePrivateMomentsStore.getState().activateActor(authorPtid, 1);
    const privateAudience = create(AudienceSchema, {
      kind: Audience_Kind.FRIENDS,
    });
    const cases: Array<{
      draftId: string;
      draft: MomentDraft;
      projectionContent: Record<string, unknown>;
      expectedNative: Record<string, unknown>;
    }> = [
      {
        draftId: 'draft-private-video',
        draft: {
          kind: 'video',
          text: 'private video',
          audience: privateAudience,
          localFiles: [{
            intentId: 'video-source',
            filePath: '/private/video.mp4',
            previewSrc: 'asset://localhost/private/video.mp4',
          }],
        },
        projectionContent: {
          kind: 'VIDEO',
          text: 'private video',
          media: [],
        },
        expectedNative: {
          moment_kind: 'VIDEO',
          text: 'private video',
          files: [{
            intent_id: 'video-source',
            file_path: '/private/video.mp4',
          }],
        },
      },
      {
        draftId: 'draft-private-link',
        draft: {
          kind: 'link',
          text: 'private link',
          audience: privateAudience,
          link: {
            url: 'https://example.test/private',
            title: 'Private link',
            description: 'description',
          },
        },
        projectionContent: {
          kind: 'LINK',
          text: 'private link',
          url: 'https://example.test/private',
          title: 'Private link',
        },
        expectedNative: {
          moment_kind: 'LINK',
          text: 'private link',
          files: [],
          link: {
            url: 'https://example.test/private',
            title: 'Private link',
            description: 'description',
          },
        },
      },
      {
        draftId: 'draft-private-location',
        draft: {
          kind: 'location',
          text: 'private location',
          audience: privateAudience,
          location: {
            name: 'Central Park',
            latitude: 40.7829,
            longitude: -73.9654,
            address: 'New York',
            placeId: 'central-park',
          },
        },
        projectionContent: {
          kind: 'LOCATION',
          text: 'private location',
          name: 'Central Park',
          latitude: '40.7829',
          longitude: '-73.9654',
          address: 'New York',
        },
        expectedNative: {
          moment_kind: 'LOCATION',
          text: 'private location',
          files: [],
          location: {
            name: 'Central Park',
            latitude: 40.7829,
            longitude: -73.9654,
            address: 'New York',
            place_id: 'central-park',
          },
        },
      },
    ];

    for (const [index, item] of cases.entries()) {
      let nativeInput: Record<string, unknown> | undefined;
      enqueueMatch((cmd, args) => {
        if (cmd !== 'social_private_moment_publish') return false;
        nativeInput = (args as { input?: Record<string, unknown> }).input;
        return true;
      }, statusOk({
        state: 'PUBLISHED',
        draft_id: item.draftId,
        post_id: `private-subtype-${index}`,
        projection: {
          post_id: `private-subtype-${index}`,
          content_id: `private-subtype-${index}`,
          generation: '1',
          author_ptid: authorPtid,
          audience_kind: 'FRIENDS',
          state: 'CONTENT_READY',
          content: item.projectionContent,
        },
      }));

      const id = await useMomentsStore.getState().createPost({
        ...item.draft,
        draftId: item.draftId,
        draftRevision: 1,
      });

      expect(id).toBe(`private-subtype-${index}`);
      expect(nativeInput).toMatchObject({
        draft_id: item.draftId,
        audience: { kind: 'FRIENDS' },
        ...item.expectedNative,
      });
    }
  });

  it.each([
    {
      label: 'CIRCLE',
      kind: Audience_Kind.CIRCLE,
      target: { case: 'circleId' as const, value: 77n },
      expectedAudience: { kind: 'CIRCLE', circleId: '77' },
    },
    {
      label: 'GROUP',
      kind: Audience_Kind.GROUP,
      target: {
        case: 'groupConversationId' as const,
        value: '01J9Z7Y6M5N4P3Q2R1S0TUVWXY',
      },
      expectedAudience: {
        kind: 'GROUP',
        groupConversationId: '01J9Z7Y6M5N4P3Q2R1S0TUVWXY',
      },
    },
  ])('preserves the exact $label audience in the Native publish intent', async ({
    kind,
    target,
    expectedAudience,
  }) => {
    const authorPtid = 'ptid:author';
    installEventWindowStub();
    Object.assign(window, { __TAURI_INTERNALS__: {} });
    useSessionStore.setState({
      authenticated: true,
      currentUser: {
        actorPtid: authorPtid,
        name: 'author',
        email: '',
        loginMethod: 'password',
      },
    });
    usePrivateMomentsStore.getState().reset();
    usePrivateMomentsStore.getState().activateActor(authorPtid, 2);

    let nativeInput: Record<string, unknown> | undefined;
    enqueueMatch((cmd, args) => {
      if (cmd !== 'social_private_moment_publish') return false;
      nativeInput = (args as { input?: Record<string, unknown> }).input;
      return true;
    }, statusOk({
      state: 'PUBLISHED',
      draft_id: 'draft-targeted',
      post_id: 'targeted-post',
      projection: {
        post_id: 'targeted-post',
        content_id: 'targeted-post',
        generation: '1',
        author_ptid: authorPtid,
        audience_kind: expectedAudience.kind,
        state: 'CONTENT_READY',
        content: { kind: 'TEXT', text: 'targeted audience' },
      },
    }));

    await useMomentsStore.getState().createPost({
      kind: 'text',
      text: 'targeted audience',
      audience: create(AudienceSchema, {
        kind,
        target,
      }),
      draftId: 'draft-targeted',
      draftRevision: 1,
    });

    expect(nativeInput).toMatchObject({
      audience: expectedAudience,
      moment_kind: 'TEXT',
    });
  });

  it('rejects CUSTOM_DENY(PUBLIC) at the production audience boundary', async () => {
    installEventWindowStub();
    Object.assign(window, { __TAURI_INTERNALS__: {} });
    useSessionStore.setState({
      authenticated: true,
      currentUser: {
        actorPtid: 'ptid:author',
        name: 'author',
        email: '',
        loginMethod: 'password',
      },
    });
    usePrivateMomentsStore.getState().reset();
    usePrivateMomentsStore.getState().activateActor('ptid:author', 3);

    await expect(
      useMomentsStore.getState().createPost({
        kind: 'text',
        text: 'unsupported public deny',
        audience: create(AudienceSchema, {
          kind: Audience_Kind.CUSTOM_DENY,
          baseKind: Audience_Kind.PUBLIC,
          actorPtids: ['ptid:eve'],
        }),
        draftId: 'draft-public-deny',
        draftRevision: 1,
      }),
    ).rejects.toThrow('PRIVATE_AUDIENCE_INVALID');

    expect(invokeMock).not.toHaveBeenCalledWith(
      'social_private_moment_publish',
      expect.anything(),
    );
  });

  it('routes every non-public Moment through the Secure Content runtime', () => {
    for (const kind of [
      Audience_Kind.FRIENDS,
      Audience_Kind.FOLLOWERS,
      Audience_Kind.CIRCLE,
      Audience_Kind.GROUP,
      Audience_Kind.SELF,
      Audience_Kind.CUSTOM_ALLOW,
      Audience_Kind.CUSTOM_DENY,
    ]) {
      expect(isPrivateMomentPost(create(PostSchema, {
        id: `post-${kind}`,
        audience: create(AudienceSchema, { kind }),
      }))).toBe(true);
    }
    expect(isPrivateMomentPost(create(PostSchema, {
      id: 'public',
      audience: create(AudienceSchema, { kind: Audience_Kind.PUBLIC }),
    }))).toBe(false);
    expect(isPrivateMomentPost(create(PostSchema, {
      id: 'unspecified',
      audience: create(AudienceSchema, {
        kind: Audience_Kind.KIND_UNSPECIFIED,
      }),
    }))).toBe(false);
  });

  it('purges Native private material before removing the renderer projection', async () => {
    installEventWindowStub();
    Object.assign(window, { __TAURI_INTERNALS__: {} });
    usePrivateMomentsStore.getState().reset();
    usePrivateMomentsStore.getState().activateActor('ptid:alice', 9);
    usePrivateMomentsStore.setState({
      postsById: {
        'private-post': {
          postId: 'private-post',
          contentId: 'private-post',
          generation: '1',
          authorPtid: 'ptid:bob',
          audienceKind: 'FRIENDS',
          state: 'CONTENT_READY',
          mentions: [],
          content: { kind: 'TEXT', text: 'private' },
        },
      },
    });
    enqueue('social_private_moment_purge', statusOk({ ok: true }));

    await usePrivateMomentsStore.getState().purgeMoment('private-post');

    expect(invokeMock).toHaveBeenCalledWith('social_private_moment_purge', {
      input: {
        actor_ptid: 'ptid:alice',
        renderer_generation: 9,
        post_id: 'private-post',
      },
    });
    expect(usePrivateMomentsStore.getState().postsById['private-post']).toBeUndefined();
  });

  it('retains a typed revocation tombstone after Native material is purged', async () => {
    installEventWindowStub();
    Object.assign(window, { __TAURI_INTERNALS__: {} });
    usePrivateMomentsStore.getState().reset();
    usePrivateMomentsStore.getState().activateActor('ptid:alice', 9);
    usePrivateMomentsStore.setState({
      postsById: {
        'private-post': {
          postId: 'private-post',
          contentId: 'private-post',
          generation: '1',
          authorPtid: 'ptid:bob',
          audienceKind: 'FRIENDS',
          state: 'CONTENT_READY',
          mentions: [],
          content: { kind: 'TEXT', text: 'private' },
        },
      },
    });
    enqueue('social_private_moment_purge', statusOk({ ok: true }));

    await usePrivateMomentsStore.getState().revokeMoment(
      'private-post',
      'RECIPIENT_BLOCKED',
    );

    expect(usePrivateMomentsStore.getState().postsById['private-post']).toMatchObject({
      state: 'DELETED_OR_REVOKED',
      revocationReason: 'RECIPIENT_BLOCKED',
      content: undefined,
      errorCode: 'SOCIAL_PRIVATE_RECIPIENT_BLOCKED',
    });
    await usePrivateMomentsStore.getState().readMoment('private-post');
    await usePrivateMomentsStore.getState().recoverMoment('private-post');
    await usePrivateMomentsStore.getState().openMedia(
      'private-post',
      'object-stale',
    );
    expect(invokeMock).toHaveBeenCalledTimes(1);
  });

  it('retains a cleanup tombstone when Native purge fails', async () => {
    installEventWindowStub();
    Object.assign(window, { __TAURI_INTERNALS__: {} });
    usePrivateMomentsStore.getState().reset();
    usePrivateMomentsStore.getState().activateActor('ptid:alice', 9);
    usePrivateMomentsStore.setState({
      postsById: {
        'private-post': {
          postId: 'private-post',
          contentId: 'private-post',
          generation: '1',
          authorPtid: 'ptid:bob',
          audienceKind: 'FRIENDS',
          state: 'CONTENT_READY',
          mentions: [],
          content: { kind: 'TEXT', text: 'private' },
        },
      },
    });
    enqueue('social_private_moment_purge', {
      ok: false,
      error: {
        code: 'PRIVATE_PURGE_FAILED',
        details: { state: 'INTEGRITY_FAILURE' },
      },
    });

    await expect(
      usePrivateMomentsStore.getState().purgeMoment('private-post'),
    ).rejects.toThrow();
    expect(usePrivateMomentsStore.getState().postsById['private-post']).toMatchObject({
      state: 'DELETED_OR_REVOKED',
      content: undefined,
    });
  });

  it('deletePost scrubs the id from every feed', async () => {
    enqueue('social_get_timeline',
      bytesOk(GetTimelineResponseSchema, {
        posts: [{ id: 'p1', authorPtid: 'a' }, { id: 'p2', authorPtid: 'a' }],
        explanations: [
          {
            objectId: 'p2',
            relationshipReason: {
              kind: RelationshipReason_Kind.RELATIONSHIP_REASON_FOLLOWING,
            },
          },
        ],
        nextCursor: '',
        hasMore: false,
      }),
    );
    enqueue('social_list_by_author',
      bytesOk(ListPostsResponseSchema, {
        posts: [{ id: 'p2', authorPtid: 'a' }, { id: 'p3', authorPtid: 'a' }],
        nextCursor: '',
        hasMore: false,
      }),
    );
    const remove = vi.spyOn(socialApi, 'socialDeleteMoment').mockResolvedValue(true);

    await useMomentsStore.getState().loadFeed('home');
    await useMomentsStore.getState().loadUserFeed('a');
    await useMomentsStore.getState().deletePost('p2');
    expect(remove).toHaveBeenCalledWith('p2');

    expect(useMomentsStore.getState().feeds.home.postIds).toEqual(['p1']);
    expect(useMomentsStore.getState().userFeeds['a'].postIds).toEqual(['p3']);
    expect(useMomentsStore.getState().postsById['p2']).toBeUndefined();
    expect(useMomentsStore.getState().feedExplanations['p2']).toBeUndefined();
  });

  it('evictPost removes the entity from every window without issuing a write command', () => {
    const makePost = (id: string) => create(PostSchema, {
      id,
      authorPtid: 'a',
      type: PostType.TEXT,
    });
    useMomentsStore.setState({
      postsById: {
        tail: makePost('tail'),
        gone: makePost('gone'),
        keep: makePost('keep'),
      },
      reactions: {
        gone: [create(ReactionSummarySchema, { kind: ReactionKind.REACTION_LIKE, count: 2n })],
      },
      feedExplanations: { gone: { objectId: 'gone' } as never },
      comments: {
        gone: [create(CommentSchema, { id: 'c1', postId: 'gone' })],
      },
      commentsCursor: { gone: 'cursor' },
      commentsHasMore: { gone: true },
      commentsLoading: {},
      feeds: {
        home: {
          postIds: ['gone', 'keep', 'tail'],
          nextCursor: '',
          hasMore: false,
          loading: false,
          sort: 'recent',
        },
        explore: {
          postIds: ['gone', 'keep'],
          nextCursor: '',
          hasMore: false,
          loading: false,
          sort: 'recent',
        },
      },
      userFeeds: {
        a: {
          postIds: ['gone'],
          nextCursor: '',
          hasMore: false,
          loading: false,
        },
      },
    });
    const callsBefore = invokeMock.mock.calls.length;

    // Includes an already-paginated tail id that later first-window
    // reconciles would preserve: deletion must still remove it.
    useMomentsStore.getState().evictPost('gone');

    const state = useMomentsStore.getState();
    expect(state.postsById.gone).toBeUndefined();
    expect(state.postsById.tail).toBeDefined();
    expect(state.reactions.gone).toBeUndefined();
    expect(state.feedExplanations.gone).toBeUndefined();
    expect(state.comments.gone).toBeUndefined();
    expect(state.commentsCursor.gone).toBeUndefined();
    expect(state.commentsHasMore.gone).toBeUndefined();
    expect(state.feeds.home.postIds).toEqual(['keep', 'tail']);
    expect(state.feeds.explore.postIds).toEqual(['keep']);
    expect(state.userFeeds.a.postIds).toEqual([]);
    // Pure local projection: no Station write command is issued.
    expect(invokeMock.mock.calls.length).toBe(callsBefore);
  });
});

describe('private Moments Native projection', () => {
  it('accepts only an opaque window-authorized private media URL', () => {
    const projection = normalizePrivateMomentProjection({
      post_id: 'post-private-media',
      content_id: 'content-private-media',
      generation: '1',
      author_ptid: 'ptid:author',
      audience_kind: 'FRIENDS',
      state: 'CONTENT_READY',
      content: {
        kind: 'IMAGE',
        text: 'private image',
        media: [{
          object_id: 'object-1',
          state: 'MEDIA_READY',
          render_url: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
          plaintext_sha256: 'a'.repeat(64),
          plaintext_size: 13,
          mime_type: 'image/jpeg',
        }],
      },
    });

    expect(projection.content?.kind).toBe('IMAGE');
    if (projection.content?.kind !== 'IMAGE') return;
    expect(projection.content.media[0]?.renderUrl).toBe(
      'private-media://localhost/01ARZ3NDEKTSV4RRFFQ69G5FAV',
    );
    expect(projection.content.media[0]?.plaintextSha256).toBe('a'.repeat(64));
    expect(projection.content.media[0]?.plaintextSize).toBe(13);
  });

  it('rejects ready private media without Native-verified plaintext evidence', () => {
    expect(() => normalizePrivateMomentProjection({
      post_id: 'post-private-media',
      content_id: 'content-private-media',
      generation: '1',
      author_ptid: 'ptid:author',
      audience_kind: 'FRIENDS',
      state: 'CONTENT_READY',
      content: {
        kind: 'IMAGE',
        text: 'private image',
        media: [{
          object_id: 'object-1',
          state: 'MEDIA_READY',
          render_url: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
          mime_type: 'image/jpeg',
        }],
      },
    })).toThrow('ready private media projection is incomplete');
  });

  it('rejects a private media projection that exposes its local path', () => {
    expect(() => normalizePrivateMomentProjection({
      post_id: 'post-private-media',
      content_id: 'content-private-media',
      generation: '1',
      author_ptid: 'ptid:author',
      audience_kind: 'FRIENDS',
      state: 'CONTENT_READY',
      content: {
        kind: 'IMAGE',
        text: 'private image',
        media: [{
          object_id: 'object-1',
          state: 'MEDIA_READY',
          local_path: '/private/cache/object-1.jpg',
          mime_type: 'image/jpeg',
        }],
      },
    })).toThrow('exposed a local path');
  });

  it('accepts typed non-ready projections without fabricated author metadata', () => {
    const projection = normalizePrivateMomentProjection({
      post_id: 'post-denied',
      content_id: 'unavailable:post-denied',
      generation: '0',
      author_ptid: '',
      audience_kind: 'FRIENDS',
      state: 'NOT_FOUND_OR_NOT_AUTHORIZED',
      error_code: 'ERROR_CODE_NOT_FOUND',
    });

    expect(projection.state).toBe('NOT_FOUND_OR_NOT_AUTHORIZED');
    expect(projection.authorPtid).toBe('');
  });

  it('replaces a loading projection with the typed Native read failure', async () => {
    installEventWindowStub();
    Object.assign(window, { __TAURI_INTERNALS__: {} });
    usePrivateMomentsStore.getState().reset();
    usePrivateMomentsStore.getState().activateActor('ptid:viewer', 4);
    usePrivateMomentsStore.setState({
      postsById: {
        'post-private': {
          postId: 'post-private',
          contentId: 'content-private',
          generation: '8',
          authorPtid: 'ptid:author',
          audienceKind: 'FRIENDS',
          state: 'CONTENT_READY',
          mentions: [],
          content: { kind: 'TEXT', text: 'secret' },
        },
      },
    });
    enqueue('social_private_moment_read', {
      ok: false,
      error: {
        code: 'NOT_FOUND_OR_NOT_AUTHORIZED',
        message: 'not found',
        details: { state: 'NOT_FOUND_OR_NOT_AUTHORIZED' },
      },
    });

    await usePrivateMomentsStore.getState().readMoment('post-private');

    const projection = usePrivateMomentsStore.getState().postsById['post-private'];
    expect(projection?.state).toBe('NOT_FOUND_OR_NOT_AUTHORIZED');
    expect(projection?.content).toBeUndefined();
  });

  it('keeps verified content visible while a remote source retry is pending', async () => {
    installEventWindowStub();
    Object.assign(window, { __TAURI_INTERNALS__: {} });
    usePrivateMomentsStore.getState().reset();
    usePrivateMomentsStore.getState().activateActor('ptid:viewer', 5);
    enqueue('social_private_moment_read', statusOk({
      post_id: 'post-private-offline',
      content_id: 'post-private-offline',
      generation: '1',
      author_ptid: 'ptid:author',
      audience_kind: 'FRIENDS',
      state: 'REMOTE_SOURCE_UNAVAILABLE',
      error_code: 'REMOTE_SOURCE_UNAVAILABLE',
      content: {
        kind: 'TEXT',
        text: 'verified offline content',
      },
    }));

    await usePrivateMomentsStore.getState().readMoment('post-private-offline');
    const privateProjection =
      usePrivateMomentsStore.getState().postsById['post-private-offline'];
    expect(privateProjection?.content).toEqual({
      kind: 'TEXT',
      text: 'verified offline content',
    });

    useMomentsStore.getState().hydratePrivateMoments([privateProjection!]);
    expect(useMomentsStore.getState().feeds.home.postIds)
      .toContain('post-private-offline');
  });

  it('refreshes Native private content and comments for a direct-link detail', async () => {
    installEventWindowStub();
    Object.assign(window, { __TAURI_INTERNALS__: {} });
    usePrivateMomentsStore.getState().reset();
    usePrivateMomentsStore.getState().activateActor('ptid:viewer', 6);
    usePrivateCommentsStore.getState().activateActor('ptid:viewer', 6);
    enqueue(
      'social_get_moment',
      bytesOk(GetMomentResourceResponseSchema, { resource: {} }),
    );
    enqueue('social_private_moment_read', {
      ok: true,
      data: {
        post_id: 'post-private-direct',
        content_id: 'content-private-direct',
        generation: '1',
        author_ptid: 'ptid:author',
        audience_kind: 'FRIENDS',
        state: 'CONTENT_READY',
        content: {
          kind: 'TEXT',
          text: 'direct private content',
        },
      },
    });
    enqueue('social_private_comments_list', statusOk({
      post_id: 'post-private-direct',
      comments: [{
        comment_id: 'comment-private-direct',
        content_id: 'comment-private-direct',
        generation: '1',
        post_id: 'post-private-direct',
        reply_to_comment_id: '',
        author_ptid: 'ptid:author',
        state: 'COMMENT_POSTED',
        text: 'verified private reply',
        reactions_count: 0,
        replies_count: 0,
      }],
      next_cursor: '',
      has_more: false,
    }));

    await ensureMomentDetailProjection('post-private-direct');

    expect(
      usePrivateMomentsStore.getState().postsById['post-private-direct'],
    ).toMatchObject({
      state: 'CONTENT_READY',
      content: {
        kind: 'TEXT',
        text: 'direct private content',
      },
    });
    expect(
      selectPrivateCommentThread(
        usePrivateCommentsStore.getState(),
        'post-private-direct',
      ).comments[0]?.text,
    ).toBe('verified private reply');
    expect(invokeMock).toHaveBeenCalledWith(
      'social_private_comments_list',
      expect.objectContaining({
        input: expect.objectContaining({
          post_id: 'post-private-direct',
          limit: 20,
        }),
      }),
    );
  });

  it('preserves a verified local media projection across same-generation reconcile', async () => {
    installEventWindowStub();
    Object.assign(window, { __TAURI_INTERNALS__: {} });
    usePrivateMomentsStore.getState().activateActor('ptid:viewer', 5);
    usePrivateMomentsStore.setState({
      postsById: {
        'post-private': {
          postId: 'post-private',
          contentId: 'content-private',
          generation: '8',
          authorPtid: 'ptid:author',
          audienceKind: 'FRIENDS',
          state: 'CONTENT_READY',
          mentions: [],
          content: {
            kind: 'IMAGE',
            text: 'secret',
            media: [{
              objectId: 'object-1',
              state: 'MEDIA_READY',
              accessPath: 'HOME_STATION_LOCAL_OBJECT',
              retryable: false,
              renderUrl: 'private-media://localhost/01ARZ3NDEKTSV4RRFFQ69G5FAV',
            }],
          },
        },
      },
    });
    enqueue('social_private_moments_bootstrap', statusOk({
      actor_ptid: 'ptid:viewer',
      device_id: 'device-1',
      session_generation: '9',
      projections: [{
        post_id: 'post-private',
        content_id: 'content-private',
        generation: '8',
        author_ptid: 'ptid:author',
        audience_kind: 'FRIENDS',
        state: 'CONTENT_READY',
        content: {
          kind: 'IMAGE',
          text: 'secret',
          media: [{ object_id: 'object-1', state: 'MEDIA_PLACEHOLDER' }],
        },
      }],
    }));

    await usePrivateMomentsStore.getState().bootstrap(5);

    const projection = usePrivateMomentsStore.getState().postsById['post-private'];
    expect(projection?.content?.kind).toBe('IMAGE');
    if (projection?.content?.kind !== 'IMAGE') return;
    expect(projection.content.media[0]?.state).toBe('MEDIA_READY');
    expect(projection.content.media[0]?.renderUrl).toBe(
      'private-media://localhost/01ARZ3NDEKTSV4RRFFQ69G5FAV',
    );
  });

  it.each(['bootstrap', 'reconcile'] as const)(
    'preserves private activation identity across same-session %s',
    async action => {
      installEventWindowStub();
      Object.assign(window, { __TAURI_INTERNALS__: {} });
      usePrivateMomentsStore.getState().activateActor('ptid:viewer', 5);
      const snapshot = (generation: string) => statusOk({
        actor_ptid: 'ptid:viewer',
        device_id: 'device-1',
        session_generation: generation,
        projections: [],
      });
      enqueue('social_private_moments_bootstrap', snapshot('9'));
      await usePrivateMomentsStore.getState().bootstrap(5);
      const activation = usePrivateMomentsStore.getState().scope;

      enqueue(
        action === 'bootstrap'
          ? 'social_private_moments_bootstrap' : 'social_private_moments_reconcile',
        snapshot('9'),
      );
      if (action === 'bootstrap') {
        await usePrivateMomentsStore.getState().bootstrap(5);
      } else {
        await usePrivateMomentsStore.getState().reconcile(['poll'], 'periodic', 5);
      }
      expect(usePrivateMomentsStore.getState().scope).toBe(activation);

      enqueue('social_private_moments_bootstrap', snapshot('10'));
      await usePrivateMomentsStore.getState().bootstrap(5);
      const advanced = usePrivateMomentsStore.getState().scope;
      expect(advanced).not.toBe(activation);
      expect(advanced.nativeSessionGeneration).toBe('10');

      usePrivateMomentsStore.getState().activateActor('ptid:viewer', 5);
      enqueue('social_private_moments_bootstrap', snapshot('10'));
      await usePrivateMomentsStore.getState().bootstrap(5);
      expect(usePrivateMomentsStore.getState().scope).toEqual(advanced);
      expect(usePrivateMomentsStore.getState().scope).not.toBe(advanced);
    },
  );

  it('retains the projection reference when a same-generation reconcile is unchanged', async () => {
    installEventWindowStub();
    Object.assign(window, { __TAURI_INTERNALS__: {} });
    usePrivateMomentsStore.getState().activateActor('ptid:viewer', 5);
    usePrivateMomentsStore.setState({
      postsById: {
        'post-private': {
          postId: 'post-private',
          contentId: 'content-private',
          generation: '8',
          authorPtid: 'ptid:author',
          audienceKind: 'FRIENDS',
          state: 'CONTENT_READY',
          mentions: [],
          reactions: [],
          reactionRevision: '0',
          reactionsHydrated: true,
          content: { kind: 'TEXT', text: 'stable body' },
        },
      },
    });
    const before = usePrivateMomentsStore.getState().postsById['post-private'];

    // A periodic reconcile re-emits a brand-new instance with identical content.
    enqueue('social_private_moments_bootstrap', statusOk({
      actor_ptid: 'ptid:viewer',
      device_id: 'device-1',
      session_generation: '9',
      projections: [{
        post_id: 'post-private',
        content_id: 'content-private',
        generation: '8',
        author_ptid: 'ptid:author',
        audience_kind: 'FRIENDS',
        state: 'CONTENT_READY',
        reactions_hydrated: true,
        reaction_revision: '0',
        content: { kind: 'TEXT', text: 'stable body' },
      }],
    }));

    await usePrivateMomentsStore.getState().bootstrap(5);

    // Unchanged shape must keep the same reference so memoized cards do not
    // repaint on a no-op periodic refresh.
    expect(usePrivateMomentsStore.getState().postsById['post-private']).toBe(before);

    // A real content change still produces a new reference and value.
    enqueue('social_private_moments_bootstrap', statusOk({
      actor_ptid: 'ptid:viewer',
      device_id: 'device-1',
      session_generation: '9',
      projections: [{
        post_id: 'post-private',
        content_id: 'content-private',
        generation: '8',
        author_ptid: 'ptid:author',
        audience_kind: 'FRIENDS',
        state: 'CONTENT_READY',
        reactions_hydrated: true,
        reaction_revision: '0',
        content: { kind: 'TEXT', text: 'edited body' },
      }],
    }));

    await usePrivateMomentsStore.getState().bootstrap(5);

    const after = usePrivateMomentsStore.getState().postsById['post-private'];
    expect(after).not.toBe(before);
    expect(after?.content).toMatchObject({ kind: 'TEXT', text: 'edited body' });
  });
});

describe('moments store: comments', () => {
  const publicPage = (id: string) => create(ListMomentCommentsResponseSchema, {
    comments: [{
      metadata: { commentId: id, contentId: id, postId: 'p1', author: { ptid: 'alice' } },
      body: { case: 'publicContent', value: { text: id } },
    }],
  });

  it('retains unchanged public rows and the acquired array during revalidation', async () => {
    vi.spyOn(socialApi, 'socialGetComments').mockImplementation(async () => publicPage('stable'));
    await useMomentsStore.getState().loadComments('p1', true);
    const before = useMomentsStore.getState().comments.p1;
    await useMomentsStore.getState().loadComments('p1', true);
    expect(useMomentsStore.getState().comments.p1).toBe(before);
    expect(useMomentsStore.getState().comments.p1[0]).toBe(before[0]);
  });

  it.each(['create', 'delete', 'like'] as const)(
    'keeps a confirmed %s when an earlier background read completes',
    async operation => {
      const oldComment = create(CommentSchema, {
        id: 'existing', postId: 'p1', content: 'existing', likesCount: 0n, isLiked: false,
      });
      useMomentsStore.setState({ comments: { p1: [oldComment] } });
      let release!: (page: ReturnType<typeof publicPage>) => void;
      vi.spyOn(socialApi, 'socialGetComments').mockImplementation(
        () => new Promise(resolve => { release = resolve; }),
      );
      vi.spyOn(socialApi, 'socialCreateComment').mockResolvedValue(create(CommentSchema, {
        id: 'new', postId: 'p1', content: 'new',
      }));
      vi.spyOn(socialApi, 'socialDeleteComment').mockResolvedValue(true);
      vi.spyOn(socialApi, 'socialSetCommentLike').mockResolvedValue({ isLiked: true, likesCount: 1n });
      const pendingRead = useMomentsStore.getState().loadComments('p1', true);
      await Promise.resolve();
      if (operation === 'create') await useMomentsStore.getState().createComment('p1', 'new');
      if (operation === 'delete') await useMomentsStore.getState().deleteComment('p1', 'existing');
      if (operation === 'like') await useMomentsStore.getState().setCommentLike('p1', 'existing', true);
      const confirmed = useMomentsStore.getState().comments.p1;
      release(publicPage('existing'));
      await pendingRead;
      expect(useMomentsStore.getState().comments.p1).toBe(confirmed);
      expect(useMomentsStore.getState().commentsLoading.p1).toBe(false);
    },
  );

  it('accepts authoritative removal from a read started after a confirmed mutation', async () => {
    vi.spyOn(socialApi, 'socialCreateComment').mockResolvedValue(create(CommentSchema, {
      id: 'new', postId: 'p1', content: 'new',
    }));
    await useMomentsStore.getState().createComment('p1', 'new');
    vi.spyOn(socialApi, 'socialGetComments').mockResolvedValue(create(ListMomentCommentsResponseSchema));
    await useMomentsStore.getState().loadComments('p1', true);
    expect(useMomentsStore.getState().comments.p1).toEqual([]);
  });

  it('retains acquired pagination outside a refreshed head and accepts head removals', async () => {
    const page = (ids: string[], nextCursor: string, hasMore: boolean) => create(
      ListMomentCommentsResponseSchema, {
        comments: ids.flatMap(id => publicPage(id).comments), nextCursor, hasMore,
      },
    );
    const list = vi.spyOn(socialApi, 'socialGetComments')
      .mockResolvedValueOnce(page(['head', 'removed'], 'tail-page', true))
      .mockResolvedValueOnce(page(['tail'], 'next-tail', true))
      .mockResolvedValueOnce(page(['new', 'head'], 'new-head-cursor', true));
    await useMomentsStore.getState().loadComments('p1', true);
    await useMomentsStore.getState().loadComments('p1');
    const tail = useMomentsStore.getState().comments.p1[2];
    await useMomentsStore.getState().loadComments('p1', true);
    expect(useMomentsStore.getState().comments.p1.map(comment => comment.id)).toEqual(['new', 'head', 'tail']);
    expect(useMomentsStore.getState().comments.p1[2]).toBe(tail);
    expect(useMomentsStore.getState().commentsCursor.p1).toBe('next-tail');
    list.mockResolvedValueOnce(page([], '', false));
    await useMomentsStore.getState().loadComments('p1', true);
    expect(useMomentsStore.getState().comments.p1).toEqual([]);
  });

  it('shares equivalent public read completion with reentrant subscribers', async () => {
    let release!: (value: ReturnType<typeof publicPage>) => void;
    const native = new Promise<ReturnType<typeof publicPage>>(resolve => { release = resolve; });
    const list = vi.spyOn(socialApi, 'socialGetComments').mockReturnValue(native);
    let joined: Promise<void> | undefined;
    const remove = useMomentsStore.subscribe(state => {
      if (state.commentsLoading.p1 && !joined) {
        remove();
        joined = state.loadComments(' p1 ', true, 'historical');
      }
    });
    const first = useMomentsStore.getState().loadComments('p1', true, 'historical');
    let completed = false;
    const second = useMomentsStore.getState().loadComments('p1', true, 'historical')
      .then(() => { completed = true; });
    await Promise.resolve();
    await Promise.resolve();
    expect(completed).toBe(false);
    release(publicPage('historical'));
    await Promise.all([first, second, joined]);
    expect(list).toHaveBeenCalledTimes(1);
    expect(useMomentsStore.getState().comments.p1[0].id).toBe('historical');
  });

  it('shares an equivalent public error and permits a new retry', async () => {
    const error = new Error('public read unavailable');
    const list = vi.spyOn(socialApi, 'socialGetComments').mockRejectedValueOnce(error)
      .mockResolvedValueOnce(publicPage('retry'));
    const first = useMomentsStore.getState().loadComments('p1', true);
    const second = useMomentsStore.getState().loadComments('p1', true);
    expect(await Promise.allSettled([first, second])).toEqual([
      { status: 'rejected', reason: error }, { status: 'rejected', reason: error },
    ]);
    await useMomentsStore.getState().loadComments('p1', true);
    expect(list).toHaveBeenCalledTimes(2);
    expect(useMomentsStore.getState().commentsLoading.p1).toBe(false);
  });

  it('retains the active public anchor for refreshes, clearing and fencing it on navigation', async () => {
    let release!: (value: ReturnType<typeof publicPage>) => void;
    const list = vi.spyOn(socialApi, 'socialGetComments')
      .mockResolvedValueOnce(publicPage('historical'))
      .mockImplementationOnce(() => new Promise(resolve => { release = resolve; }))
      .mockResolvedValueOnce(publicPage('default'));
    useMomentsNavigationStore.getState().setView({
      kind: 'detail', postId: 'p1', commentId: 'historical', from: 'feed',
    });
    await useMomentsStore.getState().loadComments('p1', true);
    const old = useMomentsStore.getState().loadComments('p1', true);
    await Promise.resolve();
    useMomentsNavigationStore.getState().setView({ kind: 'tab', tab: 'feed' });
    await useMomentsStore.getState().loadComments('p1', true);
    release(publicPage('obsolete'));
    await old;
    expect(list.mock.calls.map(call => call[3])).toEqual(['historical', 'historical', undefined]);
    expect(useMomentsStore.getState().comments.p1[0].id).toBe('default');
  });

  it('discards a superseded public anchor error and scope-reset completion', async () => {
    let reject!: (error: unknown) => void;
    const list = vi.spyOn(socialApi, 'socialGetComments')
      .mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail; }))
      .mockResolvedValueOnce(publicPage('anchor-b'));
    const old = useMomentsStore.getState().loadComments('p1', true, 'anchor-a');
    await Promise.resolve();
    await useMomentsStore.getState().loadComments('p1', true, 'anchor-b');
    reject(new Error('obsolete'));
    await old;
    expect(useMomentsStore.getState().comments.p1[0].id).toBe('anchor-b');
    let release!: (value: ReturnType<typeof publicPage>) => void;
    list.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    const scoped = useMomentsStore.getState().loadComments('p1', true);
    await Promise.resolve();
    useMomentsStore.getState().reset();
    release(publicPage('old-scope'));
    await scoped;
    expect(useMomentsStore.getState().comments).toEqual({});
  });

  it('executes a distinct historical anchor while pagination is pending and fences the old page', async () => {
    vi.spyOn(publicFeedNative, 'verifyPublicComments').mockImplementation(async (_postId, comments) => [...comments]);
    const reply = (commentId: string, nextCursor = '') => bytesOk(ListMomentCommentsResponseSchema, {
      comments: [{
        metadata: { commentId, contentId: commentId, postId: 'p1', author: { ptid: 'alice' } },
        body: { case: 'publicContent', value: { text: commentId } },
      }],
      nextCursor, hasMore: !!nextCursor,
    });
    enqueue('social_get_comments', reply('initial', 'next-1'));
    await useMomentsStore.getState().loadComments('p1', true);
    let releaseOld!: (value: unknown) => void;
    let releaseAnchor!: (value: unknown) => void;
    enqueue('social_get_comments', new Promise(resolve => { releaseOld = resolve; }));
    enqueue('social_get_comments', new Promise(resolve => { releaseAnchor = resolve; }));
    const old = useMomentsStore.getState().loadComments('p1');
    await Promise.resolve();
    let completed = false;
    const anchor = useMomentsStore.getState().loadComments('p1', true, 'historical')
      .then(() => { completed = true; });
    await Promise.resolve();
    await Promise.resolve();
    const completedBeforeNative = completed;
    releaseOld(reply('obsolete', 'next-2'));
    await old;
    const loadingAfterOld = useMomentsStore.getState().commentsLoading['p1'];
    releaseAnchor(reply('historical'));
    await anchor;

    expect(completedBeforeNative).toBe(false);
    expect(loadingAfterOld).toBe(true);
    expect(useMomentsStore.getState().comments['p1'].map(row => row.id)).toEqual(['historical']);
    expect(invokeMock.mock.calls.filter(([cmd]) => cmd === 'social_get_comments')).toHaveLength(3);
  });

  it('returns a stable empty comments fallback for missing post threads', () => {
    const state = useMomentsStore.getState();

    expect(selectMomentComments(state, 'missing')).toBe(selectMomentComments(state, 'missing'));
    expect(selectMomentComments(state, 'missing')).toBe(selectMomentComments(state, 'other-missing'));
  });

  it('restores only the newest revision for a reused private Comment draft ID', async () => {
    installEventWindowStub();
    Object.assign(window, { __TAURI_INTERNALS__: {} });
    usePrivateCommentsStore.getState().activateActor('ptid:viewer', 12);
    enqueue('social_private_comments_bootstrap', statusOk({
      actor_ptid: 'ptid:viewer',
      device_id: 'device-1',
      session_generation: '9',
      drafts: [
        {
          draft_id: 'draft-reused',
          draft_revision: 2,
          post_id: 'private-post',
          reply_to_comment_id: '',
          text: 'newest text',
          state: 'COMMENT_RATE_LIMITED',
          retry_after_seconds: 15,
        },
        {
          draft_id: 'draft-reused',
          draft_revision: 1,
          post_id: 'private-post',
          reply_to_comment_id: '',
          text: 'stale text',
          state: 'COMMENT_FAILED',
        },
      ],
      comments: [],
    }));

    await usePrivateCommentsStore.getState().bootstrap(12);

    expect(selectPrivateCommentDraft(
      usePrivateCommentsStore.getState(),
      'private-post',
    )).toMatchObject({
      draftId: 'draft-reused',
      draftRevision: 2,
      text: 'newest text',
      state: 'COMMENT_RATE_LIMITED',
      retryAfterSeconds: 15,
    });
  });

  it('does not let a late bootstrap overwrite a newer local private Comment state', async () => {
    installEventWindowStub();
    Object.assign(window, { __TAURI_INTERNALS__: {} });
    const draftId = '00000000-0000-4000-8000-000000000005';
    const mentions = [{
      actorPtid: 'ptid:bob',
      offset: 0,
      length: 5,
      display: 'newer',
    }];
    vi.stubGlobal('crypto', { randomUUID: () => draftId });
    let resolveBootstrap: ((value: ReturnType<typeof statusOk>) => void) | undefined;
    const bootstrapResponse = new Promise<ReturnType<typeof statusOk>>((resolve) => {
      resolveBootstrap = resolve;
    });
    usePrivateCommentsStore.getState().activateActor('ptid:viewer', 16);
    enqueue('social_private_comments_bootstrap', bootstrapResponse);
    const pendingBootstrap = usePrivateCommentsStore.getState().bootstrap(16);
    await vi.waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith(
        'social_private_comments_bootstrap',
        expect.anything(),
      );
    });
    enqueue('social_private_comment_stage', statusOk({
      draft_id: draftId,
      draft_revision: 1,
      post_id: 'private-post',
      reply_to_comment_id: '',
      text: 'newer local text',
      mentions: [{
        actor_ptid: 'ptid:bob',
        offset: 0,
        length: 5,
        display: 'newer',
      }],
      state: 'COMMENT_EDITING',
    }));
    enqueue('social_private_comment_prepare', statusOk({
      draft_id: draftId,
      draft_revision: 1,
      post_id: 'private-post',
      reply_to_comment_id: '',
      text: 'newer local text',
      mentions: [{
        actor_ptid: 'ptid:bob',
        offset: 0,
        length: 5,
        display: 'newer',
      }],
      state: 'COMMENT_SUBMITTING',
      publication_state: 'PENDING_PUBLICATION',
    }));
    enqueue('social_private_comment_submit', statusOk({
      draft: {
        draft_id: draftId,
        draft_revision: 1,
        post_id: 'private-post',
        reply_to_comment_id: '',
        text: '',
        state: 'COMMENT_POSTED',
        comment_id: 'private-comment',
        publication_state: 'PUBLISHED',
      },
      comment: {
        comment_id: 'private-comment',
        content_id: 'private-comment',
        generation: '1',
        post_id: 'private-post',
        reply_to_comment_id: '',
        author_ptid: 'ptid:viewer',
        state: 'COMMENT_POSTED',
        text: 'newer local text',
        mentions: [{
          actor_ptid: 'ptid:bob',
          offset: 0,
          length: 5,
          display: 'newer',
        }],
        reactions_count: 0,
        replies_count: 0,
      },
    }));

    await usePrivateCommentsStore.getState().submitComment(
      'private-post',
      'newer local text',
      undefined,
      mentions,
    );
    expect(invokeMock).toHaveBeenCalledWith(
      'social_private_comment_stage',
      {
        input: expect.objectContaining({
          mentions: [{
            actor_ptid: 'ptid:bob',
            offset: 0,
            length: 5,
            display: 'newer',
          }],
        }),
      },
    );
    resolveBootstrap?.(statusOk({
      actor_ptid: 'ptid:viewer',
      device_id: 'device-1',
      session_generation: '10',
      drafts: [{
        draft_id: 'stale-bootstrap-draft',
        draft_revision: 4,
        post_id: 'private-post',
        reply_to_comment_id: '',
        text: 'stale bootstrap plaintext',
        state: 'COMMENT_EDITING',
      }],
      comments: [],
    }));
    await pendingBootstrap;

    expect(selectPrivateCommentDraft(
      usePrivateCommentsStore.getState(),
      'private-post',
    )).toBeUndefined();
    expect(usePrivateCommentsStore.getState().draftsById[draftId]).toMatchObject({
      state: 'COMMENT_POSTED',
      text: '',
      publicationState: 'PUBLISHED',
    });
    expect(
      usePrivateCommentsStore.getState().threadsByPost['private-post']?.comments[0]?.mentions,
    ).toEqual(mentions);
    expect(
      usePrivateCommentsStore.getState().activeDraftByPost['private-post'],
    ).toBeUndefined();
  });

  it('paginates via per-post cursor', async () => {
    vi.spyOn(publicFeedNative, 'verifyPublicComments').mockImplementation(async (_postId, comments) => [...comments]);
    enqueueMatch(
      (cmd, args) => cmd === 'social_get_comments'
        && (args as { input?: { limit?: number } })?.input?.limit === 20,
      bytesOk(ListMomentCommentsResponseSchema, {
        comments: [{
          metadata: {
            commentId: 'c1',
            contentId: 'c1',
            postId: 'p1',
            author: { ptid: 'ptid:a', acct: 'a@example.com' },
          },
          body: { case: 'publicContent', value: { text: 'a' } },
        }],
        nextCursor: 'cc1',
        hasMore: true,
      }),
    );
    enqueueMatch(
      (cmd, args) => cmd === 'social_get_comments'
        && (args as { input?: { cursor?: string; limit?: number } })?.input?.cursor === 'cc1'
        && (args as { input?: { cursor?: string; limit?: number } })?.input?.limit === 20,
      bytesOk(ListMomentCommentsResponseSchema, {
        comments: [
          {
            metadata: {
              commentId: 'c1',
              contentId: 'c1',
              postId: 'p1',
              author: { ptid: 'ptid:a', acct: 'a@example.com' },
            },
            body: { case: 'publicContent', value: { text: 'a' } },
          },
          {
            metadata: {
              commentId: 'c2',
              contentId: 'c2',
              postId: 'p1',
              author: { ptid: 'ptid:b', acct: 'b@example.com' },
            },
            body: { case: 'publicContent', value: { text: 'b' } },
          },
        ],
        nextCursor: '',
        hasMore: false,
      }),
    );

    await useMomentsStore.getState().loadComments('p1');
    await useMomentsStore.getState().loadComments('p1');

    expect(useMomentsStore.getState().comments['p1']?.map((c) => c.id)).toEqual([
      'c1',
      'c2',
    ]);
    expect(useMomentsStore.getState().commentsHasMore['p1']).toBe(false);
  });

  it('decrypts private Comment pages through Native and keeps projections separate', async () => {
    installEventWindowStub();
    Object.assign(window, { __TAURI_INTERNALS__: {} });
    usePrivateCommentsStore.getState().activateActor('ptid:viewer', 12);
    enqueue('social_private_comments_list', statusOk({
      post_id: 'private-post',
      comments: [{
        comment_id: 'private-comment',
        content_id: 'private-comment',
        generation: '3',
        post_id: 'private-post',
        reply_to_comment_id: '',
        author_ptid: 'ptid:author',
        author_acct: 'author@example.com',
        state: 'COMMENT_POSTED',
        text: 'verified plaintext',
        reactions_count: 2,
        replies_count: 0,
      }],
      next_cursor: 'private-cursor',
      has_more: true,
    }));

    await usePrivateCommentsStore.getState().loadComments('private-post', true);

    const thread = selectPrivateCommentThread(
      usePrivateCommentsStore.getState(),
      'private-post',
    );
    expect(thread.comments).toEqual([
      expect.objectContaining({
        commentId: 'private-comment',
        text: 'verified plaintext',
        state: 'COMMENT_POSTED',
      }),
    ]);
    expect(thread.nextCursor).toBe('private-cursor');
    expect(thread.hasMore).toBe(true);
  });

  it('keeps the private comment thread reference stable across an unchanged refresh', async () => {
    installEventWindowStub();
    Object.assign(window, { __TAURI_INTERNALS__: {} });
    usePrivateCommentsStore.getState().activateActor('ptid:viewer', 13);
    const page = (text: string) => statusOk({
      post_id: 'private-post',
      comments: [{
        comment_id: 'private-comment',
        content_id: 'private-comment',
        generation: '3',
        post_id: 'private-post',
        reply_to_comment_id: '',
        author_ptid: 'ptid:author',
        author_acct: 'author@example.com',
        state: 'COMMENT_POSTED',
        text,
        reactions_count: 0,
        reaction_revision: '0',
        replies_count: 0,
      }],
      next_cursor: 'private-cursor',
      has_more: false,
    });

    enqueue('social_private_comments_list', page('stable comment'));
    await usePrivateCommentsStore.getState().loadComments('private-post', true);
    const threadBefore = selectPrivateCommentThread(
      usePrivateCommentsStore.getState(),
      'private-post',
    );
    const commentBefore = threadBefore.comments[0];

    // A periodic reconcile re-emits an identical page as fresh objects.
    enqueue('social_private_comments_list', page('stable comment'));
    await usePrivateCommentsStore.getState().loadComments('private-post', true);
    const threadAfter = selectPrivateCommentThread(
      usePrivateCommentsStore.getState(),
      'private-post',
    );

    expect(threadAfter).toBe(threadBefore);
    expect(threadAfter.comments[0]).toBe(commentBefore);

    // A genuine text change still produces new references.
    enqueue('social_private_comments_list', page('edited comment'));
    await usePrivateCommentsStore.getState().loadComments('private-post', true);
    const threadChanged = selectPrivateCommentThread(
      usePrivateCommentsStore.getState(),
      'private-post',
    );
    expect(threadChanged).not.toBe(threadBefore);
    expect(threadChanged.comments[0]).not.toBe(commentBefore);
    expect(threadChanged.comments[0]?.text).toBe('edited comment');
  });

  it('retains a rate-limited private draft and retries the same Native identity', async () => {
    installEventWindowStub();
    Object.assign(window, { __TAURI_INTERNALS__: {} });
    const draftId = '00000000-0000-4000-8000-000000000001';
    vi.stubGlobal('crypto', { randomUUID: () => draftId });
    usePrivateCommentsStore.getState().activateActor('ptid:viewer', 13);
    enqueue('social_private_comment_stage', statusOk({
      draft_id: draftId,
      draft_revision: 1,
      post_id: 'private-post',
      reply_to_comment_id: '',
      text: 'keep this text',
      state: 'COMMENT_EDITING',
    }));
    enqueue('social_private_comment_prepare', statusOk({
      draft_id: draftId,
      draft_revision: 1,
      post_id: 'private-post',
      reply_to_comment_id: '',
      text: 'keep this text',
      state: 'COMMENT_SUBMITTING',
    }));
    enqueue('social_private_comment_submit', {
      ok: false,
      error: {
        code: 'INVALID_ARGUMENT',
        message: 'rate limited',
        details: {
          state: 'COMMENT_RATE_LIMITED',
          native_error_code: 'COMMENT_RATE_LIMITED',
          retry_after_seconds: 9,
          retry_not_before_unix_ms: 20_000,
        },
      },
    });
    vi.spyOn(Date, 'now').mockReturnValue(10_000);

    await expect(
      usePrivateCommentsStore.getState().submitComment(
        'private-post',
        'keep this text',
      ),
    ).rejects.toThrow('rate limited');

    const retained = selectPrivateCommentDraft(
      usePrivateCommentsStore.getState(),
      'private-post',
    );
    expect(retained).toMatchObject({
      draftId,
      draftRevision: 1,
      text: 'keep this text',
      state: 'COMMENT_RATE_LIMITED',
      retryAfterSeconds: 9,
      retryNotBeforeUnixMs: 20_000,
    });

    const callsBeforeEarlyRetry = invokeMock.mock.calls.length;
    await expect(
      usePrivateCommentsStore.getState().retryComment('private-post'),
    ).rejects.toThrow('COMMENT_RATE_LIMITED');
    expect(invokeMock.mock.calls).toHaveLength(callsBeforeEarlyRetry);
    vi.mocked(Date.now).mockReturnValue(20_000);
    enqueueMatch(
      (cmd, args) => {
        const input = (args as {
          input?: { draft_id?: string; draft_revision?: number };
        })?.input;
        return cmd === 'social_private_comment_prepare'
          && input?.draft_id === draftId
          && input?.draft_revision === 1;
      },
      statusOk({
        draft_id: draftId,
        draft_revision: 1,
        post_id: 'private-post',
        reply_to_comment_id: '',
        text: 'keep this text',
        state: 'COMMENT_RATE_LIMITED',
        error_code: 'COMMENT_RATE_LIMITED',
        retry_after_seconds: 9,
        retry_not_before_unix_ms: 20_000,
      }),
    );
    enqueueMatch(
      (cmd, args) => {
        const input = (args as {
          input?: { draft_id?: string; draft_revision?: number };
        })?.input;
        return cmd === 'social_private_comment_submit'
          && input?.draft_id === draftId
          && input?.draft_revision === 1;
      },
      statusOk({
        draft: {
          draft_id: draftId,
          draft_revision: 1,
          post_id: 'private-post',
          reply_to_comment_id: '',
          text: '',
          state: 'COMMENT_POSTED',
          comment_id: 'private-comment',
        },
        comment: {
          comment_id: 'private-comment',
          content_id: 'private-comment',
          generation: '1',
          post_id: 'private-post',
          reply_to_comment_id: '',
          author_ptid: 'ptid:viewer',
          state: 'COMMENT_POSTED',
          text: 'keep this text',
          reactions_count: 0,
          replies_count: 0,
        },
      }),
    );

    await usePrivateCommentsStore.getState().retryComment('private-post');

    expect(selectPrivateCommentDraft(
      usePrivateCommentsStore.getState(),
      'private-post',
    )).toBeUndefined();
    expect(
      selectPrivateCommentThread(
        usePrivateCommentsStore.getState(),
        'private-post',
      ).comments[0]?.text,
    ).toBe('keep this text');
  });

  it('reconciles a committed private Comment without plaintext or republication', async () => {
    installEventWindowStub();
    Object.assign(window, { __TAURI_INTERNALS__: {} });
    const draftId = '00000000-0000-4000-8000-000000000003';
    usePrivateCommentsStore.getState().activateActor('ptid:viewer', 14);
    enqueue('social_private_comments_bootstrap', statusOk({
      actor_ptid: 'ptid:viewer',
      device_id: 'device-1',
      session_generation: '10',
      drafts: [{
        draft_id: draftId,
        draft_revision: 4,
        post_id: 'private-post',
        reply_to_comment_id: '',
        text: '',
        state: 'COMMENT_FAILED',
        comment_id: 'private-comment',
        error_code: 'COMMENT_READBACK_PENDING',
        retry_after_seconds: 10,
        retry_not_before_unix_ms: 20_000,
        publication_state: 'COMMITTED_PENDING_READBACK',
      }],
      comments: [],
    }));
    vi.spyOn(Date, 'now').mockReturnValue(10_000);
    await usePrivateCommentsStore.getState().bootstrap(14);

    expect(selectPrivateCommentDraft(
      usePrivateCommentsStore.getState(),
      'private-post',
    )).toMatchObject({
      draftId,
      draftRevision: 4,
      text: '',
      state: 'COMMENT_FAILED',
      retryNotBeforeUnixMs: 20_000,
      publicationState: 'COMMITTED_PENDING_READBACK',
    });

    const callsBeforeEarlyReadback = invokeMock.mock.calls.length;
    await expect(
      usePrivateCommentsStore.getState().retryComment('private-post'),
    ).rejects.toThrow('COMMENT_RATE_LIMITED');
    expect(invokeMock.mock.calls).toHaveLength(callsBeforeEarlyReadback);
    vi.mocked(Date.now).mockReturnValue(20_000);
    enqueueMatch(
      (cmd, args) => {
        const input = (args as {
          input?: { draft_id?: string; draft_revision?: number };
        })?.input;
        return cmd === 'social_private_comment_submit'
          && input?.draft_id === draftId
          && input?.draft_revision === 4;
      },
      statusOk({
        draft: {
          draft_id: draftId,
          draft_revision: 4,
          post_id: 'private-post',
          reply_to_comment_id: '',
          text: '',
          state: 'COMMENT_POSTED',
          comment_id: 'private-comment',
          publication_state: 'PUBLISHED',
        },
        comment: {
          comment_id: 'private-comment',
          content_id: 'private-comment',
          generation: '1',
          post_id: 'private-post',
          reply_to_comment_id: '',
          author_ptid: 'ptid:viewer',
          state: 'COMMENT_POSTED',
          text: 'already committed',
          reactions_count: 0,
          replies_count: 0,
        },
      }),
    );

    await usePrivateCommentsStore.getState().retryComment('private-post');

    const publicationCommands = invokeMock.mock.calls
      .map(([command]) => command)
      .filter((command) => [
        'social_private_comment_stage',
        'social_private_comment_prepare',
        'social_private_comment_submit',
      ].includes(command));
    expect(publicationCommands).toEqual(['social_private_comment_submit']);
    expect(selectPrivateCommentDraft(
      usePrivateCommentsStore.getState(),
      'private-post',
    )).toBeUndefined();
    expect(
      selectPrivateCommentThread(
        usePrivateCommentsStore.getState(),
        'private-post',
      ).comments[0]?.text,
    ).toBe('already committed');
  });

  it('blocks private Comment retry after the parent becomes unavailable', async () => {
    installEventWindowStub();
    Object.assign(window, { __TAURI_INTERNALS__: {} });
    const draftId = '00000000-0000-4000-8000-000000000006';
    usePrivateCommentsStore.getState().activateActor('ptid:viewer', 17);
    enqueue('social_private_comments_bootstrap', statusOk({
      actor_ptid: 'ptid:viewer',
      device_id: 'device-1',
      session_generation: '11',
      drafts: [{
        draft_id: draftId,
        draft_revision: 1,
        post_id: 'private-post',
        reply_to_comment_id: '',
        text: 'retained text',
        state: 'COMMENT_FAILED',
        error_code: 'COMMENT_SUBMIT_FAILED',
        publication_state: 'PENDING_PUBLICATION',
      }],
      comments: [],
    }));
    await usePrivateCommentsStore.getState().bootstrap(17);
    let resolveList: ((value: ReturnType<typeof statusOk>) => void) | undefined;
    const listResponse = new Promise<ReturnType<typeof statusOk>>((resolve) => {
      resolveList = resolve;
    });
    enqueue('social_private_comments_list', listResponse);
    const pendingList = usePrivateCommentsStore.getState().loadComments(
      'private-post',
      true,
    );
    await vi.waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith(
        'social_private_comments_list',
        expect.anything(),
      );
    });
    usePrivateCommentsStore.getState().markParentUnavailable(
      'private-post',
      'COMMENT_PARENT_UNAVAILABLE',
    );
    resolveList?.(statusOk({
      post_id: 'private-post',
      comments: [{
        comment_id: 'stale-comment',
        content_id: 'stale-comment',
        generation: '1',
        post_id: 'private-post',
        reply_to_comment_id: '',
        author_ptid: 'ptid:viewer',
        state: 'COMMENT_POSTED',
        text: 'stale list result',
        reactions_count: 0,
        replies_count: 0,
      }],
      next_cursor: '',
      has_more: false,
    }));
    await pendingList;

    const callsBeforeRetry = invokeMock.mock.calls.length;
    await expect(
      usePrivateCommentsStore.getState().retryComment('private-post'),
    ).rejects.toThrow('COMMENT_PARENT_UNAVAILABLE');
    expect(invokeMock.mock.calls).toHaveLength(callsBeforeRetry);
    expect(selectPrivateCommentThread(
      usePrivateCommentsStore.getState(),
      'private-post',
    )).toMatchObject({
      comments: [],
      state: 'COMMENT_PARENT_UNAVAILABLE',
      errorCode: 'COMMENT_PARENT_UNAVAILABLE',
    });
  });

  it('preserves parent-unavailable after a late private Comment list failure', async () => {
    installEventWindowStub();
    Object.assign(window, { __TAURI_INTERNALS__: {} });
    usePrivateCommentsStore.getState().activateActor('ptid:viewer', 18);
    let rejectList: ((reason: Error) => void) | undefined;
    const listResponse = new Promise<never>((_resolve, reject) => {
      rejectList = reject;
    });
    enqueue('social_private_comments_list', listResponse);
    const pendingList = usePrivateCommentsStore.getState().loadComments(
      'private-post',
      true,
    );
    await vi.waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith(
        'social_private_comments_list',
        expect.anything(),
      );
    });
    usePrivateCommentsStore.getState().markParentUnavailable(
      'private-post',
      'COMMENT_PARENT_UNAVAILABLE',
    );
    rejectList?.(new Error('late list failure'));

    await expect(pendingList).resolves.toBeUndefined();
    expect(selectPrivateCommentThread(
      usePrivateCommentsStore.getState(),
      'private-post',
    )).toMatchObject({
      comments: [],
      loading: false,
      state: 'COMMENT_PARENT_UNAVAILABLE',
      errorCode: 'COMMENT_PARENT_UNAVAILABLE',
    });
  });

  it('rejects a concurrent private Comment revision before another Native call', async () => {
    installEventWindowStub();
    Object.assign(window, { __TAURI_INTERNALS__: {} });
    const draftId = '00000000-0000-4000-8000-000000000004';
    vi.stubGlobal('crypto', { randomUUID: () => draftId });
    let resolveStage: ((value: ReturnType<typeof statusOk>) => void) | undefined;
    const stageResponse = new Promise<ReturnType<typeof statusOk>>((resolve) => {
      resolveStage = resolve;
    });
    usePrivateCommentsStore.getState().activateActor('ptid:viewer', 15);
    enqueue('social_private_comment_stage', stageResponse);
    enqueue('social_private_comment_prepare', statusOk({
      draft_id: draftId,
      draft_revision: 1,
      post_id: 'private-post',
      reply_to_comment_id: '',
      text: 'one submission',
      state: 'COMMENT_SUBMITTING',
    }));
    enqueue('social_private_comment_submit', statusOk({
      draft: {
        draft_id: draftId,
        draft_revision: 1,
        post_id: 'private-post',
        reply_to_comment_id: '',
        text: '',
        state: 'COMMENT_POSTED',
        comment_id: 'private-comment',
      },
      comment: {
        comment_id: 'private-comment',
        content_id: 'private-comment',
        generation: '1',
        post_id: 'private-post',
        reply_to_comment_id: '',
        author_ptid: 'ptid:viewer',
        state: 'COMMENT_POSTED',
        text: 'one submission',
        reactions_count: 0,
        replies_count: 0,
      },
    }));

    const pendingSubmit = usePrivateCommentsStore.getState().submitComment(
      'private-post',
      'one submission',
    );
    await vi.waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith(
        'social_private_comment_stage',
        expect.anything(),
      );
    });
    const callsBeforeConcurrentSubmit = invokeMock.mock.calls.length;
    await expect(
      usePrivateCommentsStore.getState().submitComment(
        'private-post',
        'one submission',
      ),
    ).rejects.toThrow('COMMENT_BUSY');
    expect(invokeMock.mock.calls).toHaveLength(callsBeforeConcurrentSubmit);

    resolveStage?.(statusOk({
      draft_id: draftId,
      draft_revision: 1,
      post_id: 'private-post',
      reply_to_comment_id: '',
      text: 'one submission',
      state: 'COMMENT_EDITING',
    }));
    await pendingSubmit;
  });

  it('drops a stale private Comment prepare before submit after actor switch', async () => {
    installEventWindowStub();
    Object.assign(window, { __TAURI_INTERNALS__: {} });
    const draftId = '00000000-0000-4000-8000-000000000002';
    vi.stubGlobal('crypto', { randomUUID: () => draftId });
    let resolvePrepare: ((value: ReturnType<typeof statusOk>) => void) | undefined;
    const prepareResponse = new Promise<ReturnType<typeof statusOk>>((resolve) => {
      resolvePrepare = resolve;
    });
    usePrivateCommentsStore.getState().activateActor('ptid:alice', 21);
    enqueue('social_private_comment_stage', statusOk({
      draft_id: draftId,
      draft_revision: 1,
      post_id: 'private-post',
      reply_to_comment_id: '',
      text: 'alice plaintext',
      state: 'COMMENT_EDITING',
    }));
    enqueue('social_private_comment_prepare', prepareResponse);

    const pendingSubmit = usePrivateCommentsStore.getState().submitComment(
      'private-post',
      'alice plaintext',
    );
    await vi.waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith(
        'social_private_comment_prepare',
        expect.anything(),
      );
    });
    usePrivateCommentsStore.getState().activateActor('ptid:bob', 22);
    resolvePrepare?.(statusOk({
      draft_id: draftId,
      draft_revision: 1,
      post_id: 'private-post',
      reply_to_comment_id: '',
      text: 'alice plaintext',
      state: 'COMMENT_SUBMITTING',
    }));
    await pendingSubmit;

    expect(invokeMock).not.toHaveBeenCalledWith(
      'social_private_comment_submit',
      expect.anything(),
    );
    expect(usePrivateCommentsStore.getState().scope.actorPtid).toBe('ptid:bob');
    expect(usePrivateCommentsStore.getState().draftsById).toEqual({});
  });

  it('adds a confirmed signed comment to the thread and its count', async () => {
    enqueue('social_get_timeline',
      bytesOk(GetTimelineResponseSchema, {
        posts: [
          {
            id: 'p1',
            authorPtid: 'a',
            type: PostType.TEXT,
            stats: { commentsCount: 0n, likesCount: 0n, repostsCount: 0n, viewsCount: 0n },
          },
        ],
        nextCursor: '',
        hasMore: false,
      }),
    );
    const submit = vi.spyOn(socialApi, 'socialCreateComment').mockResolvedValue(create(CommentSchema, {
      id: 'cNEW', postId: 'p1', content: 'hello',
    }));

    await useMomentsStore.getState().loadFeed('home');
    await useMomentsStore.getState().createComment('p1', 'hello');
    expect(submit).toHaveBeenCalledWith('p1', 'hello', undefined, [], undefined);

    expect(useMomentsStore.getState().postsById['p1']?.stats?.commentsCount).toBe(1n);
    expect(useMomentsStore.getState().comments['p1']?.[0]?.id).toBe('cNEW');
  });
});

describe('moments store: reactions', () => {
  it('replaces the reaction list with the verified adapter projection', async () => {
    const react = vi.spyOn(socialApi, 'socialReact').mockResolvedValue(create(ReactToPostResponseSchema, {
        success: true,
        reactions: [
          { kind: ReactionKind.REACTION_LIKE, count: 1n, reactedByViewer: true },
        ],
      }));

    await useMomentsStore.getState().reactToPost('p1', ReactionKind.REACTION_LIKE);
    expect(react).toHaveBeenCalledWith('p1', ReactionKind.REACTION_LIKE, expect.any(String));

    expect(useMomentsStore.getState().reactions['p1']?.length).toBe(1);
    expect(useMomentsStore.getState().reactions['p1']?.[0]?.kind).toBe(
      ReactionKind.REACTION_LIKE,
    );
  });

  it('routes a private Reaction through Native before the Moment shell hydrates', async () => {
    installEventWindowStub();
    Object.assign(window, { __TAURI_INTERNALS__: {} });
    usePrivateMomentsStore.getState().activateActor('ptid:viewer', 31);
    usePrivateMomentsStore.setState({
      postsById: {
        'private-reaction-post': {
          postId: 'private-reaction-post',
          contentId: 'private-reaction-post',
          generation: '1',
          authorPtid: 'ptid:author',
          audienceKind: 'FRIENDS',
          state: 'CONTENT_READY',
          mentions: [],
          reactions: [],
          reactionRevision: '1',
          reactionsHydrated: true,
          content: { kind: 'TEXT', text: 'private' },
        },
      },
    });
    enqueue('social_private_react', statusOk({
      command: {
        command_id: 'reaction-v1-1',
        post_id: 'private-reaction-post',
        kind: ReactionKind.REACTION_LIKE,
        operation: 'REACT',
        state: 'REACTION_COMMITTED',
        attempt_count: 1,
        projection_revision: '2',
      },
      reactions: [{
        kind: ReactionKind.REACTION_LIKE,
        count: '1',
        reacted_by_viewer: true,
      }],
      projection_revision: '2',
      exact_replay: false,
    }));

    await useMomentsStore
      .getState()
      .reactToPost('private-reaction-post', ReactionKind.REACTION_LIKE);

    expect(invokeMock).toHaveBeenCalledWith(
      'social_private_react',
      expect.objectContaining({
        input: expect.objectContaining({
          post_id: 'private-reaction-post',
          kind: ReactionKind.REACTION_LIKE,
        }),
      }),
    );
    expect(invokeMock).not.toHaveBeenCalledWith(
      'social_react',
      expect.anything(),
    );
    expect(
      useMomentsStore.getState().reactions['private-reaction-post']?.[0],
    ).toMatchObject({
      count: 1n,
      reactedByViewer: true,
    });
  });

  it('recovers an existing durable private Reaction before creating another command', async () => {
    installEventWindowStub();
    Object.assign(window, { __TAURI_INTERNALS__: {} });
    usePrivateMomentsStore.getState().activateActor('ptid:viewer', 36);
    usePrivateMomentsStore.setState({
      postsById: {
        'private-pending-post': {
          postId: 'private-pending-post',
          contentId: 'private-pending-post',
          generation: '1',
          authorPtid: 'ptid:author',
          audienceKind: 'FRIENDS',
          state: 'CONTENT_READY',
          mentions: [],
          reactions: [],
          reactionRevision: '1',
          reactionsHydrated: true,
          content: { kind: 'TEXT', text: 'private' },
        },
      },
    });
    useMomentsStore.setState({
      postsById: {
        'private-pending-post': create(PostSchema, {
          id: 'private-pending-post',
          audience: create(AudienceSchema, { kind: Audience_Kind.FRIENDS }),
        }),
      },
    });
    enqueue('social_private_react', {
      ok: false,
      error: {
        code: 'CONFLICT',
        message: 'secure content Reaction command is already pending',
        details: {
          state: 'REACTION_PENDING',
          native_error_code: 'REACTION_COMMAND_PENDING',
          retryable: true,
        },
      },
    });
    enqueue('social_private_moments_bootstrap', statusOk({
      actor_ptid: 'ptid:viewer',
      device_id: 'device-1',
      session_generation: '9',
      projections: [{
        post_id: 'private-pending-post',
        content_id: 'private-pending-post',
        generation: '1',
        author_ptid: 'ptid:author',
        audience_kind: 'FRIENDS',
        state: 'CONTENT_READY',
        reactions: [],
        reaction_revision: '1',
        reactions_hydrated: true,
        content: { kind: 'TEXT', text: 'private' },
      }],
      reaction_commands: [{
        command_id: 'reaction-v1-existing',
        post_id: 'private-pending-post',
        kind: ReactionKind.REACTION_LOVE,
        operation: 'REACT',
        state: 'REACTION_PENDING',
        attempt_count: 1,
        projection_revision: '1',
      }],
    }));
    enqueue('social_private_reaction_retry', statusOk({
      command: {
        command_id: 'reaction-v1-existing',
        post_id: 'private-pending-post',
        kind: ReactionKind.REACTION_LOVE,
        operation: 'REACT',
        state: 'REACTION_COMMITTED',
        attempt_count: 2,
        projection_revision: '2',
      },
      reactions: [{
        kind: ReactionKind.REACTION_LOVE,
        count: '1',
        reacted_by_viewer: true,
      }],
      projection_revision: '2',
      exact_replay: true,
    }));

    await useMomentsStore
      .getState()
      .reactToPost('private-pending-post', ReactionKind.REACTION_LOVE);

    expect(invokeMock).toHaveBeenCalledWith(
      'social_private_moments_bootstrap',
      expect.anything(),
    );
    expect(invokeMock).toHaveBeenCalledWith(
      'social_private_reaction_retry',
      expect.objectContaining({
        input: expect.objectContaining({
          command_id: 'reaction-v1-existing',
        }),
      }),
    );
    expect(
      useMomentsStore.getState().reactions['private-pending-post']?.[0],
    ).toMatchObject({
      count: 1n,
      reactedByViewer: true,
    });
    expect(
      usePrivateMomentsStore.getState().reactionCommands[privateReactionTargetKey('private-pending-post', '', ReactionKind.REACTION_LOVE)],
    ).toBeUndefined();
  });

  it('preserves known reactions until the private projection is hydrated', () => {
    usePrivateMomentsStore.getState().activateActor('ptid:viewer', 34);
    useMomentsStore.setState({
      postsById: {
        'private-unhydrated-post': create(PostSchema, {
          id: 'private-unhydrated-post',
          audience: create(AudienceSchema, { kind: Audience_Kind.FRIENDS }),
          reactions: [{
            kind: ReactionKind.REACTION_LOVE,
            count: 2n,
            reactedByViewer: true,
          }],
        }),
      },
      reactions: {
        'private-unhydrated-post': [create(ReactionSummarySchema, {
          kind: ReactionKind.REACTION_LOVE,
          count: 2n,
          reactedByViewer: true,
        })],
      },
    });

    useMomentsStore.getState().hydratePrivateMoments([{
      postId: 'private-unhydrated-post',
      contentId: 'private-unhydrated-post',
      generation: '1',
      authorPtid: 'ptid:author',
      audienceKind: 'FRIENDS',
      state: 'CONTENT_READY',
      mentions: [],
      reactions: [],
      reactionRevision: '0',
      reactionsHydrated: false,
      content: { kind: 'TEXT', text: 'private' },
    }]);

    expect(
      useMomentsStore.getState().reactions['private-unhydrated-post']?.[0],
    ).toMatchObject({
      kind: ReactionKind.REACTION_LOVE,
      count: 2n,
      reactedByViewer: true,
    });
    expect(
      useMomentsStore.getState().postsById['private-unhydrated-post']?.reactions[0],
    ).toMatchObject({
      kind: ReactionKind.REACTION_LOVE,
      count: 2n,
      reactedByViewer: true,
    });
  });

  it('retains private cards and timeline references across unchanged reconciliation', () => {
    usePrivateMomentsStore.getState().activateActor('ptid:viewer', 34);
    const wire = {
      post_id: 'private-stable',
      content_id: 'private-stable',
      generation: '1',
      author_ptid: 'ptid:author',
      audience_kind: 'FRIENDS',
      state: 'CONTENT_READY',
      created_at_millis: 1_700_000_000_000,
      updated_at_millis: 1_700_000_000_000,
      comments_count: '2',
      mentions: [],
      reactions: [{ kind: ReactionKind.REACTION_LOVE, count: '1', reacted_by_viewer: true }],
      reaction_revision: '1',
      reactions_hydrated: true,
      content: { kind: 'TEXT', text: 'private plaintext remains at its owner' },
    };
    useMomentsStore.getState().hydratePrivateMoments([normalizePrivateMomentProjection(wire)]);
    const before = useMomentsStore.getState();
    const changed = vi.fn();
    const unsubscribe = useMomentsStore.subscribe(changed);
    try {
      useMomentsStore.getState().hydratePrivateMoments([normalizePrivateMomentProjection(wire)]);
      const after = useMomentsStore.getState();
      expect(after.postsById['private-stable']).toBe(before.postsById['private-stable']);
      expect(after.postsById).toBe(before.postsById);
      expect(after.reactions).toBe(before.reactions);
      expect(after.reactions['private-stable']).toBe(before.reactions['private-stable']);
      expect(after.feeds).toBe(before.feeds);
      expect(after.feeds.home).toBe(before.feeds.home);
      expect(after.feeds.home.postIds).toBe(before.feeds.home.postIds);
      expect(after).toBe(before);
      expect(changed).not.toHaveBeenCalled();
      expect(after.postsById['private-stable'].content.case).toBeUndefined();
    } finally {
      unsubscribe();
    }
  });

  it('updates private comment totals and reactions without replacing unchanged neighbors', () => {
    usePrivateMomentsStore.getState().activateActor('ptid:viewer', 34);
    const wire = {
      post_id: 'private-changing',
      content_id: 'private-changing',
      generation: '1',
      author_ptid: 'ptid:author',
      audience_kind: 'FRIENDS',
      state: 'CONTENT_READY',
      created_at_millis: 1_700_000_000_000,
      updated_at_millis: 1_700_000_000_000,
      comments_count: '0',
      mentions: [],
      reactions: [{ kind: ReactionKind.REACTION_LOVE, count: '1', reacted_by_viewer: false }],
      reaction_revision: '1',
      reactions_hydrated: true,
      content: { kind: 'TEXT', text: 'private text' },
    };
    const neighbor = { ...wire, post_id: 'private-neighbor', content_id: 'private-neighbor' };
    useMomentsStore.getState().hydratePrivateMoments([
      normalizePrivateMomentProjection(wire), normalizePrivateMomentProjection(neighbor),
    ]);
    const before = useMomentsStore.getState();

    useMomentsStore.getState().hydratePrivateMoments([
      normalizePrivateMomentProjection({ ...wire, comments_count: '2' }),
      normalizePrivateMomentProjection(neighbor),
    ]);
    const counted = useMomentsStore.getState();
    expect(counted.postsById['private-changing']).not.toBe(before.postsById['private-changing']);
    expect(counted.postsById['private-changing'].stats?.commentsCount).toBe(2n);
    expect(counted.postsById['private-changing'].updatedAt)
      .toEqual(before.postsById['private-changing'].updatedAt);
    expect(counted.postsById['private-neighbor']).toBe(before.postsById['private-neighbor']);
    expect(counted.reactions).toBe(before.reactions);
    expect(counted.feeds).toBe(before.feeds);

    useMomentsStore.getState().hydratePrivateMoments([
      normalizePrivateMomentProjection({
        ...wire, comments_count: '2', reaction_revision: '2',
        reactions: [{ kind: ReactionKind.REACTION_LOVE, count: '2', reacted_by_viewer: true }],
      }),
    ]);
    const reacted = useMomentsStore.getState();
    expect(reacted.postsById['private-changing']).not.toBe(counted.postsById['private-changing']);
    expect(reacted.reactions['private-changing'][0]).toMatchObject({
      count: 2n, reactedByViewer: true,
    });
    expect(reacted.postsById['private-changing'].reactions)
      .toBe(reacted.reactions['private-changing']);
    expect(reacted.postsById['private-neighbor']).toBe(before.postsById['private-neighbor']);
    expect(reacted.reactions['private-neighbor']).toBe(before.reactions['private-neighbor']);
    expect(reacted.feeds).toBe(before.feeds);

    useMomentsStore.getState().hydratePrivateMoments([
      normalizePrivateMomentProjection({
        ...wire, post_id: 'private-newer', content_id: 'private-newer',
        created_at_millis: 1_700_000_001_000,
      }),
    ]);
    const inserted = useMomentsStore.getState();
    expect(inserted.feeds.home.postIds).toEqual([
      'private-newer', 'private-changing', 'private-neighbor',
    ]);
    expect(inserted.postsById['private-changing']).toBe(reacted.postsById['private-changing']);
    expect(inserted.postsById['private-neighbor']).toBe(before.postsById['private-neighbor']);
    expect(inserted.postsById['private-newer'].content.case).toBeUndefined();
  });

  it('retries an unknown private Reaction with its durable command ID', async () => {
    installEventWindowStub();
    Object.assign(window, { __TAURI_INTERNALS__: {} });
    usePrivateMomentsStore.getState().activateActor('ptid:viewer', 32);
    usePrivateMomentsStore.setState({
      postsById: {
        'private-retry-post': {
          postId: 'private-retry-post',
          contentId: 'private-retry-post',
          generation: '1',
          authorPtid: 'ptid:author',
          audienceKind: 'FRIENDS',
          state: 'CONTENT_READY',
          mentions: [],
          reactions: [],
          reactionRevision: '1',
          reactionsHydrated: true,
          content: { kind: 'TEXT', text: 'private' },
        },
      },
    });
    useMomentsStore.setState({
      postsById: {
        'private-retry-post': create(PostSchema, {
          id: 'private-retry-post',
          audience: create(AudienceSchema, { kind: Audience_Kind.FRIENDS }),
        }),
      },
    });
    enqueue('social_private_react', statusOk({
      command: {
        command_id: 'reaction-v1-stable',
        post_id: 'private-retry-post',
        kind: ReactionKind.REACTION_LOVE,
        operation: 'REACT',
        state: 'REACTION_PENDING',
        attempt_count: 1,
        projection_revision: '1',
        error_code: 'REACTION_RESULT_UNKNOWN',
      },
      reactions: [],
      projection_revision: '1',
      exact_replay: false,
    }));
    await useMomentsStore
      .getState()
      .reactToPost('private-retry-post', ReactionKind.REACTION_LOVE);
    expect(
      usePrivateMomentsStore.getState().reactionCommands[privateReactionTargetKey('private-retry-post', '', ReactionKind.REACTION_LOVE)],
    ).toMatchObject({
      commandId: 'reaction-v1-stable',
      state: 'REACTION_PENDING',
    });

    enqueue('social_private_reaction_retry', statusOk({
      command: {
        command_id: 'reaction-v1-stable',
        post_id: 'private-retry-post',
        kind: ReactionKind.REACTION_LOVE,
        operation: 'REACT',
        state: 'REACTION_COMMITTED',
        attempt_count: 2,
        projection_revision: '2',
      },
      reactions: [{
        kind: ReactionKind.REACTION_LOVE,
        count: '1',
        reacted_by_viewer: true,
      }],
      projection_revision: '2',
      exact_replay: true,
    }));
    const retried = await usePrivateMomentsStore
      .getState()
      .retryReaction('private-retry-post', '', ReactionKind.REACTION_LOVE);

    expect(retried.exactReplay).toBe(true);
    expect(invokeMock).toHaveBeenCalledWith(
      'social_private_reaction_retry',
      expect.objectContaining({
        input: expect.objectContaining({
          command_id: 'reaction-v1-stable',
        }),
      }),
    );
    expect(
      usePrivateMomentsStore.getState().reactionCommands[privateReactionTargetKey('private-retry-post', '', ReactionKind.REACTION_LOVE)],
    ).toBeUndefined();
  });

  it('does not let a late bootstrap resurrect an older private Reaction command', async () => {
    installEventWindowStub();
    Object.assign(window, { __TAURI_INTERNALS__: {} });
    usePrivateMomentsStore.getState().activateActor('ptid:viewer', 35);
    usePrivateMomentsStore.setState({
      scope: {
        actorPtid: 'ptid:viewer',
        rendererGeneration: 35,
        nativeSessionGeneration: '8',
      },
      postsById: {
        'private-bootstrap-reaction': {
          postId: 'private-bootstrap-reaction',
          contentId: 'private-bootstrap-reaction',
          generation: '1',
          authorPtid: 'ptid:author',
          audienceKind: 'FRIENDS',
          state: 'CONTENT_READY',
          mentions: [],
          reactions: [],
          reactionRevision: '1',
          reactionsHydrated: true,
          content: { kind: 'TEXT', text: 'private' },
        },
      },
    });
    let resolveBootstrap: ((value: ReturnType<typeof statusOk>) => void) | undefined;
    const bootstrapResponse = new Promise<ReturnType<typeof statusOk>>((resolve) => {
      resolveBootstrap = resolve;
    });
    enqueue('social_private_moments_bootstrap', bootstrapResponse);
    const pendingBootstrap = usePrivateMomentsStore.getState().bootstrap(35);
    await vi.waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith(
        'social_private_moments_bootstrap',
        expect.anything(),
      );
    });
    enqueue('social_private_react', statusOk({
      command: {
        command_id: 'reaction-v1-new',
        post_id: 'private-bootstrap-reaction',
        kind: ReactionKind.REACTION_LIKE,
        operation: 'REACT',
        state: 'REACTION_COMMITTED',
        attempt_count: 1,
        projection_revision: '2',
      },
      reactions: [{
        kind: ReactionKind.REACTION_LIKE,
        count: '1',
        reacted_by_viewer: true,
      }],
      projection_revision: '2',
      exact_replay: false,
    }));
    await usePrivateMomentsStore
      .getState()
      .setReaction('private-bootstrap-reaction', ReactionKind.REACTION_LIKE, 'REACT');

    resolveBootstrap?.(statusOk({
      actor_ptid: 'ptid:viewer',
      device_id: 'device-1',
      session_generation: '8',
      projections: [{
        post_id: 'private-bootstrap-reaction',
        content_id: 'private-bootstrap-reaction',
        generation: '1',
        author_ptid: 'ptid:author',
        audience_kind: 'FRIENDS',
        state: 'CONTENT_READY',
        reactions: [],
        reaction_revision: '1',
        reactions_hydrated: true,
        content: { kind: 'TEXT', text: 'private' },
      }],
      reaction_commands: [{
        command_id: 'reaction-v1-old',
        post_id: 'private-bootstrap-reaction',
        kind: ReactionKind.REACTION_LOVE,
        operation: 'REACT',
        state: 'REACTION_PENDING',
        attempt_count: 1,
        projection_revision: '1',
      }],
    }));
    await pendingBootstrap;

    expect(
      usePrivateMomentsStore.getState().reactionCommands[privateReactionTargetKey('private-bootstrap-reaction')],
    ).toBeUndefined();
    expect(
      usePrivateMomentsStore.getState().postsById['private-bootstrap-reaction']
        ?.reactionRevision,
    ).toBe('2');
  });

  it('rejects duplicate private Reaction command histories from Native', async () => {
    installEventWindowStub();
    Object.assign(window, { __TAURI_INTERNALS__: {} });
    usePrivateMomentsStore.getState().activateActor('ptid:viewer', 33);
    enqueue('social_private_moments_bootstrap', statusOk({
      actor_ptid: 'ptid:viewer',
      device_id: 'device-1',
      session_generation: '9',
      projections: [],
      reaction_commands: [
        {
          command_id: 'reaction-v1-new',
          post_id: 'private-history-post',
          kind: ReactionKind.REACTION_LIKE,
          operation: 'REACT',
          state: 'REACTION_COMMITTED',
          attempt_count: 2,
          projection_revision: '4',
        },
        {
          command_id: 'reaction-v1-old',
          post_id: 'private-history-post',
          kind: ReactionKind.REACTION_LIKE,
          operation: 'REACT',
          state: 'REACTION_REJECTED',
          attempt_count: 1,
          projection_revision: '1',
          error_code: 'REACTION_REJECTED',
        },
      ],
    }));

    await expect(
      usePrivateMomentsStore.getState().bootstrap(33),
    ).rejects.toMatchObject({
      code: 'PRIVATE_PROJECTION_INVALID',
    });
  });
});

describe('relationships store: optimistic follow', () => {
  it('flips following=true immediately and confirms with server payload', async () => {
    const publishSpy = vi.spyOn(eventBus, 'publish').mockImplementation(() => undefined);
    enqueue('social_follow',
      bytesOk(FollowResponseSchema, {
        success: true,
        relationship: {
          id: 'r1',
          targetActorPtid: 'u2',
          following: true,
          followedBy: false,
        },
      }),
    );

    const promise = useRelationshipsStore.getState().follow('u2');
    // Optimistic state visible synchronously (before server resolves).
    expect(useRelationshipsStore.getState().relations['u2']?.following).toBe(true);
    await promise;
    expect(useRelationshipsStore.getState().relations['u2']?.following).toBe(true);
    expect(useRelationshipsStore.getState().relations['u2']?.id).toBe('r1');
    expect(publishSpy).toHaveBeenCalledWith(EVENT.RELATIONSHIP_CHANGED, {
      targetActorPtid: 'u2',
      action: 'follow',
    });
    publishSpy.mockRestore();
  });

  it('rolls back on follow failure', async () => {
    const publishSpy = vi.spyOn(eventBus, 'publish').mockImplementation(() => undefined);
    enqueue('social_follow', {
      ok: false,
      error: { code: 'NETWORK', message: 'boom' },
    });

    await expect(
      useRelationshipsStore.getState().follow('u3'),
    ).rejects.toThrow();
    expect(useRelationshipsStore.getState().relations['u3']?.following).toBe(false);
    expect(publishSpy).not.toHaveBeenCalledWith(EVENT.RELATIONSHIP_CHANGED, expect.anything());
    publishSpy.mockRestore();
  });
});

describe('station moderation bridge: moments projection signal', () => {
  it('publishes moment.resync_requested after station policy upsert succeeds', async () => {
    const publishSpy = vi.spyOn(eventBus, 'publish').mockImplementation(() => undefined);
    enqueue('social_station_moderation_upsert',
      bytesOk(UpsertStationModerationPolicyResponseSchema, {
        policy: {
          stationDomain: 'station-b.example',
          kind: 1,
        },
      }),
    );

    await socialStationModerationUpsert({ stationDomain: 'station-b.example' });

    expect(publishSpy).toHaveBeenCalledWith(EVENT.MOMENT_RESYNC_REQUESTED, {
      reason: 'station_moderation_upsert',
    });
    publishSpy.mockRestore();
  });

  it('publishes moment.resync_requested after station policy delete succeeds', async () => {
    const publishSpy = vi.spyOn(eventBus, 'publish').mockImplementation(() => undefined);
    enqueue('social_station_moderation_delete',
      bytesOk(DeleteStationModerationPolicyResponseSchema, { success: true }),
    );

    await socialStationModerationDelete({ stationDomain: 'station-b.example' });

    expect(publishSpy).toHaveBeenCalledWith(EVENT.MOMENT_RESYNC_REQUESTED, {
      reason: 'station_moderation_delete',
    });
    publishSpy.mockRestore();
  });
});

describe('moments runtime: realtime recovery', () => {
  it('retries a failed native bootstrap on the periodic reconciliation tick', async () => {
    const intervalCallbacks = installEventWindowStub();
    Object.assign(window, { __TAURI_INTERNALS__: {} });
    useSessionStore.setState({
      authenticated: true,
      currentUser: {
        actorPtid: 'ptid:viewer',
        name: 'Viewer',
        email: '',
        loginMethod: 'password',
      },
      restoring: false,
      sessionEpoch: 9,
    });
    enqueue('social_sync_moments_projection',
      bytesOk(SyncMomentsProjectionResponseSchema, {
        homeTimeline: { posts: [], nextCursor: '', hasMore: false },
        publicTimeline: { posts: [], nextCursor: '', hasMore: false },
      }),
    );
    enqueue('actor_get_my_profile', dataOk({
      id: 'viewer',
      displayName: 'Viewer',
      username: 'viewer',
      avatar: '',
    }));
    enqueue('social_circle_list_mine', bytesOk(ListMyCirclesResponseSchema, { circles: [] }));
    enqueue('social_private_moments_bootstrap', {
      ok: false,
      error: {
        code: 'PRIVATE_NATIVE_COMMAND_FAILED',
        message: 'secure content supervisor is not active',
      },
    });

    momentsRuntime.install();

    await vi.waitFor(() => {
      expect(invokeMock.mock.calls.filter(
        ([command]) => command === 'social_private_moments_bootstrap',
      )).toHaveLength(1);
    });
    await vi.waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith(
        'frontend_log_batch',
        {
          input: {
            entries: expect.arrayContaining([
              expect.objectContaining({
                message: 'private Moments projection unavailable',
              }),
            ]),
          },
        },
      );
    });

    enqueue('social_private_moments_bootstrap', statusOk({
      actor_ptid: 'ptid:viewer',
      device_id: 'device-1',
      session_generation: '2',
      projections: [],
    }));
    enqueue('social_private_comments_bootstrap', statusOk({
      actor_ptid: 'ptid:viewer',
      device_id: 'device-1',
      session_generation: '2',
      drafts: [],
      comments: [],
    }));
    enqueue('actor_get_my_profile', dataOk({
      id: 'viewer',
      displayName: 'Viewer',
      username: 'viewer',
      avatar: '',
    }));
    enqueue('social_sync_moments_projection',
      bytesOk(SyncMomentsProjectionResponseSchema, {
        homeTimeline: { posts: [], nextCursor: '', hasMore: false },
        publicTimeline: { posts: [], nextCursor: '', hasMore: false },
      }),
    );
    enqueue('social_circle_list_mine', bytesOk(ListMyCirclesResponseSchema, { circles: [] }));
    enqueue('social_private_moments_reconcile', statusOk({
      actor_ptid: 'ptid:viewer',
      device_id: 'device-1',
      session_generation: '2',
      projections: [],
    }));

    intervalCallbacks[0]?.();

    await vi.waitFor(() => {
      expect(usePrivateMomentsStore.getState().scope.nativeSessionGeneration).toBe('2');
      expect(invokeMock.mock.calls.filter(
        ([command]) => command === 'social_private_moments_bootstrap',
      )).toHaveLength(2);
    });
  });

  it('refreshes the Moments projection after realtime reconnect', async () => {
    installEventWindowStub();
    useSessionStore.setState({
      authenticated: true,
      currentUser: {
        actorPtid: 'viewer',
        name: 'Viewer',
        email: '',
        loginMethod: 'password',
      },
      restoring: false,
    });
    enqueue('actor_get_my_profile', dataOk({
      id: 'viewer',
      displayName: 'Viewer',
      username: 'viewer',
      avatar: '',
    }));
    enqueue('social_sync_moments_projection',
      bytesOk(SyncMomentsProjectionResponseSchema, {
        homeTimeline: {
          posts: [{ id: 'bootstrap-post', authorPtid: 'viewer', type: PostType.TEXT }],
          nextCursor: '',
          hasMore: false,
        },
        publicTimeline: {
          posts: [],
          nextCursor: '',
          hasMore: false,
        },
      }),
    );
    enqueue('social_circle_list_mine', bytesOk(ListMyCirclesResponseSchema, { circles: [] }));

    momentsRuntime.install();

    await vi.waitFor(() => {
      expect(useMomentsStore.getState().feeds.home.postIds).toEqual(['bootstrap-post']);
    });

    enqueue('social_sync_moments_projection',
      bytesOk(SyncMomentsProjectionResponseSchema, {
        homeTimeline: {
          posts: [{ id: 'reconnected-post', authorPtid: 'remote', type: PostType.TEXT }],
          explanations: [
            {
              objectId: 'reconnected-post',
              relationshipReason: {
                kind: RelationshipReason_Kind.RELATIONSHIP_REASON_FOLLOWING,
              },
            },
          ],
          nextCursor: '',
          hasMore: false,
        },
        publicTimeline: {
          posts: [],
          nextCursor: '',
          hasMore: false,
        },
      }),
    );
    enqueue('social_circle_list_mine', bytesOk(ListMyCirclesResponseSchema, { circles: [] }));

    eventBus.publish(EVENT.REALTIME_CONNECTION_STATE, {
      connected: false,
      reason: 'network_lost',
    });
    eventBus.publish(EVENT.REALTIME_CONNECTION_STATE, {
      connected: true,
      reason: 'network_resumed',
    });

    await vi.waitFor(() => {
      expect(useMomentsStore.getState().feeds.home.postIds).toEqual(['reconnected-post']);
      expect(
        useMomentsStore.getState().feedExplanations['reconnected-post']?.relationshipReason?.kind,
      ).toBe(RelationshipReason_Kind.RELATIONSHIP_REASON_FOLLOWING);
    });
  });
});
