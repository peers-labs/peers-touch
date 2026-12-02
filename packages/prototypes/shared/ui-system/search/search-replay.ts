/** Portal admission: closed schemas first, then owner/request relationships. */
import type { SearchSurfaceCapture } from '@peers-touch/ui-composite';
import type {
  ArtifactRef, CapturedFrame, CapturedReadOperation, MessagingDestination, ReplayInput, RecordedIntent,
  PrototypeSearchReplay,
} from './search-replay.types';
import { replayIdentity } from './search-replay.types';
import { supportsSettingsDestination } from '../settings/SettingsFeature';
import {
  ensure, checkInputBudget, presentationSchema, nativeEnvelopeSchema, demoEnvelopeSchema,
} from './search-replay-schema';
import { admitFrameReads, admitTransitionReads, capturedResourceKey as resourceKey,
  capturedRowRead, capturedRows } from './search-replay-reads';
import {
  approvedCommonRows, approvedRecordedActions, admitPreparedMessagingObject, admitPreparedSocialObject,
  admitPreparedFunctionTarget,
  admitPreparedOriginalTrajectory,
} from './search-replay-common';
import { admitSocialObject, admitSocialTarget } from './search-replay-social';
export { ReplayAdmissionError, diagnosticPresentation } from './search-replay-schema';

export function admitPresentation(value: unknown): asserts value is SearchSurfaceCapture {
  checkInputBudget(value);
  presentationSchema(value, 'presentation');
  const capture = value as SearchSurfaceCapture;
  const rows = [...capture.model.groups.flatMap(group => group.rows),
    ...(capture.model.recentItems ?? []), ...(capture.model.quickFunctions ?? [])];
  ensure(rows.length <= 512, 'OVER_BUDGET', 'frame rows');
  ensure(new Set(rows.map(row => row.rowKey)).size === rows.length, 'DUPLICATE_ROW', 'frame');
  ensure(new Set(capture.model.filters.map(filter => filter.id)).size === capture.model.filters.length,
    'DUPLICATE_FILTER', 'frame');
}
const refKey = (ref: ArtifactRef) => JSON.stringify([
  ref.workspaceId, ref.gateId, ref.runId, ref.path, ref.sha256, ref.mediaType,
]);
const includesRef = (refs: ArtifactRef[], ref: ArtifactRef) => refs.some(item => refKey(item) === refKey(ref));
const destinationKey = (destination: MessagingDestination) => JSON.stringify(destination.kind === 'thread'
  ? ['thread', destination.conversationId, destination.rootId, destination.replyId]
  : ['conversation', destination.conversationId, destination.messageId ?? null]);

export function admitReplay(value: unknown): ReplayInput {
  checkInputBudget(value);
  const demo = !!value && typeof value === 'object'
    && (value as { kind?: unknown }).kind === 'prototype-search-demo';
  (demo ? demoEnvelopeSchema : nativeEnvelopeSchema)(value, 'replay');
  // Cast only after every required slot and nested value passed its schema.
  const input = value as ReplayInput;
  const identity = replayIdentity(input);
  const objects = new Map<string, ReplayInput['objects'][number]>();
  const conversationIds = new Set<string>();
  for (const projection of input.objects) {
    ensure(!objects.has(projection.objectKey), 'DUPLICATE_OBJECT', projection.objectKey);
    if (projection.kind === 'messaging') {
      ensure(projection.actorId === identity.actorId && projection.activationId === identity.activationId,
        'WRONG_ACTOR', projection.objectKey);
      // Native objects are complete per-Open windows, not a merged conversation.
      // Each window still needs its own verified original operation below.
      if (demo) ensure(!conversationIds.has(projection.conversation.id),
        'DUPLICATE_CONVERSATION', projection.conversation.id);
      conversationIds.add(projection.conversation.id);
      const messages = new Set(projection.messages.map(message => message.id));
      ensure(messages.size === projection.messages.length, 'DUPLICATE_MESSAGE', projection.objectKey);
      for (const [rootId, replies] of Object.entries(projection.threads)) {
        ensure(messages.has(rootId), 'MISSING_ANCHOR', rootId);
        ensure(new Set(replies.map(reply => reply.id)).size === replies.length, 'DUPLICATE_REPLY', rootId);
      }
    } else if (projection.kind === 'social') {
      ensure(!demo && projection.actorId === identity.actorId && projection.activationId === identity.activationId,
        'WRONG_ACTOR', projection.objectKey);
      admitPreparedSocialObject(input as PrototypeSearchReplay, projection);
      admitSocialObject(projection);
    } else ensure(supportsSettingsDestination(projection.destination.group, projection.destination.section),
      'UNSUPPORTED_DESTINATION', projection.objectKey);
    objects.set(projection.objectKey, projection);
  }
  const frames = new Map<string, ReplayInput['frames'][number]>();
  const issuedReads = new Map<string, CapturedReadOperation>();
  for (const frame of input.frames) {
    ensure(!frames.has(frame.id), 'DUPLICATE_FRAME', frame.id);
    admitPresentation(frame.presentation);
    const rows = capturedRows(frame);
    if (!demo) admitFrameReads(input as PrototypeSearchReplay, frame as CapturedFrame, issuedReads,
      approvedCommonRows(input as PrototypeSearchReplay, frame as CapturedFrame));
    const keys = new Set<string>();
    for (const target of frame.targets) {
      const row = rows.find(row => row.rowKey === target.rowKey);
      const projection = objects.get(target.objectKey);
      ensure(row && projection && !keys.has(target.rowKey) && target.frameId === frame.id,
        'INVALID_TARGET', target.rowKey);
      keys.add(target.rowKey);
      if (target.binding === 'prototype.settings') {
        admitPreparedFunctionTarget(input as PrototypeSearchReplay, target);
        ensure(projection.kind === 'settings' && row.kind === 'function'
          && projection.destination.group === target.destination.group
          && projection.destination.section === target.destination.section
          && supportsSettingsDestination(target.destination.group, target.destination.section),
        'WRONG_OBJECT', target.rowKey);
        continue;
      }
      if (target.binding === 'social.device.open' || target.binding === 'social.station.public.open') {
        ensure(projection.kind === 'social', 'WRONG_OBJECT', target.rowKey);
        admitSocialTarget(input as PrototypeSearchReplay, frame as CapturedFrame, target, projection);
        continue;
      }
      const destination = target.destination;
      ensure(destination.kind === 'conversation' || destination.kind === 'thread',
        'WRONG_OBJECT', target.rowKey);
      ensure(projection.kind === 'messaging'
        && projection.conversation.id === destination.conversationId, 'WRONG_OBJECT', target.rowKey);
      const anchor = destination.kind === 'thread' ? destination.rootId : destination.messageId;
      ensure(anchor === undefined || projection.messages.some(message => message.id === anchor),
        'MISSING_ANCHOR', target.rowKey);
      if (destination.kind === 'thread') ensure(projection.threads[destination.rootId]
        ?.some(reply => reply.id === destination.replyId), 'MISSING_REPLY', target.rowKey);
      if (target.binding === 'messaging.device.open') {
        const rowRead = capturedRowRead(frame as CapturedFrame, target.rowKey);
        ensure(rowRead?.requestId === target.readRequestId
          && rowRead.sourceId === target.sourceId
          && resourceKey(rowRead.resource) === resourceKey(target.requested),
        'WRONG_TARGET_READ', target.rowKey);
        const resolved = target.resolved;
        ensure('openedBy' in projection && row.resource?.sourceId === target.sourceId
          && projection.sourceId === target.sourceId && row.resource.id === resolved.id
          && row.resource.kind === resolved.kind && resolved.conversationId === destination.conversationId
          && resolved.authorityNamespace === projection.authorityNamespace,
        'WRONG_SOURCE', target.rowKey);
        const messageId = destination.kind === 'thread' ? destination.replyId : destination.messageId;
        ensure(messageId === undefined
          ? resolved.kind === 'conversation' && resolved.id === destination.conversationId
            && resolved.messageId === undefined && resolved.anchor === undefined
          : resolved.kind === 'message' && resolved.id === messageId
            && (resolved.messageId === undefined || resolved.messageId === messageId)
            && (!resolved.anchor || resolved.anchor.kind === 'message' && resolved.anchor.id === messageId),
        'WRONG_RESOLVED_ANCHOR', target.rowKey);
        const selectedOpen = !demo ? (input as PrototypeSearchReplay).opens.find(item =>
          item.originalRequestId === target.originalRequestId && item.frameId === frame.id
          && item.rowKey === target.rowKey) : undefined;
        if (selectedOpen?.outcome === 'accepted') {
          const contexts = projection.openedBy.filter(item => item.originalRequestId === target.originalRequestId);
          ensure(contexts.length === 1 && contexts[0].frameId === frame.id
            && contexts[0].readRequestId === target.readRequestId && contexts[0].rowKey === target.rowKey
            && destinationKey(contexts[0].destination) === destinationKey(destination)
            && resourceKey(contexts[0].resolved) === resourceKey(resolved),
          'WRONG_OPENED_CONTEXT', target.rowKey);
        }
      }
    }
    for (const refusal of frame.refusals ?? []) {
      ensure(rows.some(row => row.rowKey === refusal.rowKey) && !keys.has(refusal.rowKey),
        'INVALID_REFUSAL', refusal.rowKey);
      keys.add(refusal.rowKey);
      if (!demo) ensure(refusal.readRequestId === capturedRowRead(frame as CapturedFrame, refusal.rowKey)?.requestId,
        'WRONG_REFUSAL_READ', refusal.rowKey);
    }
    // Direct diagnostic captures still account for their explicit row set.
    // Final-report replay keeps all rows, but actions cover the original
    // pre-write script rather than the frame×row Cartesian product.
    if (demo || !(input as PrototypeSearchReplay).originalTrajectory)
      ensure(rows.every(row => keys.has(row.rowKey)), 'MISSING_TARGET', frame.id);
    frames.set(frame.id, frame);
  }
  ensure(frames.has(input.initialFrameId), 'MISSING_FRAME', input.initialFrameId);
  const transitionIds = new Set<string>();
  for (const transition of input.transitions) {
    const source = frames.get(transition.fromFrameId);
    ensure(source && !transitionIds.has(transition.id)
      && transition.generation === identity.generation && source.revision === transition.fromFrameRevision,
    'INVALID_TRANSITION', transition.id);
    ensure(input.transitions.filter(item => item.fromFrameId === transition.fromFrameId
      && sameIntent(item.intent, transition.intent)).length === 1, 'AMBIGUOUS_TRANSITION', transition.id);
    transitionIds.add(transition.id);
    const intent = transition.intent;
    if (intent.kind === 'more') ensure(source.presentation.model.hasMore
      && source.continuation === intent.continuation, 'WRONG_CONTINUATION', transition.id);
    if (intent.kind === 'filter') ensure(source.presentation.model.filters.some(item => item.id === intent.filterId),
      'UNKNOWN_FILTER', transition.id);
    let revision = -1;
    const destinations = new Set<string>();
    for (const id of transition.frameIds) {
      const frame = frames.get(id);
      ensure(frame && !destinations.has(id) && frame.revision > revision,
      'WRONG_RESPONSE_FRAME', transition.id);
      if (intent.kind === 'query') ensure(frame.presentation.model.query === intent.value,
        'WRONG_RESPONSE_QUERY', transition.id);
      else ensure(frame.presentation.model.query === source.presentation.model.query,
        'WRONG_RESPONSE_QUERY', transition.id);
      if (intent.kind === 'filter') {
        const selected = frame.presentation.model.filters.filter(item => item.active);
        ensure(selected.length === 1 && selected[0].id === intent.filterId,
          'WRONG_RESPONSE_FILTER', transition.id);
      }
      destinations.add(id); revision = frame.revision;
    }
    if ('nativeObservationRefs' in transition) {
      ensure(transition.nativeObservationRefs.length === transition.frameIds.length
        && transition.frameIds.every((id, index) => {
          const frame = frames.get(id)!;
          return 'nativeObservationRef' in frame
            && refKey(frame.nativeObservationRef) === refKey(transition.nativeObservationRefs[index]);
        }), 'WRONG_RESPONSE_OBSERVATION', transition.id);
    }
  }
  if (!demo) {
    const replay = input as PrototypeSearchReplay;
    admitPreparedOriginalTrajectory(replay);
    if (replay.originalTrajectory) {
      const { requirements, bindings } = replay.originalTrajectory;
      ensure(requirements.scriptId === replay.identity.scriptId
        && bindings.length === requirements.operations.length
        && new Set(requirements.operations.map(step => step.id)).size === requirements.operations.length,
      'ORIGINAL_REQUIRED_TRACE', 'requirements');
      for (const [index, step] of requirements.operations.entries()) {
        const binding = bindings[index];
        const frame = frames.get(binding.frameId);
        const target = frame?.targets.find(target => target.rowKey === binding.rowKey);
        ensure(binding.stepId === step.id && target, 'ORIGINAL_REQUIRED_TRACE', step.id);
        if (step.kind === 'function-navigation') ensure(target.binding === 'prototype.settings'
          && binding.rowKey === step.rowKey && binding.navigationSequence === target.navigationSequence
          && binding.originalRequestId === undefined, 'ORIGINAL_REQUIRED_TRACE', step.id);
        else {
          const open = replay.opens.find(open => open.frameId === binding.frameId
            && open.rowKey === binding.rowKey && open.originalRequestId === binding.originalRequestId);
          const mapping = replay.commonFixture?.objects?.find(object => object.objectKey === target.objectKey
            && object.originalRequestId === binding.originalRequestId);
          ensure('originalRequestId' in target && 'requested' in target
            && target.originalRequestId === binding.originalRequestId && binding.navigationSequence === undefined
            && open?.outcome === 'accepted' && open.returned
            && mapping?.bodies.some(body => body.sampleKey === step.sampleKey && body.id === target.requested.id),
          'ORIGINAL_REQUIRED_TRACE', step.id);
        }
      }
    }
    admitTransitionReads(replay, approvedRecordedActions(replay));
    const openIds = new Set<string>();
    for (const open of replay.opens) {
      const frame = frames.get(open.frameId);
      const target = frame?.targets.find(target => target.rowKey === open.rowKey);
      const refusal = frame?.refusals?.find(item => item.rowKey === open.rowKey
        && item.originalRequestId === open.originalRequestId);
      ensure(!openIds.has(open.originalRequestId) && open.captureId === identity.captureId
        && open.generation === identity.generation && open.actorId === identity.actorId
        && open.activationId === identity.activationId
        && open.readRequestId === (frame && capturedRowRead(frame as CapturedFrame, open.rowKey)?.requestId)
        && (target && 'originalRequestId' in target || refusal), 'STALE_OPEN_RECEIPT', open.rowKey);
      openIds.add(open.originalRequestId);
      if (open.returned) {
        const returned = frames.get(open.returned.frameId);
        const context = open.returned.context;
        ensure(returned && frame && returned.revision > frame.revision
          && returned.presentation.model.query === context.query && returned.filter === context.filter
          && returned.presentation.model.selectedKey === context.selectedRowKey
          && Math.abs((returned.presentation.model.scrollTop ?? NaN) - context.scrollTop) <= 1
          && capturedRows(returned).some(row => row.rowKey === context.selectedRowKey),
        'WRONG_ORIGINAL_RETURN', open.rowKey);
      } else if (replay.originalTrajectory && open.outcome === 'accepted')
        ensure(false, 'WRONG_ORIGINAL_RETURN', open.rowKey);
      if (!target) {
        ensure(refusal?.outcome === open.outcome && open.destinationRefs.length === 0,
          'WRONG_REFUSAL_RECEIPT', open.rowKey);
        continue;
      }
      ensure('originalRequestId' in target, 'STALE_OPEN_RECEIPT', open.rowKey);
      if (target.originalRequestId !== open.originalRequestId) continue; // Other explicitly recorded attempt.
      ensure(open.originalResolveRef, 'MISSING_RESOLVE', open.rowKey);
      if (open.outcome === 'accepted') {
        const projection = objects.get(target.objectKey)!;
        ensure(open.destinationRefs.length > 0 && 'provenance' in projection
          && open.destinationRefs.every(ref => includesRef(projection.provenance, ref)),
        'WRONG_DESTINATION_PROVENANCE', open.rowKey);
        if ((projection.kind === 'messaging' || projection.kind === 'social') && 'openedBy' in projection) {
          const context = projection.openedBy.find(item => item.originalRequestId === open.originalRequestId)!;
          ensure(context && open.originalResolveRef && includesRef(context.provenance, open.originalResolveRef)
            && includesRef(context.provenance, open.originalOpenRef)
            && open.destinationRefs.every(ref => includesRef(context.provenance, ref)),
          'WRONG_OPERATION_PROVENANCE', open.rowKey);
        } else ensure(includesRef(projection.provenance, open.originalOpenRef),
          'WRONG_OPERATION_PROVENANCE', open.rowKey);
      }
    }
    for (const frame of replay.frames) for (const target of frame.targets) {
      if (target.binding === 'prototype.settings') continue;
      ensure(replay.opens.some(open => open.originalRequestId === target.originalRequestId
        && open.frameId === frame.id && open.rowKey === target.rowKey), 'MISSING_OPEN_RECEIPT', target.rowKey);
    }
    for (const frame of replay.frames) for (const refusal of frame.refusals ?? []) {
      if (refusal.originalRequestId) ensure(replay.opens.some(open =>
        open.originalRequestId === refusal.originalRequestId && open.frameId === frame.id
        && open.rowKey === refusal.rowKey && open.outcome === refusal.outcome),
      'MISSING_REFUSAL_RECEIPT', refusal.rowKey);
    }
    for (const projection of replay.objects) if (projection.kind === 'messaging' || projection.kind === 'social') {
      const ids = new Set<string>();
      for (const context of projection.openedBy) {
        ensure(!ids.has(context.originalRequestId) && replay.opens.some(open =>
          open.originalRequestId === context.originalRequestId && open.outcome === 'accepted'
          && open.frameId === context.frameId && open.rowKey === context.rowKey
          && replay.frames.find(frame => frame.id === context.frameId)?.targets.some(target =>
            target.originalRequestId === context.originalRequestId && target.objectKey === projection.objectKey)),
        'UNBOUND_OPENED_CONTEXT', projection.objectKey);
        ids.add(context.originalRequestId);
      }
    }
    const receipts = new Set<string>();
    for (const receipt of replay.integrity.verifiedArtifacts) {
      ensure(receipt.sha256 === receipt.ref.sha256 && !receipts.has(refKey(receipt.ref)),
        'INVALID_INTEGRITY', receipt.ref.path);
      receipts.add(refKey(receipt.ref));
    }
    const verify = (item: unknown) => {
      if (!item || typeof item !== 'object') return;
      if ('artifactKind' in item) {
        const ref = item as ArtifactRef; // All reference slots were schema-validated.
        ensure(ref.workspaceId === replay.identity.reportRef.workspaceId && receipts.has(refKey(ref)),
          'UNVERIFIED_ARTIFACT', ref.path);
      } else Object.values(item).forEach(verify);
    };
    verify(replay.identity); verify(replay.frames); verify(replay.objects);
    verify(replay.transitions); verify(replay.opens);
    verify(replay.commonFixture);
    for (const projection of replay.objects) if (projection.kind === 'messaging') {
      admitPreparedMessagingObject(replay, projection);
    }
  }
  return input;
}
export function sameIntent(a: RecordedIntent, b: RecordedIntent) {
  return a.kind === b.kind && (a.kind === 'query' ? b.kind === 'query'
    && a.value === b.value && a.admitted === b.admitted : a.kind === 'filter' ? b.kind === 'filter'
      && a.filterId === b.filterId : a.kind === 'more' ? b.kind === 'more' && a.continuation === b.continuation : true);
}
