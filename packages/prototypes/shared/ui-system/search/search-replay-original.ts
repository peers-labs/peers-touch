/** Assemble only the frozen observations named by the original final report. */
import type {
  ArtifactRef, CapturedFrame, CapturedTarget, CommonContentObject, MessagingProjection,
  PrototypeSearchReplay, RecordedTransition, OriginalReplayRequirements,
} from './search-replay.types';
import type { SocialProjection } from './search-replay-social.types';
import { artifactDigest, artifactKey, ReplayArtifacts, type ReplayJson } from './search-replay-artifacts';
import { artifactRefSchema, checkInputBudget, diagnosticPresentation, ensure,
  originalRequirementsSchema } from './search-replay-schema';
import { capturedRows } from './search-replay-reads';
import { sameJson } from './search-replay-actions';
import { originalMessagingFields } from './search-replay-chat-common';
import { originalSocialFields } from './search-replay-social-common';

const object = (value: unknown, detail: string): ReplayJson => {
  ensure(value && typeof value === 'object' && !Array.isArray(value), 'INVALID_ORIGINAL_JOURNAL', detail);
  return value as ReplayJson;
};
const list = (value: unknown, detail: string): ReplayJson[] => {
  ensure(Array.isArray(value), 'INVALID_ORIGINAL_JOURNAL', detail);
  return value.map(item => object(item, detail));
};
const reference = (value: unknown): ArtifactRef => {
  artifactRefSchema(value, 'original journal reference');
  return value as ArtifactRef;
};
const id = (value: unknown, detail: string): string => {
  ensure(typeof value === 'string' && !!value, 'INVALID_ORIGINAL_JOURNAL', detail);
  return value;
};
function returnMatches(before: ReplayJson, after: ReplayJson) {
  return ['selected', 'selectedRowKey', 'anchor', 'anchorRowKey'].every(field => !!before[field])
    && Array.isArray(before.items) && before.items.length > 0
    && ['query', 'filter', 'selected', 'selectedRowKey', 'activeDescendant', 'items', 'anchor', 'anchorRowKey']
      .every(field => sameJson(before[field], after[field]))
    && ['scrollTop', 'anchorTop'].every(field => typeof before[field] === 'number'
      && typeof after[field] === 'number' && Number.isFinite(before[field]) && Number.isFinite(after[field])
      && Math.abs((before[field] as number) - (after[field] as number)) <= 1);
}

function resultPresentation(value: unknown) {
  const presentation = diagnosticPresentation(value);
  const model = { ...presentation.model };
  delete model.selectedKey;
  return { ...presentation, model };
}

export async function assembleOriginalReplay(reportRef: ArtifactRef, artifacts: ReplayArtifacts) {
  const report = await artifacts.load(reportRef, 'report');
  ensure(report.artifactKind === 'acceptance-gate-evidence-report'
    && report.gateId === reportRef.gateId && report.gate === reportRef.gateId
    && reportRef.path === `reports/${reportRef.gateId}.json`
    && ['PASS', 'FAIL', 'BLOCKED'].includes(String(report.status)),
  'ORIGINAL_FINAL_REPORT_REQUIRED', reportRef.path);
  const runtime = object(report.runtime, 'original runtime');
  const search = object(runtime.search, 'original Search');
  const record = object(search.originalReplay, 'original journal export');
  const journalRef = reference(record.journalRef);
  const journal = await artifacts.load(journalRef);
  const fixture = object(journal.fixture, 'original fixture');
  const inputRef = reference(fixture.inputRef);
  ensure(record.kind === 'original-operation-observations' && record.state === 'recorded'
    && journal.artifactKind === 'search-original-journal' && sameJson(record.inputRef, inputRef)
    && Array.isArray(journal.gaps) && record.gapCount === journal.gaps.length,
  'INVALID_ORIGINAL_JOURNAL', journalRef.path);
  ensure(journal.gaps.length === 0, 'ORIGINAL_REPLAY_GAPS', JSON.stringify(journal.gaps));
  const input = await artifacts.load(inputRef);
  const scope = object(input.scope, 'original input scope');
  const actors = object(scope.actors, 'original actors');
  const actor = object(actors.alice, 'original viewer');
  const source = object(scope.source, 'original source');
  originalRequirementsSchema(scope.replayRequirements, 'original pre-write requirements');
  const requirements = scope.replayRequirements as OriginalReplayRequirements;
  ensure(requirements.scriptId === reportRef.gateId
    && new Set(requirements.operations.map(step => step.id)).size === requirements.operations.length
    && new Set(requirements.assertions).size === requirements.assertions.length
    && requirements.assertions.every(name => list(report.assertions, 'original assertions')
      .some(assertion => assertion.name === name && assertion.passed === true)),
  'ORIGINAL_REQUIRED_TRACE', 'missing original script state');
  const manifest = object(report.manifest, 'original runtime manifest');
  const sourceIdentity = object(runtime.sourceIdentity, 'original source identity');
  const binary = object(sourceIdentity.binary, 'original binary');
  const cell = object(sourceIdentity.runtimeCell, 'original runtime cell');
  const cellSource = object(cell.source, 'original runtime source');
  ensure(input.artifactKind === 'search-common-fixture-input'
    && scope.workspaceId === reportRef.workspaceId && scope.gateId === reportRef.gateId
    && scope.runId === reportRef.runId && scope.suiteRunId === manifest.runId
    && sameJson(source, manifest.source) && sameJson(source, sourceIdentity.orchestrator)
    && /^[a-f0-9]{40}$/.test(String(source.commit))
    && /^(?:clean|sha256:[a-f0-9]{64})$/.test(String(source.workspaceDigest))
    && cell.artifactKind === 'acceptance-runtime-cell-manifest' && cell.gateId === reportRef.gateId
    && cell.state === 'LEASED' && cellSource.commit === source.commit
    && cellSource.workspaceDigest === source.workspaceDigest && binary.sourceCommit === source.commit
    && /^[a-f0-9]{64}$/.test(String(binary.sha256)) && cellSource.binarySha256 === binary.sha256
    && list(report.assertions, 'original assertions').some(assertion =>
      assertion.name === 'source_build_runtime_identity' && assertion.passed === true),
  'WRONG_ORIGINAL_SOURCE_IDENTITY', reportRef.path);
  ensure(sameJson(scope.identityRef, fixture.identityRef), 'WRONG_COMMON_IDENTITY', journalRef.path);
  const originalFrames = list(journal.frames, 'original frames');
  const entries = list(journal.entries, 'original entries');
  const transitions = list(journal.transitions, 'original transitions');
  ensure(originalFrames.length > 0 && originalFrames.length <= 64 && entries.length <= 64
    && transitions.length <= 64 && record.frameCount === originalFrames.length
    && record.entryCount === entries.length && record.transitionCount === transitions.length,
  'INVALID_ORIGINAL_JOURNAL', 'original counts');
  const byRef = new Map<string, CapturedFrame>();
  const originals = new Map<string, ReplayJson>();
  const names = new Set<string>();
  const themes = new Set<string>();
  const locales = new Set<string>();
  const frames: CapturedFrame[] = [];
  for (const [index, entry] of originalFrames.entries()) {
    const frameRef = reference(entry.frameRef), ownerRef = reference(entry.ownerObservationRef);
    const original = await artifacts.load(frameRef), owner = await artifacts.load(ownerRef);
    const draft = object(owner.draft, 'original draft');
    const environment = object(original.environment, 'original environment');
    const viewport = object(original.viewport, 'original viewport');
    const name = id(entry.name, 'frame name');
    ensure(original.artifactKind === 'search-original-frame' && sameJson(original.inputRef, inputRef)
      && sameJson(original.ownerObservationRef, ownerRef) && sameJson(entry.viewport, viewport)
      && !names.has(name) && !byRef.has(artifactKey(frameRef)) && owner.identity === actor.readIdentity
      && ['light', 'dark'].includes(String(environment.theme))
      && ['width', 'height'].every(field => Number.isSafeInteger(viewport[field])
        && (viewport[field] as number) > 0),
    'WRONG_ORIGINAL_FRAME', name);
    const read = owner.readObservation === null ? null : object(owner.readObservation, 'original reads');
    if (read) for (const operation of list(read.reads, 'original read vector')) {
      locales.add(id(operation.locale, 'original read locale'));
    }
    if (environment.locale) locales.add(id(environment.locale, 'original document locale'));
    themes.add(String(environment.theme)); names.add(name);
    const presentation = diagnosticPresentation(original.presentation);
    const page = owner.page === null ? null : object(owner.page, 'original page');
    const frame: CapturedFrame = {
      id: name, revision: index + 1, mode: draft.mode as CapturedFrame['mode'],
      filter: draft.mode === 'functions' ? 'functions' : id(draft.filter, 'original filter'),
      viewport: viewport as CapturedFrame['viewport'], presentation,
      readObservation: read === null ? null : {
        responseRead: read.responseRead, reads: read.reads, rows: read.rows,
      } as CapturedFrame['readObservation'],
      nativeObservationRef: frameRef, targets: [],
      ...(page?.nextCursor ? { continuation: id(page.nextCursor, 'original continuation') } : {}),
    };
    const content = capturedRows(frame).filter(row => row.kind !== 'function');
    const displayedQuery = draft.mode === 'functions' ? draft.query : owner.query;
    ensure(presentation.model.query === draft.query && presentation.model.displayedQuery === displayedQuery
      && presentation.model.status === owner.status
      && sameJson(content.map(row => ({
        rowKey: row.rowKey, sourceId: row.resource?.sourceId, id: row.resource?.id, kind: row.resource?.kind,
      })), original.displayedRows),
    'WRONG_ORIGINAL_FRAME', name);
    byRef.set(artifactKey(frameRef), frame); originals.set(name, original); frames.push(frame);
  }
  ensure(themes.size === 1 && locales.size === 1 && ['en', 'en-US', 'zh-CN'].includes([...locales][0]),
    'ORIGINAL_ENVIRONMENT_REQUIRED', 'mixed or missing theme/locale');
  const captureId = `${reportRef.runId}:${journalRef.sha256}`;
  // Generation/revision address this inert Portal capture, not Native Open UUIDs.
  const generation = 1;
  const replay: PrototypeSearchReplay = {
    version: 1, identity: {
      captureId, nativeCommit: source.commit as string, sourceDigest: source.workspaceDigest as string,
      nativeBuildDigest: binary.sha256 as string, reportRef, reportStatus: report.status as 'PASS' | 'FAIL' | 'BLOCKED',
      actorId: id(actor.actorId, 'viewer'), activationId: String(actor.sessionEpoch),
      readIdentity: id(actor.readIdentity, 'read identity'), fixtureEpoch: id(scope.fixtureEpoch, 'fixture epoch'),
      fixtureKind: 'synthetic-acceptance', scenarioId: reportRef.gateId, scriptId: reportRef.gateId,
      generation, viewport: frames[0].viewport!, locale: [...locales][0], theme: [...themes][0] as 'light' | 'dark',
      exportPolicy: 'fixture-presentation-only',
    }, integrity: { assembledBy: 'device-search-journey', verifiedArtifacts: artifacts.verified },
    initialFrameId: frames[0].id, frames, objects: [], transitions: [], opens: [],
    originalTrajectory: { requirements, bindings: [] },
    commonFixture: { inputRef, rows: [], objects: [] },
  };
  const samples = list(input.samples, 'original samples');
  const receiptRefs = listRefs(fixture.receiptRefs), readbackRefs = listRefs(fixture.readbackRefs);
  const receipts = await Promise.all(receiptRefs.map(async ref => ({ ref, data: await artifacts.load(ref) })));
  const readbacks = await Promise.all(readbackRefs.map(async ref => ({ ref, data: await artifacts.load(ref) })));
  for (const frame of frames) for (const association of frame.readObservation?.rows ?? []) {
    const read = frame.readObservation!.reads.find(read => read.requestId === association.requestId);
    if (!read?.sources.find(source => source.sourceId === association.sourceId)?.noStore) continue;
    const hash = await artifactDigest(new TextEncoder().encode(association.resource.id));
    const matches = receipts.filter(item => item.data.resourceIdSha256 === hash);
    ensure(matches.length === 1, 'WRONG_COMMON_RECEIPT', association.rowKey);
    const receipt = matches[0], sample = samples.find(sample => sample.sampleKey === receipt.data.sampleKey);
    const readback = readbacks.filter(item => item.data.sampleKey === sample?.sampleKey);
    ensure(sample && readback.length === 1, 'WRONG_COMMON_RECEIPT', association.rowKey);
    const parent = sample.parentKey ? receipts.find(item => item.data.sampleKey === sample.parentKey) : undefined;
    replay.commonFixture!.rows.push({
      frameId: frame.id, rowKey: association.rowKey, sampleKey: id(sample.sampleKey, 'sample'),
      receiptRef: receipt.ref, readbackRef: readback[0].ref,
      ...(parent ? { parentReceiptRef: parent.ref } : {}),
      ownerObservationRef: reference(originals.get(frame.id)!.ownerObservationRef),
    });
  }
  for (const entry of entries) {
    const frame = byRef.get(artifactKey(reference(entry.frameRef)));
    ensure(frame && sameJson(entry.ownerObservationRef, originals.get(frame.id)!.ownerObservationRef)
      && capturedRows(frame).some(row => row.rowKey === entry.rowKey)
      && !frame.targets.some(target => target.rowKey === entry.rowKey),
    'WRONG_ORIGINAL_ENTRY', String(entry.name));
    const objectKey = id(entry.name, 'original object');
    if (entry.kind === 'function-navigation') {
      const navigationRef = reference(entry.navigationRef);
      await artifacts.load(navigationRef);
      const destination = { kind: 'settings' as const, group: 'general' as const, section: 'privacy' as const };
      frame.targets.push({ frameId: frame.id, rowKey: id(entry.rowKey, 'function row'), objectKey,
        binding: 'prototype.settings', navigationSequence: entry.navigationSequence as number,
        navigationRef, destination });
      replay.objects.push({ kind: 'settings', objectKey, revision: navigationRef.sha256,
        destination: { group: destination.group, section: destination.section }, provenance: [navigationRef] });
      continue;
    }
    const targetRef = reference(entry.targetObservationRef), openRef = reference(entry.originalOpenRef);
    const observed = await artifacts.load(targetRef), opened = await artifacts.load(openRef);
    const operation = object(opened.observation, 'original Open observation');
    const originalOwner = await artifacts.load(reference(entry.ownerObservationRef));
    const beforeRef = reference(entry.beforeObservationRef);
    const before = await artifacts.load(beforeRef);
    const beforeOwner = await artifacts.load(reference(before.ownerObservationRef));
    const originalFrame = originals.get(frame.id)!;
    const beforeContext = object(before.context, 'original click context');
    const selectedRow = capturedRows(frame).find(row => row.rowKey === entry.rowKey);
    const anchorRow = capturedRows(frame).find(row => row.rowKey === beforeContext.anchorRowKey);
    ensure(before.artifactKind === 'search-original-operation-frame'
      && sameJson(before.frameRef, entry.frameRef) && sameJson(before.inputRef, inputRef)
      && sameJson(beforeRef, opened.beforeObservationRef)
      && beforeOwner.open === true
      && ['open', 'currentIntent', 'identity', 'draft', 'query', 'mode', 'filter', 'status', 'readObservation', 'textDigests', 'page']
        .every(field => sameJson(originalOwner[field], beforeOwner[field]))
      && sameJson(resultPresentation(before.presentation), resultPresentation(originalFrame.presentation))
      && sameJson(before.displayedRows, originalFrame.displayedRows)
      && sameJson(before.viewport, originalFrame.viewport) && sameJson(before.environment, originalFrame.environment)
      && beforeContext.query === frame.presentation.model.query && beforeContext.filter === frame.filter
      && beforeContext.selectedRowKey === entry.rowKey && selectedRow?.resource?.id === beforeContext.selected
      && anchorRow?.resource?.id === beforeContext.anchor
      && sameJson(beforeContext.items, capturedRows(frame).map(row => ({
        rowKey: row.rowKey, ...(row.resource ? { id: row.resource.id, sourceId: row.resource.sourceId } : {}),
      }))),
    'WRONG_ORIGINAL_OPERATION_FRAME', String(entry.name));
    const association = frame.readObservation?.rows.find(row => row.rowKey === entry.rowKey);
    const read = frame.readObservation?.reads.find(read => read.requestId === association?.requestId);
    const resolved = object(operation.resolved, 'original resolve');
    const returned = await artifacts.load(reference(entry.returnRef));
    const returnedFrame = byRef.get(artifactKey(reference(entry.returnFrameRef)));
    const returnedOriginal = returnedFrame && originals.get(returnedFrame.id);
    const returnedOwnerRef = reference(returned.returnOwnerObservationRef);
    const returnedOwner = await artifacts.load(returnedOwnerRef);
    const context = object(returned.context, 'original return context');
    ensure(returned.artifactKind === 'search-original-return'
      && sameJson(returned.frameRef, entry.frameRef) && sameJson(returned.originalOpenRef, openRef)
      && sameJson(returned.beforeObservationRef, beforeRef)
      && returned.originalRequestId === entry.originalRequestId
      && returnedFrame && returnedOriginal
      && sameJson(returned.returnFrameRef, entry.returnFrameRef)
      && sameJson(returned.returnFrameRef, returnedFrame.nativeObservationRef)
      && sameJson(returnedOriginal.ownerObservationRef, returnedOwnerRef)
      && sameJson(returned.owner, returnedOwner)
      && sameJson(returned.displayedRows, returnedOriginal.displayedRows)
      && sameJson(returned.context && object(returned.context, 'Return context').after, returnedOriginal.context)
      && sameJson(returned.screenshot, returnedOriginal.screenshot)
      && sameJson(returned.dom, returnedOriginal.dom)
      && returnedFrame.revision > frame.revision
      && sameJson(context.before, before.context) && sameJson(context.before, entry.returnContext)
      && returnMatches(object(context.before, 'before Return'), object(context.after, 'after Return'))
      && object(returned.owner, 'returned owner').identity === actor.readIdentity
      && object(returned.owner, 'returned owner').query === originalOwner.query
      && object(returned.owner, 'returned owner').filter === originalOwner.filter
      && opened.artifactKind === 'search-original-open' && observed.accepted === true
      && observed.originalRequestId === entry.originalRequestId && observed.identity === actor.readIdentity,
    'WRONG_ORIGINAL_RETURN', String(entry.name));
    const previousReads = new Set(frame.readObservation?.reads.map(read => read.requestId));
    for (const row of returnedFrame.readObservation?.rows ?? []) {
      const read = returnedFrame.readObservation!.reads.find(read => read.requestId === row.requestId);
      if (read?.sources.find(source => source.sourceId === row.sourceId)?.noStore)
        ensure(!previousReads.has(row.requestId), 'WRONG_ORIGINAL_RETURN', 'reused no-store read');
    }
    ensure(sameJson(opened.frameRef, entry.frameRef) && opened.rowKey === entry.rowKey
      && association && read && operation.requestId === entry.originalRequestId
      && operation.identity === actor.readIdentity && operation.phase === 'original-target'
      && operation.outcome === 'opened' && operation.generation === observed.generation
      && operation.sourceId === association.sourceId && sameJson(operation.rowRead, association)
      && sameJson(operation.read, read) && sameJson(operation.resource, association.resource)
      && sameJson(resolved.resource, observed.resolved) && resolved.resolverBinding === observed.resolverBinding,
    'WRONG_ORIGINAL_OPEN', String(entry.name));
    const originalDestination = object(observed.destination, 'original destination');
    const target = { frameId: frame.id, rowKey: id(entry.rowKey, 'content row'), objectKey,
      binding: observed.resolverBinding, originalRequestId: entry.originalRequestId,
      sourceId: observed.sourceId, readRequestId: observed.readRequestId,
      requested: observed.requested, resolved: observed.resolved,
      destination: observed.resolverBinding === 'messaging.device.open' ? originalDestination
        : { kind: 'social', postId: originalDestination.postId,
          ...(originalDestination.commentId !== undefined ? { commentId: originalDestination.commentId } : {}) },
    } as CapturedTarget;
    ensure(target.binding === 'messaging.device.open' || target.binding === 'social.device.open'
      || target.binding === 'social.station.public.open', 'UNSUPPORTED_ORIGINAL_TARGET', objectKey);
    const bodies = list(entry.bodies, 'original body bindings') as CommonContentObject['bodies'];
    const texts = new Map<string, string>();
    for (const body of bodies) {
      const sample = samples.find(sample => sample.sampleKey === body.sampleKey);
      ensure(sample && typeof sample.text === 'string' && !texts.has(body.id),
        'WRONG_COMMON_ROW', body.id);
      texts.set(body.id, sample.text);
    }
    const provenance = [openRef, targetRef];
    const originalContext = { originalRequestId: target.originalRequestId, frameId: frame.id,
      readRequestId: target.readRequestId, rowKey: target.rowKey,
      destination: target.destination, resolved: target.resolved, provenance };
    const fields = { objectKey, actorId: replay.identity.actorId, activationId: replay.identity.activationId,
      revision: target.resolved.contentRevision, authorityNamespace: target.resolved.authorityNamespace,
      sourceId: target.sourceId, retention: observed.retention, completeness: 'opened-context-complete', provenance };
    replay.objects.push(target.binding === 'messaging.device.open'
      ? { ...fields, kind: 'messaging', openedBy: [originalContext],
        ...originalMessagingFields(observed, texts) } as MessagingProjection
      : { ...fields, kind: 'social', noStore: observed.noStore,
        openedBy: [{ ...originalContext, originalGeneration: observed.generation }],
        ...originalSocialFields(observed, texts) } as SocialProjection);
    frame.targets.push(target);
    replay.commonFixture!.objects!.push({ objectKey, originalRequestId: target.originalRequestId,
      targetObservationRef: targetRef, bodies });
    replay.opens.push({ captureId, generation, actorId: replay.identity.actorId,
      activationId: replay.identity.activationId, frameId: frame.id, rowKey: target.rowKey,
      originalRequestId: target.originalRequestId, readRequestId: target.readRequestId, outcome: 'accepted',
      originalResolveRef: openRef, originalOpenRef: openRef, destinationRefs: [targetRef],
      returned: { frameId: returnedFrame.id, originalReturnRef: reference(entry.returnRef),
        beforeObservationRef: beforeRef, ownerObservationRef: returnedOwnerRef,
        context: { query: String(object(context.after, 'returned context').query),
          filter: String(object(context.after, 'returned context').filter),
          selectedRowKey: id(object(context.after, 'returned context').selectedRowKey, 'returned selection'),
          scrollTop: object(context.after, 'returned context').scrollTop as number } } });
  }
  for (const transition of transitions) {
    const from = byRef.get(artifactKey(reference(transition.fromFrameRef)));
    const refs = listRefs(transition.frameRefs);
    const destinations = refs.map(ref => byRef.get(artifactKey(ref)));
    ensure(from && destinations.every(Boolean), 'WRONG_ORIGINAL_TRANSITION', String(transition.name));
    replay.transitions.push({ id: id(transition.name, 'transition'), generation,
      fromFrameId: from.id, fromFrameRevision: from.revision,
      frameIds: destinations.map(frame => frame!.id), intent: transition.intent,
      requestIds: transition.requestIds, outcome: transition.outcome,
      nativeActionRef: reference(transition.nativeActionRef),
      nativeObservationRefs: listRefs(transition.nativeObservationRefs) } as RecordedTransition);
  }
  let previous = -1;
  for (const step of requirements.operations) {
    const matches = entries.map((entry, index) => ({ entry, index })).filter(item => item.entry.name === step.id);
    ensure(matches.length === 1 && matches[0].index > previous,
      'ORIGINAL_REQUIRED_TRACE', step.id);
    const { entry, index } = matches[0]; previous = index;
    const frame = byRef.get(artifactKey(reference(entry.frameRef)))!;
    const target = frame.targets.find(target => target.rowKey === entry.rowKey);
    ensure(target, 'ORIGINAL_REQUIRED_TRACE', step.id);
    if (step.kind === 'function-navigation') {
      ensure(target.binding === 'prototype.settings' && target.rowKey === step.rowKey,
        'ORIGINAL_REQUIRED_TRACE', step.id);
    } else {
      const mapping = replay.commonFixture!.objects!.find(mapping => mapping.objectKey === target.objectKey);
      const body = mapping?.bodies.find(body => body.sampleKey === step.sampleKey);
      ensure(target.binding !== 'prototype.settings' && body?.id === target.requested.id
        && replay.opens.some(open => open.originalRequestId === target.originalRequestId
          && open.frameId === frame.id && open.rowKey === target.rowKey && open.returned),
      'ORIGINAL_REQUIRED_TRACE', step.id);
    }
    replay.originalTrajectory!.bindings.push({ stepId: step.id, frameId: frame.id, rowKey: target.rowKey,
      ...(target.binding === 'prototype.settings' ? { navigationSequence: target.navigationSequence }
        : { originalRequestId: target.originalRequestId }) });
  }
  // Prime the references that common/action/function admission will consume,
  // without cloning or resetting the shared byte budget.
  const refs = new Map<string, ArtifactRef>();
  const collect = (value: unknown) => {
    if (!value || typeof value !== 'object') return;
    if ('artifactKind' in value && value.artifactKind === 'acceptance-artifact-ref') {
      const ref = reference(value); refs.set(artifactKey(ref), ref);
    } else Object.values(value).forEach(collect);
  };
  [replay.frames, replay.objects, replay.opens, replay.transitions, replay.commonFixture, fixture.identityRef]
    .forEach(collect);
  for (const ref of refs.values()) await artifacts.load(ref);
  checkInputBudget(replay);
  return replay;
}
function listRefs(value: unknown): ArtifactRef[] {
  ensure(Array.isArray(value), 'INVALID_ORIGINAL_JOURNAL', 'original reference list');
  return value.map(reference);
}
