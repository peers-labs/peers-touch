/** Verify original action artifacts through the existing byte-checked loader. */
import type {
  ArtifactRef, CapturedActionInterval, PrototypeSearchReplay,
} from './search-replay.types';
import { ensure, originalActionSchema } from './search-replay-schema';

type JsonObject = Record<string, unknown>;
const refKey = (ref: ArtifactRef) => JSON.stringify([
  ref.workspaceId, ref.gateId, ref.runId, ref.path, ref.sha256, ref.mediaType,
]);
export function sameJson(a: unknown, b: unknown): boolean {
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length
    && a.every((value, index) => sameJson(value, b[index]));
  if (a && typeof a === 'object') return !!b && typeof b === 'object' && !Array.isArray(b)
    && Object.keys(a).length === Object.keys(b).length
    && Object.entries(a).every(([key, value]) => Object.hasOwn(b, key)
      && sameJson(value, (b as JsonObject)[key]));
  return a === b;
}

export async function prepareRecordedActions(
  replay: PrototypeSearchReplay, load: (ref: ArtifactRef) => Promise<JsonObject>,
) {
  const actions = new Map<string, CapturedActionInterval>();
  for (const transition of replay.transitions) {
    const action = await load(transition.nativeActionRef);
    originalActionSchema(action, 'original action');
    const interval = action as unknown as CapturedActionInterval;
    const source = replay.frames.find(frame => frame.id === transition.fromFrameId);
    const destination = replay.frames.find(frame => frame.id === transition.frameIds.at(-1));
    ensure(source && destination && transition.frameIds.length === 1
      && refKey(action.beforeFrameRef as ArtifactRef) === refKey(source.nativeObservationRef)
      && refKey(action.afterFrameRef as ArtifactRef) === refKey(destination.nativeObservationRef)
      && sameJson(interval.intent, transition.intent) && interval.outcome === transition.outcome
      && sameJson(interval.requestIds, transition.requestIds)
      && (!replay.commonFixture
        || refKey(action.inputRef as ArtifactRef) === refKey(replay.commonFixture.inputRef)),
    'WRONG_ORIGINAL_ACTION', transition.id);
    const beforeFrame = await load(action.beforeFrameRef as ArtifactRef);
    const afterFrame = await load(action.afterFrameRef as ArtifactRef);
    const beforeOwner = await load(action.beforeOwnerRef as ArtifactRef);
    const afterOwner = await load(action.afterOwnerRef as ArtifactRef);
    ensure([beforeFrame, afterFrame].every(frame => frame.artifactKind === 'search-original-frame'
      && sameJson(frame.inputRef, action.inputRef))
      && sameJson(beforeFrame.ownerObservationRef, action.beforeOwnerRef)
      && sameJson(afterFrame.ownerObservationRef, action.afterOwnerRef)
      && beforeOwner.identity === replay.identity.readIdentity
      && afterOwner.identity === replay.identity.readIdentity,
    'WRONG_ORIGINAL_ACTION_SCOPE', transition.id);
    const prior = beforeOwner.actionObservation as JsonObject | null;
    const last = afterOwner.actionObservation as JsonObject | null;
    const history = afterOwner.actionHistory;
    ensure(Array.isArray(history) && last
      && interval.fromSequence === (prior?.sequence ?? 0)
      && interval.toSequence === last.sequence
      && Number.isSafeInteger(afterOwner.actionHistoryFloor)
      && (afterOwner.actionHistoryFloor as number) <= interval.fromSequence
      && interval.toSequence > interval.fromSequence
      && interval.toSequence - interval.fromSequence === interval.actions.length
      && sameJson(interval.actions, [...history, last].filter(item =>
        item.sequence > interval.fromSequence && item.sequence <= interval.toSequence))
      && sameJson(last.intent, interval.intent) && last.outcome === interval.outcome,
    'INCOMPLETE_ORIGINAL_ACTION', transition.id);
    for (const [frame, owner] of [[source, beforeOwner], [destination, afterOwner]] as const) {
      const observed = owner.readObservation as JsonObject | null;
      ensure(sameJson(frame.readObservation, observed === null ? null : {
        responseRead: observed?.responseRead, reads: observed?.reads, rows: observed?.rows,
      }), 'WRONG_ORIGINAL_ACTION_FRAME', transition.id);
    }
    actions.set(transition.id, interval);
  }
  return actions;
}
