/** Consume original local function navigation; no ResourceRef or Open UUID. */
import type { ArtifactRef, CapturedTarget, PrototypeSearchReplay } from './search-replay.types';
import { capturedRows } from './search-replay-reads';
import { diagnosticPresentation, ensure, originalFunctionNavigationSchema } from './search-replay-schema';
import { sameJson } from './search-replay-actions';

type JsonObject = Record<string, unknown>;
const refKey = (ref: ArtifactRef) => JSON.stringify([
  ref.workspaceId, ref.gateId, ref.runId, ref.path, ref.sha256, ref.mediaType,
]);
export async function prepareRecordedFunctions(
  replay: PrototypeSearchReplay, load: (ref: ArtifactRef) => Promise<JsonObject>,
) {
  const sequences = new Set<number>();
  for (const frame of replay.frames) for (const target of frame.targets) {
    if (target.binding !== 'prototype.settings') continue;
    const operation = await load(target.navigationRef);
    originalFunctionNavigationSchema(operation, 'original local navigation');
    for (const [field, mediaType] of [['screenshot', 'image/png'], ['dom', 'text/html']] as const) {
      const ref = operation[field] as ArtifactRef;
      const report = replay.identity.reportRef;
      ensure(ref.workspaceId === report.workspaceId && ref.gateId === report.gateId
        && ref.runId === report.runId && ref.mediaType === mediaType,
      'WRONG_ORIGINAL_FUNCTION_CAPTURE', field);
    }
    const navigation = operation.navigation as JsonObject;
    const destination = operation.target as JsonObject;
    const before = await load(operation.beforeFrameRef as ArtifactRef);
    const owner = await load(operation.beforeOwnerRef as ArtifactRef);
    const draft = owner.draft as JsonObject | undefined;
    const readObservation = owner.readObservation as JsonObject | null;
    const projection = replay.objects.find(object => object.objectKey === target.objectKey);
    ensure(!sequences.has(target.navigationSequence)
      && navigation.sequence === target.navigationSequence
      && target.navigationSequence === ((owner.functionNavigationSequence as number | null) ?? 0) + 1
      && owner.identity === replay.identity.readIdentity && navigation.identity === owner.identity
      && owner.open === true && operation.rowKey === target.rowKey && navigation.rowKey === target.rowKey
      && refKey(operation.beforeFrameRef as ArtifactRef) === refKey(frame.nativeObservationRef)
      && before.artifactKind === 'search-original-frame'
      && sameJson(before.ownerObservationRef, operation.beforeOwnerRef)
      && draft && draft.query === frame.presentation.model.query && draft.mode === frame.mode
      && frame.filter === (draft.mode === 'functions' ? 'functions' : draft.filter)
      && sameJson(frame.readObservation, readObservation === null ? null : {
        responseRead: readObservation?.responseRead, reads: readObservation?.reads, rows: readObservation?.rows,
      })
      && sameJson(before.inputRef, operation.inputRef)
      && (!replay.commonFixture || refKey(operation.inputRef as ArtifactRef) === refKey(replay.commonFixture.inputRef)),
    'WRONG_ORIGINAL_FUNCTION', target.rowKey);
    const presentation = diagnosticPresentation(before.presentation);
    const originalFunctions = [...presentation.model.groups.flatMap(group => group.rows),
      ...(presentation.model.quickFunctions ?? []), ...(presentation.model.recentItems ?? [])]
      .filter(row => row.kind === 'function');
    ensure(sameJson(originalFunctions, capturedRows(frame).filter(row => row.kind === 'function'))
      && originalFunctions.some(row => row.rowKey === target.rowKey)
      && presentation.model.query === frame.presentation.model.query,
    'WRONG_ORIGINAL_FUNCTION_FRAME', target.rowKey);
    // Native's security tab and the existing Portal privacy section express
    // this one supported destination. Other local functions need their own
    // observed, explicit mapping; the Settings allowlist alone is not proof.
    ensure(navigation.rowKey === 'function:security'
      && sameJson(navigation.destination, { page: 'settings', tab: 'security' })
      && destination.page === 'settings' && destination.tab === 'security' && destination.group === 'general'
      && target.destination.group === 'general' && target.destination.section === 'privacy'
      && projection?.kind === 'settings' && projection.destination.group === target.destination.group
      && projection.destination.section === target.destination.section
      && projection.provenance.some(ref => refKey(ref) === refKey(target.navigationRef)),
    'UNSUPPORTED_ORIGINAL_FUNCTION_DESTINATION', target.rowKey);
    sequences.add(target.navigationSequence);
  }
}
export type CapturedFunctionTarget = Extract<CapturedTarget, { binding: 'prototype.settings' }>;
