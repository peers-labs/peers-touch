import { createDesktopStore } from './createDesktopStore';
import type { ResolvedResource, ResourceRef, SearchResponse, SourceReadState } from '../gen/proto/domain/search/search_pb';
import type { Page } from '../types/navigation';

export type SearchMode = 'suggest' | 'submit' | 'functions';
export type SearchContentFilter = 'all' | 'messages' | 'social' | 'attachments';
export interface SearchTraversal {
  identity: string;
  query: string;
  mode: Exclude<SearchMode, 'functions'>;
  filter: SearchContentFilter;
  locale: string;
  ordinal: number;
  noStore: boolean;
  rowKeys: string[];
}
// Observations of the original operations, never query sessions or authority.
export interface SearchReadOperation {
  requestId: string;
  identity: string;
  partition: string;
  sources: SourceReadState[];
  query: string;
  mode: Exclude<SearchMode, 'functions'>;
  filter: SearchContentFilter;
  locale: string;
  cursor: string;
  refresh: boolean;
}
export interface SearchRowReadAssociation {
  requestId: string;
  rowKey: string;
  sourceId: string;
  resource: ResourceRef;
  stage: 'progressive' | 'final';
}
export interface SearchReadObservation {
  // The actual response also records a completed empty read without any rows.
  responseRead: SearchReadOperation | null;
  reads: SearchReadOperation[];
  rows: SearchRowReadAssociation[];
}
export type SearchRecordedIntent =
  | { kind: 'query'; value: string; admitted: boolean }
  | { kind: 'filter'; filterId: string }
  | { kind: 'submit' | 'refresh' | 'retry' }
  | { kind: 'more'; continuation: string };
export interface SearchActionObservation {
  sequence: number;
  identity: string;
  intent: SearchRecordedIntent;
  query: string;
  mode: SearchMode;
  filter: SearchContentFilter;
  outcome: 'pending' | 'settled' | 'retryable' | 'denied' | 'cancelled';
  errorKey: string | null;
  truncated: boolean;
  // Started by this action, including failed reads and intermediate pages.
  // Cached frame IDs stay in readObservation and never enter this vector.
  calls: (Omit<SearchReadOperation, 'partition' | 'sources'> & {
    outcome: 'pending' | 'succeeded' | 'failed';
    responseRead: SearchReadOperation | null;
  })[];
}
export interface SearchOpenObservation {
  requestId: string;
  generation: number;
  identity: string;
  rowRead: SearchRowReadAssociation | null;
  read: SearchReadOperation | null;
  sourceId: string;
  resource: ResourceRef;
  phase: 'resolve' | 'original-target';
  outcome: 'pending' | 'opened' | 'cancelled' | 'failed';
  resolved: ResolvedResource | null;
  errorCode: number | null;
  errorKey: string | null;
}
/** Local navigation has no Query, ResourceRef, resolve or Open UUID. */
export interface SearchFunctionNavigationObservation {
  sequence: number;
  identity: string;
  rowKey: string;
  destination: { page: 'settings'; tab: string } | { page: 'agent' };
  outcome: 'pending' | 'executed' | 'failed';
}
export interface SearchState {
  open: boolean;
  query: string;
  mode: SearchMode;
  displayedQuery: string;
  displayedMode: Exclude<SearchMode, 'functions'>;
  contentFilter: SearchContentFilter;
  displayedFilter: SearchContentFilter;
  status: 'idle' | 'loading' | 'ready' | 'error';
  stalled: boolean;
  response: SearchResponse | null;
  readObservation: SearchReadObservation | null;
  actionObservation: SearchActionObservation | null;
  actionHistory: SearchActionObservation[];
  actionHistoryFloor: number;
  // Progressive observation for the in-flight FIND. Never enters traversal,
  // cache, selection or pagination; cleared when the final frame publishes.
  progressive: SearchResponse | null;
  progressiveRequestId: string | null;
  progressiveSources: string[];
  progressiveReadObservation: SearchReadObservation | null;
  traversal: SearchTraversal | null;
  errorKey: string | null;
  opening: boolean;
  openObservation: SearchOpenObservation | null;
  functionNavigationObservation: SearchFunctionNavigationObservation | null;
  selectedKey: string | null;
  scrollTop: number;
  originPage: Page;
  returnAvailable: boolean;
}

// Projection only. Search runtime owns all reads, cache and lifecycle.
export const emptySearchState = (): SearchState => ({
  open: false, query: '', mode: 'suggest', status: 'idle', response: null,
  readObservation: null, actionObservation: null, actionHistory: [], actionHistoryFloor: 0,
  openObservation: null, functionNavigationObservation: null,
  progressive: null, progressiveRequestId: null, progressiveSources: [],
  progressiveReadObservation: null,
  traversal: null,
  displayedQuery: '', displayedMode: 'suggest', stalled: false,
  contentFilter: 'all', displayedFilter: 'all',
  errorKey: null, opening: false, selectedKey: null,
  scrollTop: 0, originPage: 'chat', returnAvailable: false,
});

export const useSearchStore = createDesktopStore<SearchState>('search', emptySearchState);
