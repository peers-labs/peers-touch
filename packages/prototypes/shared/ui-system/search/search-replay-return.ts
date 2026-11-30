/** Select the exact Return edge of the accepted original Open, never a query. */
import type { OpenRequest, ReplayInput } from './search-replay.types';
import { replayIdentity } from './search-replay.types';
import { ensure } from './search-replay-schema';

export function replayReturnFrame(replay: ReplayInput, request: OpenRequest) {
  const identity = replayIdentity(replay);
  const before = replay.frames.find(frame => frame.id === request.frameId);
  ensure(request.captureId === identity.captureId && request.generation === identity.generation
    && request.actorId === identity.actorId && request.activationId === identity.activationId
    && before?.revision === request.frameRevision
    && before.targets.some(target => target === request.target),
  'STALE_RETURN', 'accepted Open no longer belongs to this capture');
  if (!('identity' in replay)) return { frame: before, selection: request.saved.selectedKey,
    scrollTop: request.saved.scrollTop };
  const target = request.target;
  ensure('originalRequestId' in target && target.originalRequestId,
    'UNRECORDED_ACTION', 'return from local navigation');
  const open = replay.opens.find(open => open.frameId === before.id && open.rowKey === target.rowKey
    && open.originalRequestId === target.originalRequestId && open.readRequestId === target.readRequestId
    && open.outcome === 'accepted');
  const returned = open?.returned;
  const frame = returned && replay.frames.find(frame => frame.id === returned.frameId);
  ensure(returned && frame && frame.revision > before.revision
    && request.saved.frameId === before.id && request.saved.query === returned.context.query
    && request.saved.filterId === returned.context.filter
    && request.saved.selectedKey === returned.context.selectedRowKey
    && Math.abs(request.saved.scrollTop - returned.context.scrollTop) <= 1
    && frame.presentation.model.query === returned.context.query && frame.filter === returned.context.filter
    && frame.presentation.model.selectedKey === returned.context.selectedRowKey
    && Math.abs((frame.presentation.model.scrollTop ?? NaN) - returned.context.scrollTop) <= 1,
  'WRONG_ORIGINAL_RETURN', target.rowKey);
  return { frame, selection: returned.context.selectedRowKey, scrollTop: returned.context.scrollTop };
}
