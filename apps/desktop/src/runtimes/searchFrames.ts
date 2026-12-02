// Pure Search frame logic: progressive merging,
// coverage status and authorized copy text. No React, no IPC, no content cache
// here — the runtime owns transport and the component owns rendering.
import {
  SourceState,
  type ResultItem,
  type SearchResponse,
  type SourceCoverage,
} from '../gen/proto/domain/search/search_pb';
import { resourceIdentity, searchRowKey } from '../services/search';
import type { SearchContentFilter, SearchMode, SearchReadObservation, SearchReadOperation, SearchRowReadAssociation } from '../store/search';
import { structuralEqual } from '../utils/structuralEqual';

// UI/core/Station share the 256 Unicode scalar input boundary.
export const MAX_QUERY_CHARS = 256;
// Non-empty input admits one FIND after this stable pause; IME composition and
// rapid typing restart the admission instead of firing partial queries.
export const STABLE_ADMISSION_MS = 200;

export function findSearchRowRead(
  item: ResultItem,
  observation: SearchReadObservation | null,
): SearchRowReadAssociation | null {
  return observation?.rows.find(row => row.rowKey === searchRowKey(item.resource)
    && row.sourceId === item.sourceId && structuralEqual(row.resource, item.resource)) ?? null;
}

/** Follow the rows actually retained by the original merge. Earlier inputs
 * win equal associations; row object reuse must never choose the issuance. */
export function selectSearchReadObservation(
  response: SearchResponse,
  responseRead: SearchReadOperation | null,
  ...observations: Array<SearchReadObservation | null>
): SearchReadObservation {
  const rows = response.items.flatMap(item => {
    for (const observation of observations) {
      const row = findSearchRowRead(item, observation);
      if (row) return [row];
    }
    return [];
  });
  const referenced = new Set(rows.map(row => row.requestId));
  const reads = new Map<string, SearchReadObservation['reads'][number]>();
  if (responseRead) reads.set(responseRead.requestId, responseRead);
  for (const observation of observations) {
    for (const read of observation?.reads ?? []) {
      if (referenced.has(read.requestId) && !reads.has(read.requestId)) reads.set(read.requestId, read);
    }
  }
  return { responseRead, reads: [...reads.values()], rows };
}

export function clampQuery(query: string): string {
  return Array.from(query).slice(0, MAX_QUERY_CHARS).join('');
}

/**
 * Preserve qualified rows when a scheduled re-read transiently loses a
 * source. Background reconciliation can observe one coverage source as
 * non-ready (Station/policy read momentarily unavailable while another
 * flight aborts); search-core then fuses the frame without that source's
 * items. The viewer never lost authority, so rows already qualified from the
 * prior READY frame are retained in the previous row order — current next
 * items replace them in place, genuinely new next items append. Source
 * revision/scope changes are handled elsewhere (concealment) and must never
 * reach this function. Returns `next` unchanged when no source degraded.
 */
export function retainTransientlyUnavailableSources(
  previous: SearchResponse,
  next: SearchResponse,
  rowKey: (item: ResultItem) => string,
): SearchResponse {
  const lostSourceIds = next.coverage
    .filter(coverage => coverage.state !== SourceState.READY)
    .map(coverage => coverage.sourceId)
    .filter(sourceId => {
      const prior = previous.coverage.find(item => item.sourceId === sourceId);
      return prior?.state === SourceState.READY
        && previous.items.some(item => item.sourceId === sourceId)
        && !next.items.some(item => item.sourceId === sourceId);
    });
  if (lostSourceIds.length === 0) return next;
  const lost = new Set(lostSourceIds);
  const nextByKey = new Map(next.items.map(item => [rowKey(item), item]));
  const merged: ResultItem[] = [];
  const usedKeys = new Set<string>();
  for (const previousItem of previous.items) {
    const key = rowKey(previousItem);
    const replacement = nextByKey.get(key);
    if (replacement) {
      merged.push(replacement);
      usedKeys.add(key);
    } else if (lost.has(previousItem.sourceId)) {
      merged.push(previousItem);
      usedKeys.add(key);
    }
  }
  for (const item of next.items) {
    if (!usedKeys.has(rowKey(item))) merged.push(item);
  }
  return { ...next, items: merged };
}

/**
 * Merge one progressive source frame into the accumulated first-page
 * observation. Each source owns exactly one frame per request, so its items
 * replace that source's previous progressive items. Ordering follows the
 * source vector, never a renderer-side ranking. Progressive frames carry no
 * cursor and never become traversal, cache or selection state.
 */
export interface ProgressiveObservation {
  response: SearchResponse;
  deliveredSources: string[];
}

export function mergeProgressiveFrame(
  previous: SearchResponse | null,
  frame: SearchResponse,
  frameSourceId: string,
  previouslyDelivered: readonly string[],
): ProgressiveObservation {
  const deliveredSources = previouslyDelivered.includes(frameSourceId)
    ? [...previouslyDelivered]
    : [...previouslyDelivered, frameSourceId];
  const priorItems = (previous?.items ?? []).filter(item => item.sourceId !== frameSourceId);
  const mergedBySource = new Map<string, ResultItem[]>();
  for (const item of priorItems) {
    const list = mergedBySource.get(item.sourceId) ?? [];
    list.push(item);
    mergedBySource.set(item.sourceId, list);
  }
  mergedBySource.set(frameSourceId, frame.items);
  // Project in the native source-vector order so the renderer cannot invent a
  // ranking. Sources without items simply contribute nothing.
  const items = frame.sources.flatMap(source => mergedBySource.get(source.sourceId) ?? []);
  return {
    response: {
      ...frame,
      items,
      nextCursor: '',
      hasMore: false,
      expiresAtUnixMs: previous
        ? previous.expiresAtUnixMs < frame.expiresAtUnixMs
          ? previous.expiresAtUnixMs
          : frame.expiresAtUnixMs
        : frame.expiresAtUnixMs,
    },
    deliveredSources,
  };
}

/** Source observations still outstanding in a progressive response. */
export function pendingSources(
  response: SearchResponse,
  deliveredSources: readonly string[],
): string[] {
  return response.sources
    .map(source => source.sourceId)
    .filter(sourceId => !deliveredSources.includes(sourceId));
}

export type CoverageStatusKind = 'partial' | 'timeout' | 'denied' | 'preparing';

/** Compact, user-facing status for one source coverage line. */
export function coverageStatus(coverage: SourceCoverage): CoverageStatusKind | null {
  switch (coverage.state) {
    case SourceState.PARTIAL:
      return 'partial';
    case SourceState.INDEXING:
      return 'preparing';
    case SourceState.UNAVAILABLE:
      return coverage.detailKey.includes('timeout') ? 'timeout' : 'denied';
    default:
      return null;
  }
}

/**
 * Copyable text is only the title/snippet the current read authority issued
 * for this row. No preview cache, no resource fields, no fabricated fallback.
 */
export function authorizedRowCopyText(item: ResultItem): string {
  return [item.title, item.snippet].filter(Boolean).join('\n');
}

export function isSameProgressiveItem(a: ResultItem, b: ResultItem): boolean {
  return a.sourceId === b.sourceId && resourceIdentity(a.resource) === resourceIdentity(b.resource);
}

// ── Progressive presentation decision ────────────────────────────────────

export type SearchGroupTitle =
  | 'search.recent'
  | 'search.suggestions'
  | 'search.results'
  | 'search.tab.functions';

export interface PresentationInput {
  mode: SearchMode;
  draft: string;
  displayedQuery: string;
  contentFilter: SearchContentFilter;
  displayedFilter: SearchContentFilter;
  status: 'idle' | 'loading' | 'ready' | 'error';
  errorKey: string | null;
  response: SearchResponse | null;
  progressive: SearchResponse | null;
  progressiveRequestId: string | null;
  progressiveSources: string[];
}

export interface SearchPresentation {
  /** What the list currently renders: final frame, progressive observation or null. */
  observation: SearchResponse | null;
  /** A FIND whose fused final frame for this draft has not published yet. */
  isProgressive: boolean;
  /** Sources that have not delivered a progressive frame yet. */
  pendingSources: string[];
  /** The retained qualified final frame owns its query-specific empty state. */
  showEmpty: boolean;
  /** Quick functions belong to the empty Device-suggestion surface only. */
  showQuickFunctions: boolean;
  groupTitle: SearchGroupTitle;
}

/**
 * Decide what the Search list shows without leaking transient progressive
 * state into terminal UI: a zero-hit partial frame is NOT an empty result
 * (sources are still pending), and a live FIND is never labelled
 * recent/suggestions nor shown alongside quick functions.
 */
export function searchPresentation(input: PresentationInput): SearchPresentation {
  if (input.mode === 'functions') {
    return {
      observation: null, isProgressive: false, pendingSources: [],
      showEmpty: false, showQuickFunctions: false, groupTitle: 'search.tab.functions',
    };
  }
  const draft = input.draft.trim();
  const isProgressive = input.mode === 'submit' && !input.response && !!input.progressiveRequestId;
  const observation = input.response ?? input.progressive;
  const pending = isProgressive && observation
    ? pendingSources(observation, input.progressiveSources)
    : [];
  const showEmpty = !!input.response
    && (input.status === 'ready' || input.status === 'loading')
    && !input.errorKey
    && input.response.coverage.every(source => source.state === SourceState.READY)
    && input.response.items.length === 0;
  const showQuickFunctions = input.mode === 'suggest' && !draft;
  const groupTitle: SearchGroupTitle = input.mode === 'submit'
    ? 'search.results'
    : draft ? 'search.suggestions' : 'search.recent';
  return { observation, isProgressive, pendingSources: pending, showEmpty, showQuickFunctions, groupTitle };
}

/** Coverage lines a progressive Popover may claim: delivered sources only.
 * Undelivered sources are reported as pending, never as completed coverage. */
export function deliveredCoverage(
  presentation: SearchPresentation,
  deliveredSources: readonly string[],
): SourceCoverage[] {
  const coverage = presentation.observation?.coverage ?? [];
  if (!presentation.isProgressive) return coverage;
  const delivered = new Set(deliveredSources);
  return coverage.filter(source => delivered.has(source.sourceId));
}
