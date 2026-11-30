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
  selectedKey: string | null;
  scrollTop: number;
  originPage: Page;
  returnAvailable: boolean;
}

// Projection only. Search runtime owns all reads, cache and lifecycle.
export const emptySearchState = (): SearchState => ({
  open: false, query: '', mode: 'suggest', status: 'idle', response: null,
  readObservation: null, openObservation: null,
  progressive: null, progressiveRequestId: null, progressiveSources: [],
  progressiveReadObservation: null,
  traversal: null,
  displayedQuery: '', displayedMode: 'suggest', stalled: false,
  contentFilter: 'all', displayedFilter: 'all',
  errorKey: null, opening: false, selectedKey: null,
  scrollTop: 0, originPage: 'chat', returnAvailable: false,
});

export const useSearchStore = createDesktopStore<SearchState>('search', emptySearchState);
