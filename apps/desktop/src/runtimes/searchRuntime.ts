import { SearchErrorCode, type ResultItem } from '../gen/proto/domain/search/search_pb';
import { captureSearchIdentity, searchRowKey, searchService } from '../services/search';
import { emptySearchState, useSearchStore, type SearchContentFilter, type SearchOpenObservation } from '../store/search';
import { useSessionStore } from '../store/session';
import type { RuntimeDescriptor } from '../kernel/runtime';
import { EVENT, eventBus } from '../kernel/events';
import type { Navigation, Page } from '../types/navigation';
import { clearSearchQueries, invalidateSearchSources, progressiveFinalItem, reconcileSearchQuery, runSearchQuery, searchErrorKey, stopSearchQuery } from './searchQueries';
import { openSearchResource } from './searchOpeners';
import { subscribeSearchInvalidations } from './searchInvalidations';
import { STABLE_ADMISSION_MS, clampQuery, findSearchRowRead } from './searchFrames';
import { log } from '../utils/logger';
import { RustCommandException } from '../services/desktop_api';
import { beginSearchAction, cancelSearchAction, finishSearchAction } from './searchOperationObservation';

let requestGeneration = 0;
let requestId: string | null = null;
let debounce: ReturnType<typeof setTimeout> | null = null;
let removeSession: (() => void) | null = null;
let removeStation: (() => void) | null = null;
let removeEvent: (() => void) | null = null;
let installed = false;
let installationGeneration = 0;
let locale = 'en';

function stopRequest(reason = 'user-intent'): void {
  cancelSearchAction();
  const observation = useSearchStore.getState().openObservation;
  if (observation?.outcome === 'pending' && observation.generation === requestGeneration) {
    useSearchStore.setState({ openObservation: { ...observation, outcome: 'cancelled' } });
  }
  if (useSearchStore.getState().opening) {
    log.info('searchRuntime', 'Search Open cancelled by intent', { reason });
  }
  requestGeneration++;
  stopSearchQuery();
  if (debounce !== null) clearTimeout(debounce);
  debounce = null;
  const cancelled = requestId;
  requestId = null;
  if (cancelled) void searchService.cancel(cancelled).catch(() => {});
  useSearchStore.setState({ opening: false });
}

function observeOpen(
  requestId: string, generation: number, identity: string,
  patch: Partial<Pick<SearchOpenObservation, 'phase' | 'outcome' | 'resolved' | 'errorCode' | 'errorKey'>>,
): void {
  const observation = useSearchStore.getState().openObservation;
  if (!observation || observation.requestId !== requestId || observation.generation !== generation
    || observation.identity !== identity || observation.outcome !== 'pending'
    || requestGeneration !== generation || captureSearchIdentity() !== identity) return;
  useSearchStore.setState({ openObservation: { ...observation, ...patch } });
}

function reset(): void {
  stopRequest('identity-reset');
  clearSearchQueries();
  useSearchStore.setState(emptySearchState());
}

export const searchActions = {
  generation(): number { return requestGeneration; },
  open(originPage: Page, nextLocale: string): void {
    if (locale !== nextLocale) clearSearchQueries();
    locale = nextLocale;
    useSearchStore.setState({ open: true, originPage, opening: false, errorKey: null });
    void runSearchQuery(locale);
  },
  close(): void {
    stopRequest();
    const response = useSearchStore.getState().response;
    useSearchStore.setState({
      open: false, opening: false,
      ...(response?.sources.some(source => source.noStore)
        ? { response: null, readObservation: null } : {}),
    });
  },
  query(value: string, ready = true): void {
    const query = clampQuery(value);
    stopRequest();
    if (useSearchStore.getState().mode === 'functions') {
      useSearchStore.setState({ query, status: 'idle', errorKey: null });
      finishSearchAction(beginSearchAction({ kind: 'query', value: query, admitted: ready }), 'settled');
      return;
    }
    // Empty draft stays a Device-only suggestion; any non-empty draft admits
    // one Device + Station FIND after the stable-input pause.
    const mode = query.trim() ? 'submit' as const : 'suggest' as const;
    useSearchStore.setState({
      query, mode, status: 'loading',
      errorKey: null,
    });
    const action = beginSearchAction({ kind: 'query', value: query, admitted: ready });
    if (ready) debounce = setTimeout(() => { void runSearchQuery(locale, false, false, action); }, STABLE_ADMISSION_MS);
    else finishSearchAction(action, 'settled');
  },
  mode(mode: 'suggest' | 'functions'): void {
    stopRequest();
    clearSearchQueries();
    useSearchStore.setState({ mode, status: 'idle', errorKey: null });
    const action = beginSearchAction({ kind: 'filter', filterId: mode === 'functions' ? 'functions' : useSearchStore.getState().contentFilter });
    void runSearchQuery(locale, false, false, action);
  },
  scroll(scrollTop: number): void {
    const view = useSearchStore.getState();
    const keys = view.traversal?.rowKeys;
    if (view.mode !== 'functions' && (!keys || !view.response
      || view.response.items.length !== keys.length
      || !view.response.items.every((item, index) => searchRowKey(item.resource) === keys[index]))) return;
    // Concealment may clamp the DOM viewport; it cannot overwrite qualified context.
    useSearchStore.setState({ scrollTop });
  },
  filter(contentFilter: SearchContentFilter): void {
    const previous = useSearchStore.getState();
    const refresh = previous.mode === 'submit' && !!previous.query.trim()
      && previous.contentFilter === contentFilter;
    stopRequest();
    const mode = useSearchStore.getState().query.trim() ? 'submit' as const : 'suggest' as const;
    useSearchStore.setState({ contentFilter, mode, status: 'idle', errorKey: null });
    const action = beginSearchAction({ kind: 'filter', filterId: contentFilter });
    // Re-selecting the active filter is the compact UI's explicit fresh FIND.
    // Preserve the original refresh/cache-bypass owner rather than adding a
    // second query path or treating a cached frame as a source request.
    void runSearchQuery(locale, refresh, false, action);
  },
  submit(refresh = false): void {
    const retry = refresh && !!useSearchStore.getState().errorKey;
    stopRequest();
    useSearchStore.setState({ mode: 'submit' });
    const action = beginSearchAction({ kind: retry ? 'retry' : refresh ? 'refresh' : 'submit' });
    void runSearchQuery(locale, refresh, false, action);
  },
  more(): void {
    const action = beginSearchAction({ kind: 'more', continuation: useSearchStore.getState().response?.nextCursor ?? '' });
    void runSearchQuery(locale, false, true, action);
  },
  async openResult(item: ResultItem, navigation: Navigation): Promise<boolean> {
    if (!item.resource || !item.sourceId) return false;
    const initialGeneration = requestGeneration;
    let readObservation = useSearchStore.getState().readObservation;
    // Activating a progressive row waits for the same request's final RRF
    // frame instead of issuing a second query. The final item carries the
    // issued resource used for authority re-check.
    const finalized = await progressiveFinalItem(item);
    if (!useSearchStore.getState().open || initialGeneration !== requestGeneration) return false;
    if (finalized) {
      if (!finalized.item) return false;
      item = finalized.item;
      readObservation = finalized.readObservation;
    }
    if (!item.resource || !item.sourceId) return false;
    const rowRead = findSearchRowRead(item, readObservation);
    const read = readObservation?.reads.find(operation => operation.requestId === rowRead?.requestId) ?? null;
    stopRequest();
    const generation = requestGeneration;
    const identity = captureSearchIdentity();
    if (!identity) return false;
    const id = crypto.randomUUID();
    requestId = id;
    let phase: SearchOpenObservation['phase'] = 'resolve';
    log.info('searchRuntime', 'Search Open started');
    useSearchStore.setState({
      opening: true, errorKey: null,
      openObservation: {
        requestId: id, generation, identity, rowRead: structuredClone(rowRead),
        read: structuredClone(read), sourceId: item.sourceId, resource: structuredClone(item.resource),
        phase, outcome: 'pending', resolved: null, errorCode: null, errorKey: null,
      },
      status: useSearchStore.getState().response ? 'ready' : 'idle',
    });
    try {
      const current = () => generation === requestGeneration && captureSearchIdentity() === identity
        && useSearchStore.getState().open;
      const resolved = await searchService.resolve(item.resource, item.sourceId, id);
      if (!current()) {
        log.info('searchRuntime', 'Search Open superseded', { phase });
        return false;
      }
      phase = 'original-target';
      observeOpen(id, generation, identity, { phase, resolved: structuredClone(resolved) });
      log.info('searchRuntime', 'Search Open resolved');
      await openSearchResource(resolved, navigation, current);
      if (!current()) {
        log.info('searchRuntime', 'Search Open superseded', { phase });
        return false;
      }
      useSearchStore.setState({ returnAvailable: true, opening: false });
      observeOpen(id, generation, identity, { outcome: 'opened' });
      log.info('searchRuntime', 'Search Open completed');
      searchActions.close();
      return true;
    } catch (error) {
      log.warn('searchRuntime', 'Search Open failed', {
        phase, currentIntent: generation === requestGeneration,
        currentIdentity: captureSearchIdentity() === identity,
        errorKey: searchErrorKey(error),
      });
      if (generation === requestGeneration && captureSearchIdentity() === identity) {
        const errorCode = error instanceof RustCommandException ? error.details?.search_error_code ?? null : null;
        observeOpen(id, generation, identity, {
          outcome: errorCode === SearchErrorCode.CANCELLED ? 'cancelled' : 'failed',
          errorKey: searchErrorKey(error), errorCode,
        });
        useSearchStore.setState({ errorKey: searchErrorKey(error) });
      }
      return false;
    } finally {
      if (generation === requestGeneration) useSearchStore.setState({ opening: false });
      if (requestId === id) requestId = null;
      if (generation === requestGeneration && useSearchStore.getState().open) {
        void reconcileSearchQuery(locale);
      }
    }
  },
};

export const searchRuntime: RuntimeDescriptor = {
  id: 'search',
  scope: 'session',
  install(): void {
    if (installed) return;
    installed = true;
    const generation = ++installationGeneration;
    removeStation = eventBus.subscribe(EVENT.STATION_ACTIVE_CHANGED, reset);
    removeSession = useSessionStore.subscribe((state, previous) => {
      if (state.sessionEpoch !== previous.sessionEpoch
        || state.currentUser?.actorPtid !== previous.currentUser?.actorPtid) reset();
    });
    void subscribeSearchInvalidations(sourceIds => {
      // Hide prior authorization immediately; owner reconciliation decides reuse.
      // Original-domain materialization can publish a projection during Open.
      // Its read authority still decides availability; do not cancel that Open.
      const opening = useSearchStore.getState().opening;
      if (!invalidateSearchSources(sourceIds)) return;
      if (!opening) stopRequest();
      useSearchStore.setState({ status: 'idle' });
      if (!opening) void reconcileSearchQuery(locale);
    }).then(remove => {
      if (!installed || generation !== installationGeneration) remove();
      else removeEvent = remove;
    }).catch(() => {});
    // No fixed-interval replay: reconciliation runs on focus/visibility and
    // owner revision/lease events, and only re-reads when a lease expired,
    // a revision changed or no qualified response exists.
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
  },
  teardown(): void {
    installed = false;
    installationGeneration++;
    removeSession?.(); removeSession = null;
    removeStation?.(); removeStation = null;
    removeEvent?.(); removeEvent = null;
    window.removeEventListener('focus', onFocus);
    document.removeEventListener('visibilitychange', onFocus);
    reset();
  },
  async bootstrap(): Promise<void> {
    reset();
  },
  async reconcile(): Promise<void> {
    await reconcileSearchQuery(locale);
  },
};

function onFocus(): void {
  if (document.visibilityState !== 'hidden') void reconcileSearchQuery(locale);
}
