/** Relationships for observations already produced by the original Query owner. */
import type { SearchResultRowData } from '@peers-touch/ui-composite';
import type {
  CapturedActionInterval, CapturedFrame, CapturedReadOperation, CapturedResourceRef, CapturedRowRead,
  PrototypeSearchReplay,
} from './search-replay.types';
import { ensure, isPublicSocialAuthority } from './search-replay-schema';

export const capturedResourceKey = (resource: CapturedResourceRef): string => JSON.stringify([
  resource.kind, resource.id, resource.conversationId ?? null, resource.messageId ?? null,
  resource.targetPage ?? null, resource.authorityNamespace, resource.contentRevision,
  resource.anchor ? [resource.anchor.kind, resource.anchor.id] : null,
  resource.parent ? capturedResourceKey(resource.parent) : null,
]);
export const capturedReadKey = (read: CapturedReadOperation) => JSON.stringify([
  read.requestId, read.identity, read.partition, read.query, read.mode, read.filter,
  read.locale, read.cursor, read.refresh, read.sources.map(source => [
    source.sourceId, source.bindingId ?? '', source.sourceRevision ?? '', source.readScope ?? '',
    source.policyRevision ?? '', source.state ?? '', source.extent ?? '', source.noStore ?? false,
  ]),
]);
export function capturedRows(frame: { presentation: CapturedFrame['presentation'] }) {
  return [...frame.presentation.model.groups.flatMap(group => group.rows),
    ...(frame.presentation.model.recentItems ?? []), ...(frame.presentation.model.quickFunctions ?? [])];
}
export function capturedRowRead(frame: CapturedFrame, rowKey: string): CapturedRowRead | undefined {
  return frame.readObservation?.rows.find(row => row.rowKey === rowKey);
}

/** No-store is a read policy; only the declared public Social owner supplies public rows. */
export function requiresCommonRow(read: CapturedReadOperation | undefined, association: CapturedRowRead) {
  const source = read?.sources.find(source => source.sourceId === association.sourceId);
  if (!source?.noStore) return false;
  const resource = association.resource;
  const publicSocial = source.sourceId === 'station.social.public'
    && source.bindingId === 'social.station.public.read'
    && isPublicSocialAuthority(resource.authorityNamespace)
    && (resource.kind === 'social-post' && !resource.parent
        && (!resource.anchor || resource.anchor.kind === 'post' && resource.anchor.id === resource.id)
      || resource.kind === 'social-comment' && resource.anchor?.kind === 'comment'
        && resource.anchor.id === resource.id
        && resource.parent?.kind === 'social-post'
        && resource.parent.authorityNamespace === resource.authorityNamespace);
  return !publicSocial;
}

export function admitFrameReads(
  replay: PrototypeSearchReplay, frame: CapturedFrame, issued: Map<string, CapturedReadOperation>,
  commonRows: ReadonlySet<string> = new Set(),
) {
  const rows = capturedRows(frame);
  const observation = frame.readObservation;
  const contentRows = rows.filter(row => row.kind !== 'function');
  ensure(observation || contentRows.length === 0, 'MISSING_READ_OBSERVATION', frame.id);
  if (!observation) return;
  const reads = new Map<string, CapturedReadOperation>();
  const admitRead = (read: CapturedReadOperation) => {
    ensure(read.identity === replay.identity.readIdentity && read.mode === frame.mode
      && read.filter === frame.filter && read.locale === replay.identity.locale
      && read.query === (frame.presentation.model.displayedQuery ?? frame.presentation.model.query),
    'WRONG_READ_SCOPE', read.requestId);
    ensure(new Set(read.sources.map(source => source.sourceId)).size === read.sources.length,
      'DUPLICATE_READ_SOURCE', read.requestId);
    const prior = issued.get(read.requestId);
    ensure(!prior || capturedReadKey(prior) === capturedReadKey(read), 'REISSUED_READ_ID', read.requestId);
    issued.set(read.requestId, read);
  };
  for (const read of observation.reads) {
    ensure(!reads.has(read.requestId), 'DUPLICATE_READ', read.requestId);
    admitRead(read); reads.set(read.requestId, read);
  }
  if (observation.responseRead) {
    admitRead(observation.responseRead);
    const read = reads.get(observation.responseRead.requestId);
    ensure(read && capturedReadKey(read) === capturedReadKey(observation.responseRead),
      'MISSING_RESPONSE_READ', frame.id);
  }
  const associations = new Map<string, CapturedRowRead>();
  for (const association of observation.rows) {
    const row = contentRows.find(row => row.rowKey === association.rowKey);
    const read = reads.get(association.requestId);
    ensure(row && read && !associations.has(association.rowKey)
      && read.sources.some(source => source.sourceId === association.sourceId),
    'WRONG_ROW_READ', association.rowKey);
    ensure(matchesDisplayResource(row, association) && !!association.resource.contentRevision,
      'WRONG_ROW_RESOURCE', association.rowKey);
    // The common pre-write fixture mapper must supply private presentation.
    // Unknown and private no-store strings are not an installable replay input.
    ensure(!requiresCommonRow(read, association) || commonRows.has(association.rowKey),
      'COMMON_FIXTURE_REQUIRED', association.rowKey);
    associations.set(association.rowKey, association);
  }
  ensure(contentRows.every(row => associations.has(row.rowKey)), 'MISSING_ROW_READ', frame.id);
  const used = new Set(observation.rows.map(row => row.requestId));
  if (observation.responseRead) used.add(observation.responseRead.requestId);
  ensure([...reads.keys()].every(id => used.has(id)), 'UNREFERENCED_READ', frame.id);
}

function matchesDisplayResource(row: SearchResultRowData, association: CapturedRowRead) {
  return row.resource?.sourceId === association.sourceId && row.resource.id === association.resource.id
    && row.resource.kind === association.resource.kind;
}

export function admitTransitionReads(
  replay: PrototypeSearchReplay, actions: ReadonlyMap<string, CapturedActionInterval>,
) {
  const calls = new Set<string>();
  const completed = new Map<string, CapturedReadOperation>();
  for (const transition of replay.transitions) {
    const action = actions.get(transition.id);
    ensure(action, 'ORIGINAL_ACTION_REQUIRED', transition.id);
    const sourceIndex = replay.frames.findIndex(frame => frame.id === transition.fromFrameId);
    const available = new Set(replay.frames.slice(0, sourceIndex + 1)
      .flatMap(frame => frame.readObservation?.reads.map(read => read.requestId) ?? []));
    const started = new Set(transition.requestIds);
    ensure(started.size === transition.requestIds.length
      && transition.requestIds.every(id => !calls.has(id) && !available.has(id)),
    'DUPLICATE_READ_CALL', transition.id);
    const originalCalls: string[] = [];
    action.actions.forEach((original, index) => {
      ensure(original.sequence === action.fromSequence + index + 1
        && original.identity === replay.identity.readIdentity && !original.truncated,
      'WRONG_ORIGINAL_ACTION_SCOPE', transition.id);
      for (const call of original.calls) {
        ensure(call.identity === original.identity && call.locale === replay.identity.locale
          && call.query === original.query && call.mode === original.mode && call.filter === original.filter
          && (call.outcome !== 'pending' || original.outcome === 'cancelled'),
        'WRONG_ORIGINAL_CALL', call.requestId);
        originalCalls.push(call.requestId);
        if (call.outcome === 'succeeded') {
          const read = call.responseRead;
          ensure(read && ['requestId', 'identity', 'query', 'mode', 'filter', 'locale', 'cursor', 'refresh']
            .every(field => read[field as keyof CapturedReadOperation] === call[field as keyof typeof call])
            && new Set(read.sources.map(source => source.sourceId)).size === read.sources.length,
          'MISSING_OPERATION_RESPONSE', call.requestId);
          completed.set(call.requestId, read);
        } else ensure(call.responseRead === null, 'WRONG_OPERATION_RESPONSE', call.requestId);
      }
    });
    ensure(originalCalls.length === started.size && originalCalls.every((id, index) =>
      id === transition.requestIds[index]), 'WRONG_ORIGINAL_CALLS', transition.id);
    transition.requestIds.forEach(id => calls.add(id));
    for (const frameId of transition.frameIds) {
      const frame = replay.frames.find(frame => frame.id === frameId)!;
      for (const read of frame.readObservation?.reads ?? []) {
        const response = completed.get(read.requestId);
        ensure(available.has(read.requestId) || started.has(read.requestId) && response,
          'WRONG_RESPONSE_READ', frame.id);
        ensure(!response || capturedReadKey(read) === capturedReadKey(response),
          'WRONG_OPERATION_RESPONSE', read.requestId);
      }
    }
  }
}
