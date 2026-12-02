import { webcrypto } from 'node:crypto';
import { create } from '@bufbuild/protobuf';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptySearchState, useSearchStore } from '../../store/search';
import { captureSearchIdentity, searchRowKey, searchService } from '../../services/search';
import { ResourceRefSchema, SearchResponseSchema, SourceReadStateSchema } from '../../gen/proto/domain/search/search_pb';
import { observeSearchFunctionNavigation, observeSearchTextDigests } from './searchPresentation';

const session = vi.hoisted(() => ({
  authenticated: true, currentUser: { actorPtid: 'actor' }, sessionEpoch: 1,
}));
vi.mock('../../store/session', () => ({ useSessionStore: { getState: () => session } }));
vi.mock('../../services/desktop_api', () => ({ api: {} }));

// Original observer boundary with synthetic source inputs; no Native proof.
function fixture() {
  const resource = create(ResourceRefSchema, {
    kind: 'social-comment', id: 'comment', authorityNamespace: 'social', contentRevision: 'revision',
    anchor: { kind: 'comment', id: 'comment' },
    parent: { kind: 'social-post', id: 'post', authorityNamespace: 'social' },
  });
  const source = create(SourceReadStateSchema, {
    sourceId: 'social', noStore: true, bindingId: 'original-binding', policyRevision: 'policy',
  });
  const read = {
    requestId: 'original-read', identity: captureSearchIdentity(), partition: 'partition',
    sources: [source], query: 'sample', mode: 'submit' as const,
    filter: 'social' as const, locale: 'en', cursor: '', refresh: false,
  };
  const row = { requestId: read.requestId, rowKey: searchRowKey(resource),
    resource, sourceId: source.sourceId, stage: 'final' as const };
  useSearchStore.setState({
    open: true, status: 'ready', displayedQuery: read.query, displayedMode: read.mode,
    displayedFilter: read.filter,
    response: create(SearchResponseSchema, {
      sources: [source], items: [{ resource, sourceId: source.sourceId, title: '首行', snippet: '首行😀\n正文' }],
    }),
    readObservation: { responseRead: read, reads: [read], rows: [row] },
  });
  return { read, resource };
}
beforeEach(() => {
  session.sessionEpoch = 1;
  useSearchStore.setState(emptySearchState());
  vi.stubGlobal('crypto', webcrypto);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('original local Search navigation observation', () => {
  it('reads only the exact sequence and rejects reset or changed scope without acquiring content', () => {
    const resolve = vi.spyOn(searchService, 'resolve');
    const submit = vi.spyOn(searchService, 'submit');
    const observation = {
      sequence: 3, identity: captureSearchIdentity(), rowKey: 'function:security',
      destination: { page: 'settings' as const, tab: 'security' }, outcome: 'executed' as const,
    };
    useSearchStore.setState({ functionNavigationObservation: observation });
    const before = useSearchStore.getState();
    expect(observeSearchFunctionNavigation(2)).toEqual({ accepted: false, reason: 'superseded' });
    const result = observeSearchFunctionNavigation(3);
    expect(result).toEqual({ accepted: true, observation });
    if (!result.accepted) throw new Error('wrong fixture');
    result.observation.destination = { page: 'settings', tab: 'account' };
    expect(observation.destination.tab).toBe('security');
    expect(useSearchStore.getState()).toBe(before);
    session.sessionEpoch = 2;
    expect(observeSearchFunctionNavigation(3)).toEqual({ accepted: false, reason: 'scope-changed' });
    useSearchStore.setState(emptySearchState());
    expect(observeSearchFunctionNavigation(3)).toEqual({ accepted: false, reason: 'missing' });
    expect(resolve).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
  });
});

describe('original Search text digest observation', () => {
  it('hashes the issued text without acquiring, mutating or returning body strings', async () => {
    fixture();
    const original = useSearchStore.getState();
    const submit = vi.spyOn(searchService, 'submit');
    const resolve = vi.spyOn(searchService, 'resolve');
    const result = await observeSearchTextDigests(original, captureSearchIdentity());
    expect(result).toMatchObject({ accepted: true, rows: [{
      title: { byteLength: 6 }, copyText: { byteLength: new TextEncoder().encode('首行\n首行😀\n正文').length },
    }] });
    expect(JSON.stringify(result)).not.toContain('正文');
    expect(useSearchStore.getState()).toBe(original);
    expect(submit).not.toHaveBeenCalled();
    expect(resolve).not.toHaveBeenCalled();
  });
  it.each(['actor', 'response', 'read', 'visibility', 'text', 'resource', 'binding'])(
    'rejects %s changes during hashing', async change => {
      const { read, resource } = fixture();
      const pending = observeSearchTextDigests(useSearchStore.getState(), captureSearchIdentity());
      if (change === 'actor') session.sessionEpoch += 1;
      if (change === 'response') useSearchStore.setState({ response: create(SearchResponseSchema) });
      if (change === 'read') useSearchStore.setState({ readObservation: null });
      if (change === 'visibility') useSearchStore.setState({ open: false });
      if (change === 'text') useSearchStore.getState().response!.items[0].snippet = 'changed during hashing';
      if (change === 'resource') resource.contentRevision = 'changed during hashing';
      if (change === 'binding') read.sources[0].bindingId = 'changed during hashing';
      await expect(pending).resolves.toEqual({ accepted: false, reason: 'scope-changed' });
    },
  );
  it('refuses a row without its original read association', async () => {
    fixture(); useSearchStore.setState({ readObservation: null });
    await expect(observeSearchTextDigests(useSearchStore.getState(), captureSearchIdentity()))
      .resolves.toEqual({ accepted: false, reason: 'missing-row-read' });
  });
});
