import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { create } from '@bufbuild/protobuf';
import {
  SearchKind, SearchReadStateSchema, SearchResponseSchema, SourceState,
} from '../gen/proto/domain/search/search_pb';
import { searchService } from '../services/search';
import { searchActions } from '../runtimes/searchRuntime';
import { clearSearchQueries } from '../runtimes/searchQueries';
import { emptySearchState, useSearchStore } from '../store/search';

vi.mock('../services/search', async importOriginal => ({
  ...await importOriginal<typeof import('../services/search')>(),
  captureSearchIdentity: () => 'filter-test-actor',
}));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));

const source = {
  sourceId: 'device.messaging', bindingId: 'messages', readScope: 'filter-test-actor',
  sourceRevision: '1', policyRevision: '1', state: SourceState.READY, noStore: true,
};

beforeEach(() => {
  clearSearchQueries();
  useSearchStore.setState({ ...emptySearchState(), open: true });
  const response = create(SearchResponseSchema, {
    partition: 'filter-test-actor', sources: [source],
    coverage: [{ sourceId: source.sourceId, state: SourceState.READY }],
    expiresAtUnixMs: BigInt(Date.now() + 60_000),
  });
  vi.spyOn(searchService, 'readState').mockResolvedValue(create(SearchReadStateSchema, {
    partition: response.partition, sources: [source],
  }));
  vi.spyOn(searchService, 'suggest').mockResolvedValue(response);
  vi.spyOn(searchService, 'submit').mockResolvedValue(response);
});

afterEach(() => {
  searchActions.close();
  clearSearchQueries();
  useSearchStore.setState(emptySearchState());
  vi.restoreAllMocks();
});

describe('filter admission and committed Search presentation', () => {
  it.each(['', '   '])('commits message suggestions for an empty draft (%j)', async query => {
    useSearchStore.setState({ query, displayedFilter: 'all' });
    searchActions.filter('messages');

    await vi.waitFor(() => expect(useSearchStore.getState().status).toBe('ready'));
    expect(searchService.suggest).toHaveBeenCalledExactlyOnceWith(
      '', expect.any(String), [SearchKind.MESSAGE, SearchKind.CONVERSATION], false,
    );
    expect(searchService.submit).not.toHaveBeenCalled();
    expect(useSearchStore.getState()).toMatchObject({
      query, mode: 'suggest', contentFilter: 'messages',
      displayedQuery: '', displayedMode: 'suggest', displayedFilter: 'messages',
      actionObservation: {
        intent: { kind: 'filter', filterId: 'messages' }, outcome: 'settled',
        calls: [{ mode: 'suggest', filter: 'messages', outcome: 'succeeded' }],
      },
    });
  });

  it('keeps a nonempty filter change on the original submit path', async () => {
    useSearchStore.setState({ query: ' message ' });
    searchActions.filter('messages');

    await vi.waitFor(() => expect(useSearchStore.getState().status).toBe('ready'));
    expect(searchService.submit).toHaveBeenCalledExactlyOnceWith(
      'message', expect.any(String), 'en', '', false,
      [SearchKind.MESSAGE, SearchKind.CONVERSATION], false,
    );
    expect(searchService.suggest).not.toHaveBeenCalled();
    expect(useSearchStore.getState()).toMatchObject({
      query: ' message ', mode: 'submit', displayedQuery: 'message',
      displayedMode: 'submit', displayedFilter: 'messages',
      actionObservation: { outcome: 'settled' },
    });
  });
});
