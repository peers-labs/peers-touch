/** Original Search text and operation observations; no acquisition. */
import { authorizedRowCopyText, findSearchRowRead } from '../../runtimes/searchFrames';
import { captureSearchIdentity } from '../../services/search';
import { useSearchStore } from '../../store/search';
import { toJson } from '@bufbuild/protobuf';
import { ResourceRefSchema, SourceReadStateSchema } from '../../gen/proto/domain/search/search_pb';

export function observeSearchFunctionNavigation(sequence: number) {
  const observation = useSearchStore.getState().functionNavigationObservation;
  if (!observation) return { accepted: false as const, reason: 'missing' };
  if (observation.sequence !== sequence) return { accepted: false as const, reason: 'superseded' };
  if (observation.identity !== captureSearchIdentity()) return { accepted: false as const, reason: 'scope-changed' };
  return { accepted: true as const, observation: structuredClone(observation) };
}

async function textDigest(text: string) {
  const bytes = new TextEncoder().encode(text);
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return {
    sha256: [...new Uint8Array(hash)].map(value => value.toString(16).padStart(2, '0')).join(''),
    byteLength: bytes.byteLength,
  };
}

export async function observeSearchTextDigests(
  view: ReturnType<typeof useSearchStore.getState>, identity: string,
) {
  const capture = (item: NonNullable<typeof view.response>['items'][number]) => {
    const row = findSearchRowRead(item, view.readObservation);
    const read = view.readObservation?.reads.find(operation => operation.requestId === row?.requestId);
    if (!row || !read || read.identity !== identity || read.query !== view.displayedQuery
      || read.mode !== view.displayedMode || read.filter !== view.displayedFilter) return null;
    return {
      rowRead: { ...row, resource: toJson(ResourceRefSchema, row.resource) },
      read: { ...read, sources: read.sources.map(source => toJson(SourceReadStateSchema, source)) },
      title: item.title, snippet: item.snippet, copyText: authorizedRowCopyText(item),
    };
  };
  // Copy all original values before the first await; do not mix two versions.
  const snapshots = (view.response?.items ?? []).map(capture);
  const rows = await Promise.all(snapshots.map(async snapshot => {
    if (!snapshot) return null;
    return {
      rowRead: snapshot.rowRead,
      title: await textDigest(snapshot.title), snippet: await textDigest(snapshot.snippet),
      copyText: await textDigest(snapshot.copyText),
    };
  }));
  const current = useSearchStore.getState();
  if (identity !== captureSearchIdentity() || current.response !== view.response
    || current.actionObservation !== view.actionObservation
    || current.readObservation !== view.readObservation || current.displayedQuery !== view.displayedQuery
    || current.displayedMode !== view.displayedMode || current.displayedFilter !== view.displayedFilter
    || current.open !== view.open || current.status !== view.status
    || JSON.stringify((current.response?.items ?? []).map(capture)) !== JSON.stringify(snapshots)) {
    return { accepted: false as const, reason: 'scope-changed' };
  }
  if (!view.response || rows.some(row => row === null)) {
    return { accepted: false as const, reason: 'missing-row-read' };
  }
  return { accepted: true as const, identity, rows };
}
