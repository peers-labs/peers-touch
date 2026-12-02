/** Synthetic source checks for the actual report/journal loader, never proof. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { messagingReplayFixture } from './search-replay-chat.fixture';
import { socialReplayFixture } from './search-replay-social.fixture';
import { approvedObservationFrame, prepareCommonFixture, prepareOriginalReplay } from './search-replay-common';
import { admitReplay } from './search-replay';
import { artifactDigest } from './search-replay-artifacts';
import { decodeSearchTransport } from './search-replay-transport';
import type { ArtifactRef, OriginalReplayRequirements } from './search-replay.types';
import { loadNativeReplay } from './search-replay-loader';
import { replayReturnFrame } from './search-replay-return';
import { replayIdentity } from './search-replay.types';

async function originalFixture(social?: 'private' | 'public', originalOpenId = 'original-open',
  operations?: OriginalReplayRequirements['operations']) {
  const requirements: OriginalReplayRequirements = { version: 1, scriptId: 'unit',
    assertions: ['original-state'],
    operations: operations ?? [{ id: 'open-root', kind: 'content-open', sampleKey: social ? 'comment-1' : 'root' }] };
  const input = social ? await socialReplayFixture(social === 'private', true, '', requirements)
    : await messagingReplayFixture(false, requirements);
  const originalOpenRef = input.replay.opens[0].originalOpenRef;
  const addOriginal = async (path: string, value: unknown) => {
    const ref = await input.addArtifact(path, value);
    input.replay.integrity.verifiedArtifacts.push({ ref, sha256: ref.sha256 });
    return ref;
  };
  const frame = input.replay.frames[0];
  frame.presentation.model.selectedKey = 'opaque';
  frame.presentation.model.scrollTop = 4;
  const association = frame.readObservation!.rows[0];
  const readOperation = frame.readObservation!.responseRead!;
  const ownerRef = frame.nativeObservationRef;
  const source = { commit: input.replay.identity.nativeCommit, workspaceDigest: input.replay.identity.sourceDigest };
  const fixtureInput = decodeSearchTransport(JSON.parse(new TextDecoder().decode(
    await input.readArtifact(input.replay.commonFixture!.inputRef),
  )));
  const scope = fixtureInput.scope as Record<string, any>;
  const context = { query: readOperation.query, filter: readOperation.filter,
    selected: association.resource.id, selectedRowKey: association.rowKey,
    activeDescendant: 'row-opaque', items: [{ id: association.resource.id,
      sourceId: association.sourceId, rowKey: association.rowKey }],
    scrollTop: 4, anchor: association.resource.id, anchorRowKey: association.rowKey, anchorTop: 40 };
  const owner = { identity: input.replay.identity.readIdentity, open: true,
    draft: { query: readOperation.query, mode: readOperation.mode, filter: readOperation.filter },
    query: readOperation.query, mode: readOperation.mode, filter: readOperation.filter, status: 'ready',
    readObservation: { ...frame.readObservation, missingRows: [] }, page: { nextCursor: '' } };
  await input.rewrite(ownerRef, value => Object.assign(value, owner));
  const frameRef = await addOriginal('original-frame.json', {
    artifactKind: 'search-original-frame', inputRef: input.replay.commonFixture!.inputRef,
    ownerObservationRef: ownerRef, presentation: frame.presentation,
    displayedRows: [{ rowKey: association.rowKey, sourceId: association.sourceId,
      id: association.resource.id, kind: association.resource.kind }],
    viewport: { width: 1024, height: 800 }, environment: { theme: 'light', locale: 'en' },
    context, screenshot: 'original.png', dom: 'original.html',
  });
  const beforeRef = await addOriginal('original-before-open.json', {
    artifactKind: 'search-original-operation-frame', inputRef: input.replay.commonFixture!.inputRef,
    frameRef, ownerObservationRef: ownerRef, presentation: frame.presentation,
    displayedRows: [{ rowKey: association.rowKey, sourceId: association.sourceId,
      id: association.resource.id, kind: association.resource.kind }],
    viewport: { width: 1024, height: 800 }, environment: { theme: 'light', locale: 'en' },
    context, screenshot: 'original-before.png', dom: 'original-before.html',
  });
  await input.rewrite(originalOpenRef, value => Object.assign(value, {
    artifactKind: 'search-original-open', frameRef, beforeObservationRef: beforeRef, rowKey: association.rowKey,
    observation: { requestId: originalOpenId, generation: 7, identity: input.replay.identity.readIdentity,
      phase: 'original-target', outcome: 'opened', sourceId: association.sourceId, rowRead: association,
      read: readOperation, resource: association.resource, resolved: {
        resource: association.resource, resolverBinding: frame.targets[0].binding,
      } },
  }));
  const returnOwner = decodeSearchTransport(JSON.parse(new TextDecoder().decode(await input.readArtifact(ownerRef))));
  const returnReads = returnOwner.readObservation as Record<string, any>;
  returnReads.reads.forEach((read: Record<string, any>) => { read.requestId = 'returned-' + read.requestId; });
  returnReads.responseRead.requestId = 'returned-' + returnReads.responseRead.requestId;
  returnReads.rows.forEach((row: Record<string, any>) => { row.requestId = 'returned-' + row.requestId; });
  const hashes = returnOwner.textDigests as Record<string, any> | undefined;
  hashes?.rows.forEach((hash: Record<string, any>) => { hash.rowRead.requestId = 'returned-' + hash.rowRead.requestId; });
  const returnOwnerRef = await addOriginal('returned-owner.json', returnOwner);
  const returnFrameRef = await addOriginal('returned-frame.json', {
    artifactKind: 'search-original-frame', inputRef: input.replay.commonFixture!.inputRef,
    ownerObservationRef: returnOwnerRef, presentation: frame.presentation,
    displayedRows: [{ rowKey: association.rowKey, sourceId: association.sourceId,
      id: association.resource.id, kind: association.resource.kind }],
    viewport: { width: 1024, height: 800 }, environment: { theme: 'light', locale: 'en' },
    context, screenshot: 'return.png', dom: 'return.html',
  });
  const returnRef = await addOriginal('original-return.json', {
    artifactKind: 'search-original-return', originalRequestId: 'original-open',
    originalOpenRef, frameRef, beforeObservationRef: beforeRef, owner: returnOwner,
    returnFrameRef, returnOwnerObservationRef: returnOwnerRef,
    displayedRows: [{ rowKey: association.rowKey, sourceId: association.sourceId,
      id: association.resource.id, kind: association.resource.kind }],
    context: { before: context, after: context }, screenshot: 'return.png', dom: 'return.html',
  });
  const mapping = input.replay.commonFixture!.objects![0];
  const entry = { name: 'open-root', rowKey: 'opaque', frameRef, ownerObservationRef: ownerRef,
    beforeObservationRef: beforeRef,
    originalRequestId: 'original-open', originalOpenRef,
    targetObservationRef: input.targetObservationRef, returnRef, returnFrameRef,
    returnContext: context, bodies: mapping.bodies };
  const journal = { artifactKind: 'search-original-journal',
    fixture: { inputRef: input.replay.commonFixture!.inputRef, identityRef: scope.identityRef,
      receiptRefs: mapping.bodies.map(body => body.receiptRef),
      readbackRefs: mapping.bodies.map(body => body.readbackRef), referenceRefs: [] },
    frames: [{ name: 'before-open', frameRef, ownerObservationRef: ownerRef,
      viewport: { width: 1024, height: 800 } }, { name: 'returned-frame', frameRef: returnFrameRef,
      ownerObservationRef: returnOwnerRef, viewport: { width: 1024, height: 800 } }],
    entries: [entry], transitions: [], gaps: [],
  };
  const journalRef = await addOriginal('journal.json', journal);
  const record = { kind: 'original-operation-observations', state: 'recorded',
    inputRef: input.replay.commonFixture!.inputRef, journalRef,
    frameCount: 2, entryCount: 1, transitionCount: 0, gapCount: 0 };
  const report = { artifactKind: 'acceptance-gate-evidence-report', gate: 'unit', gateId: 'unit', status: 'FAIL',
    runtime: { search: { originalReplay: record }, sourceIdentity: {
      orchestrator: source, binary: { sourceCommit: source.commit, sha256: input.replay.identity.nativeBuildDigest },
      runtimeCell: { artifactKind: 'acceptance-runtime-cell-manifest', gateId: 'unit', state: 'LEASED',
        source: { ...source, binarySha256: input.replay.identity.nativeBuildDigest } },
    } }, manifest: { runId: 'suite', source },
    assertions: [{ name: 'source_build_runtime_identity', passed: true }, { name: 'original-state', passed: true }] };
  const reportRef: ArtifactRef = { ...input.replay.identity.reportRef, path: 'reports/unit.json' };
  let reportBytes: Uint8Array<ArrayBuffer>;
  const refreshReport = async () => {
    reportBytes = new TextEncoder().encode(JSON.stringify(report));
    reportRef.sha256 = await artifactDigest(reportBytes);
  };
  await refreshReport();
  const read = vi.fn(async (ref: ArtifactRef) => ref.path === reportRef.path
    ? reportBytes : input.readArtifact(ref));
  return { input, report, reportRef, refreshReport, read, frameRef, beforeRef, returnRef,
    returnFrameRef, returnOwnerRef, journalRef,
    mutateJournal: async (mutate: (value: Record<string, any>) => void) => {
      await input.rewrite(journalRef, mutate); record.journalRef = journalRef; await refreshReport();
    } };
}

async function originalFunctionFixture(withQuery = false) {
  const fixture = await originalFixture(undefined, 'original-open', [
    { id: 'functions-before-open', kind: 'function-navigation', rowKey: 'function:security' },
    ...(withQuery ? [{ id: 'functions-after-open', kind: 'function-navigation' as const,
      rowKey: 'function:security' }] : []),
  ]);
  const inputRef = fixture.input.replay.commonFixture!.inputRef;
  const identity = fixture.input.replay.identity.readIdentity;
  const add = async (path: string, value: unknown) => {
    const ref = await fixture.input.addArtifact(path, value);
    fixture.input.replay.integrity.verifiedArtifacts.push({ ref, sha256: ref.sha256 });
    return ref;
  };
  const createFrame = async (name: string, query: string, navigationSequence: number,
    actionObservation: Record<string, unknown> | null) => {
    const ownerRef = await add(`${name}-owner.json`, {
      open: true, identity, functionNavigationSequence: navigationSequence,
      draft: { query, mode: 'functions', filter: 'messages' },
      query: '', mode: 'suggest', filter: 'messages', status: 'idle', readObservation: null, page: null,
      actionObservation, actionHistory: [], actionHistoryFloor: 0,
    });
    const frameRef = await add(`${name}-frame.json`, {
      artifactKind: 'search-original-frame', inputRef, ownerObservationRef: ownerRef,
      presentation: { labels: {}, theme: {}, model: {
        query, displayedQuery: query, status: 'idle', functionsMode: true,
        isProgressive: false, opening: false, showEmpty: false, hasMore: false,
        groupTitleKey: 'functions', pendingSources: [], coverage: [],
        filters: [{ id: 'functions', labelKey: 'Functions', active: true }],
        groups: [{ key: 'functions', labelKey: 'Functions', rows: [
          { rowKey: 'function:security', kind: 'function', title: 'Privacy' },
        ] }],
      } },
      displayedRows: [], viewport: { width: 1024, height: 800 },
      environment: { theme: 'light', locale: 'en' },
      context: {}, screenshot: `${name}.png`, dom: `${name}.html`,
    });
    const navigationRef = await add(`${name}-navigation.json`, {
      artifactKind: 'search-original-function-navigation', inputRef,
      beforeFrameRef: frameRef, beforeOwnerRef: ownerRef,
      action: 'original-semantic-row-click', rowKey: 'function:security',
      navigation: { sequence: navigationSequence + 1, identity, rowKey: 'function:security',
        outcome: 'executed', destination: { page: 'settings', tab: 'security' } },
      target: { page: 'settings', tab: 'security', group: 'general' },
      screenshot: { ...inputRef, path: `${name}-target.png`, mediaType: 'image/png' },
      dom: { ...inputRef, path: `${name}-target.html`, mediaType: 'text/html' },
    });
    return { frame: { name, frameRef, ownerObservationRef: ownerRef,
      viewport: { width: 1024, height: 800 } },
    entry: { name: `${name}-open`, kind: 'function-navigation', rowKey: 'function:security',
      frameRef, ownerObservationRef: ownerRef, navigationRef, navigationSequence: navigationSequence + 1 },
    ownerRef, navigationRef };
  };
  const before = await createFrame('functions-before', '隐私', 4, null);
  const frames = [before.frame], entries = [before.entry], transitions: Record<string, unknown>[] = [];
  let after: Awaited<ReturnType<typeof createFrame>> | undefined;
  let actionRef: ArtifactRef | undefined;
  if (withQuery) {
    const intent = { kind: 'query', value: 'Privacy', admitted: true };
    const action = { sequence: 1, identity, intent, query: 'Privacy', mode: 'functions',
      filter: 'messages', calls: [], outcome: 'settled', errorKey: null, truncated: false };
    after = await createFrame('functions-after', 'Privacy', 5, action);
    actionRef = await add('functions-query.json', {
      artifactKind: 'search-original-action', inputRef,
      beforeFrameRef: before.frame.frameRef, afterFrameRef: after.frame.frameRef,
      beforeOwnerRef: before.ownerRef, afterOwnerRef: after.ownerRef,
      fromSequence: 0, toSequence: 1, intent, actions: [action], requestIds: [], outcome: 'settled',
    });
    frames.push(after.frame); entries.push(after.entry);
    transitions.push({ name: 'functions-query', fromFrameRef: before.frame.frameRef,
      frameRefs: [after.frame.frameRef], nativeActionRef: actionRef,
      nativeObservationRefs: [after.frame.frameRef], intent, requestIds: [], outcome: 'settled' });
  }
  const record = fixture.report.runtime.search.originalReplay;
  record.frameCount = frames.length; record.entryCount = entries.length; record.transitionCount = transitions.length;
  await fixture.mutateJournal(value => {
    value.frames = frames; value.entries = entries; value.transitions = transitions;
    value.fixture.receiptRefs = []; value.fixture.readbackRefs = [];
  });
  return { ...fixture, before, after, actionRef };
}

afterEach(() => vi.unstubAllGlobals());
describe('original final report and frozen journal assembly', () => {
  async function adjacentObservations(defect?: 'owner' | 'read' | 'context' | 'environment') {
    const fixture = await originalFunctionFixture();
    const original = decodeSearchTransport(JSON.parse(new TextDecoder().decode(
      await fixture.input.readArtifact(fixture.before.frame.frameRef),
    )));
    const owner = decodeSearchTransport(JSON.parse(new TextDecoder().decode(
      await fixture.input.readArtifact(fixture.before.ownerRef),
    )));
    if (defect === 'owner') owner.functionNavigationSequence = 3;
    if (defect === 'read') owner.readObservation = { responseRead: null, reads: [], rows: [] };
    const ownerRef = await fixture.input.addArtifact('adjacent-owner.json', owner);
    original.ownerObservationRef = ownerRef;
    original.screenshot = 'adjacent.png'; original.dom = 'adjacent.html';
    if (defect === 'context') original.context = { scrollTop: 1 };
    if (defect === 'environment') original.environment = { theme: 'light', locale: 'en-US' };
    const frameRef = await fixture.input.addArtifact('adjacent-frame.json', original);
    fixture.report.runtime.search.originalReplay.frameCount++;
    await fixture.mutateJournal(value => value.frames.unshift({
      name: 'adjacent-observation', frameRef, ownerObservationRef: ownerRef,
      viewport: { width: 1024, height: 800 },
    }));
    return fixture;
  }
  it('advances to the adjacent original operation only after complete unchanged observation admission', async () => {
    const fixture = await adjacentObservations();
    const replay = admitReplay(await prepareOriginalReplay(fixture.reportRef, fixture.read));
    if (!('identity' in replay)) throw new Error('native replay required');
    expect(replay.frames).toHaveLength(2);
    expect(replay.frames[0].targets).toEqual([]);
    expect(approvedObservationFrame(replay, replay.frames[0])).toBe(replay.frames[1]);
    expect(replay.frames[1].targets[0].navigationRef).toEqual(fixture.before.navigationRef);
    expect(approvedObservationFrame(replay, replay.frames[1])).toBe(replay.frames[1]);
    replay.frames[1].presentation.model.query = 'changed after admission';
    expect(() => approvedObservationFrame(replay, replay.frames[0])).toThrow('ORIGINAL_OBSERVATION_REQUIRED');
  });
  it.each(['owner', 'read', 'context'] as const)(
    'does not cross a changed original %s even when the displayed text is identical', async defect => {
      const fixture = await adjacentObservations(defect);
      const replay = await prepareOriginalReplay(fixture.reportRef, fixture.read);
      expect(replay.frames[0].presentation).toEqual(replay.frames[1].presentation);
      expect(approvedObservationFrame(replay, replay.frames[0])).toBe(replay.frames[0]);
    },
  );
  it('rejects mixed original environments rather than using an unchanged presentation', async () => {
    const fixture = await adjacentObservations('environment');
    await expect(prepareOriginalReplay(fixture.reportRef, fixture.read)).rejects.toThrow('ORIGINAL_ENVIRONMENT_REQUIRED');
  });
  it('rejects reordered caller frames instead of certifying them as adjacent original observations', async () => {
    const fixture = await adjacentObservations();
    const replay = await prepareOriginalReplay(fixture.reportRef, fixture.read);
    const reordered = structuredClone(replay);
    reordered.frames.reverse();
    await expect(prepareCommonFixture(reordered, fixture.read)).rejects.toThrow('WRONG_ORIGINAL_OBSERVATION_ORDER');
  });
  it('retains the complete fresh Return frame without requiring all its rows to be opened again', async () => {
    const fixture = await originalFixture('private');
    const replay = await prepareOriginalReplay(fixture.reportRef, fixture.read);
    expect(() => admitReplay(replay)).not.toThrow();
    const before = replay.frames[0], after = replay.frames[1];
    expect(after.presentation.model.groups).toEqual(before.presentation.model.groups);
    expect(after.readObservation!.responseRead!.requestId).toBe('returned-original-read');
    expect(after.targets).toEqual([]);
    const result = replayReturnFrame(replay, { id: 10, ...replayIdentity(replay),
      frameId: before.id, frameRevision: before.revision, target: before.targets[0],
      saved: { query: 'pre-write', filterId: 'social', functionsMode: false,
        selectedKey: 'opaque', scrollTop: 4, frameId: before.id } });
    expect(result.frame).toBe(after);
    expect(result.selection).toBe('opaque');
    expect(result.scrollTop).toBe(4);
  });
  it.each(['frame', 'owner', 'read', 'screenshot', 'rows', 'uuid', 'before'])(
    'rejects a Return with changed %s even with an empty declared gap list', async defect => {
      const fixture = await originalFixture();
      await fixture.input.rewrite(fixture.returnRef, value => {
        if (defect === 'frame') value.returnFrameRef = fixture.frameRef;
        if (defect === 'owner') value.returnOwnerObservationRef = fixture.frameRef;
        if (defect === 'read') value.owner.readObservation.responseRead.requestId = 'unrelated-read';
        if (defect === 'screenshot') value.screenshot = 'another-capture.png';
        if (defect === 'rows') value.displayedRows = [];
        if (defect === 'uuid') value.originalRequestId = 'another-open';
        if (defect === 'before') value.beforeObservationRef = fixture.frameRef;
      });
      await fixture.mutateJournal(value => { value.entries[0].returnRef = fixture.returnRef; });
      await expect(prepareOriginalReplay(fixture.reportRef, fixture.read)).rejects.toThrow('WRONG_ORIGINAL_RETURN');
    },
  );
  it('rejects a missing required state even if the original report says PASS', async () => {
    const fixture = await originalFixture();
    fixture.report.status = 'PASS';
    fixture.report.assertions.pop();
    await fixture.refreshReport();
    await expect(prepareOriginalReplay(fixture.reportRef, fixture.read)).rejects.toThrow('ORIGINAL_REQUIRED_TRACE');
  });
  it('rejects a reused no-store read even when the Return owner and frame agree', async () => {
    const fixture = await originalFixture('private');
    const previousOwner = decodeSearchTransport(JSON.parse(new TextDecoder().decode(
      await fixture.input.readArtifact(fixture.input.replay.frames[0].nativeObservationRef))));
    await fixture.input.rewrite(fixture.returnOwnerRef, value => Object.assign(value, previousOwner));
    await fixture.input.rewrite(fixture.returnFrameRef, value => { value.ownerObservationRef = fixture.returnOwnerRef; });
    await fixture.input.rewrite(fixture.returnRef, value => {
      value.owner = previousOwner; value.returnOwnerObservationRef = fixture.returnOwnerRef;
      value.returnFrameRef = fixture.returnFrameRef;
    });
    await fixture.mutateJournal(value => {
      value.frames[1].frameRef = fixture.returnFrameRef;
      value.frames[1].ownerObservationRef = fixture.returnOwnerRef;
      value.entries[0].returnFrameRef = fixture.returnFrameRef;
      value.entries[0].returnRef = fixture.returnRef;
    });
    await expect(prepareOriginalReplay(fixture.reportRef, fixture.read)).rejects.toThrow('WRONG_ORIGINAL_RETURN');
  });
  it('rejects reordered required actions even when all observations exist', async () => {
    const fixture = await originalFunctionFixture(true);
    await fixture.mutateJournal(value => { value.entries.reverse(); });
    await expect(prepareOriginalReplay(fixture.reportRef, fixture.read)).rejects.toThrow('ORIGINAL_REQUIRED_TRACE');
  });
  it.each(['delete', 'shrink', 'binding', 'return'])('rejects changed prepared trajectory: %s', async defect => {
    const fixture = await originalFixture();
    const replay = await prepareOriginalReplay(fixture.reportRef, fixture.read);
    if (defect === 'delete') delete replay.originalTrajectory;
    if (defect === 'shrink') replay.originalTrajectory!.requirements.operations = [];
    if (defect === 'binding') replay.originalTrajectory!.bindings[0].frameId = replay.frames[1].id;
    if (defect === 'return') delete replay.opens[0].returned;
    expect(() => admitReplay(replay)).toThrow();
  });
  it('keeps the actual click selection separate from the immutable result frame', async () => {
    const fixture = await originalFixture();
    await fixture.input.rewrite(fixture.frameRef, value => {
      value.context.selectedRowKey = null; value.presentation.model.selectedKey = null;
    });
    await fixture.input.rewrite(fixture.beforeRef, value => {
      value.frameRef = fixture.frameRef; value.presentation.model.selectedKey = 'opaque';
    });
    await fixture.input.rewrite(fixture.input.originalOpenRef, value => {
      value.frameRef = fixture.frameRef; value.beforeObservationRef = fixture.beforeRef;
    });
    await fixture.input.rewrite(fixture.returnRef, value => {
      value.frameRef = fixture.frameRef; value.originalOpenRef = fixture.input.originalOpenRef;
      value.beforeObservationRef = fixture.beforeRef;
    });
    await fixture.mutateJournal(value => {
      value.frames[0].frameRef = fixture.frameRef; value.entries[0].frameRef = fixture.frameRef;
      value.entries[0].beforeObservationRef = fixture.beforeRef;
      value.entries[0].originalOpenRef = fixture.input.originalOpenRef;
      value.entries[0].returnRef = fixture.returnRef;
    });
    const replay = await prepareOriginalReplay(fixture.reportRef, fixture.read);
    expect(replay.frames).toHaveLength(2);
    expect(() => admitReplay(replay)).not.toThrow();
  });
  it.each(['row', 'read', 'text', 'viewport', 'environment', 'context-order', 'selected-resource', 'anchor'])(
    'rejects changed %s in the actual click frame', async defect => {
      const fixture = await originalFixture();
      await fixture.input.rewrite(fixture.beforeRef, value => {
        if (defect === 'row') value.context.selectedRowKey = 'another-row';
        if (defect === 'read') value.displayedRows[0].sourceId = 'another-source';
        if (defect === 'text') value.presentation.model.groups[0].rows[0].title = 'changed';
        if (defect === 'viewport') value.viewport.width = 520;
        if (defect === 'environment') value.environment.theme = 'dark';
        if (defect === 'context-order') value.context.items[0].sourceId = 'another-source';
        if (defect === 'selected-resource') value.context.selected = 'another-resource';
        if (defect === 'anchor') value.context.anchor = 'another-resource';
      });
      await fixture.input.rewrite(fixture.input.originalOpenRef,
        value => { value.beforeObservationRef = fixture.beforeRef; });
      await fixture.mutateJournal(value => {
        value.entries[0].beforeObservationRef = fixture.beforeRef;
        value.entries[0].originalOpenRef = fixture.input.originalOpenRef;
      });
      await expect(prepareOriginalReplay(fixture.reportRef, fixture.read))
        .rejects.toThrow('WRONG_ORIGINAL_OPERATION_FRAME');
    },
  );
  it('assembles original function navigation with its actual sequence and no content Open', async () => {
    const fixture = await originalFunctionFixture();
    const replay = await prepareOriginalReplay(fixture.reportRef, fixture.read);
    expect(replay.frames[0].targets[0]).toMatchObject({
      binding: 'prototype.settings', navigationSequence: 5,
      destination: { kind: 'settings', group: 'general', section: 'privacy' },
    });
    expect(replay.opens).toEqual([]);
    expect(replay.frames[0].presentation.model.displayedQuery).toBe('隐私');
    expect(() => admitReplay(replay)).not.toThrow();
  });
  it.each(['stale-display', 'retained-content'])(
    'refuses original local function %s with an empty content owner', async defect => {
      const fixture = await originalFunctionFixture();
      await fixture.input.rewrite(fixture.before.frame.frameRef, value => {
        if (defect === 'stale-display') value.presentation.model.displayedQuery = '';
        if (defect === 'retained-content') {
          value.presentation.model.groups[0].rows.push({
            rowKey: 'private', kind: 'moment', title: 'retained private body',
            resource: { id: 'post-1', kind: 'social-post', sourceId: 'private-source' },
          });
        }
      });
      await fixture.mutateJournal(value => { value.frames[0].frameRef = fixture.before.frame.frameRef; });
      await expect(prepareOriginalReplay(fixture.reportRef, fixture.read)).rejects.toThrow('WRONG_ORIGINAL_FRAME');
    },
  );
  it.each(['failed', 'scope', 'sequence', 'destination'])(
    'rejects original function %s through the report loader', async defect => {
      const fixture = await originalFunctionFixture();
      await fixture.input.rewrite(fixture.before.navigationRef, value => {
        if (defect === 'failed') value.navigation.outcome = 'failed';
        if (defect === 'scope') value.navigation.identity = 'another-activation';
        if (defect === 'sequence') value.navigation.sequence = 6;
        if (defect === 'destination') value.target.tab = 'account';
      });
      await fixture.mutateJournal(value => { value.entries[0].navigationRef = fixture.before.navigationRef; });
      const code = defect === 'failed' ? 'UNSUPPORTED_FIELD'
        : defect === 'destination' ? 'UNSUPPORTED_ORIGINAL_FUNCTION_DESTINATION' : 'WRONG_ORIGINAL_FUNCTION';
      await expect(prepareOriginalReplay(fixture.reportRef, fixture.read)).rejects.toThrow(code);
    },
  );
  it('assembles an actual local query interval without fabricating a content request UUID', async () => {
    const fixture = await originalFunctionFixture(true);
    const replay = await prepareOriginalReplay(fixture.reportRef, fixture.read);
    expect(replay.transitions).toMatchObject([{ id: 'functions-query', requestIds: [],
      intent: { kind: 'query', value: 'Privacy' }, outcome: 'settled' }]);
    expect(replay.frames.map(frame => frame.presentation.model.query)).toEqual(['隐私', 'Privacy']);
    expect(replay.opens).toEqual([]);
    expect(() => admitReplay(replay)).not.toThrow();
    const paths = fixture.read.mock.calls.map(([ref]) => ref.path);
    expect(new Set(paths).size).toBe(paths.length);
  });
  it.each(['interval', 'scope', 'frame', 'unstarted-request'])(
    'rejects original query %s through the report loader', async defect => {
      const fixture = await originalFunctionFixture(true);
      await fixture.input.rewrite(fixture.actionRef!, value => {
        if (defect === 'interval') value.toSequence = 2;
        if (defect === 'scope') value.actions[0].identity = 'another-activation';
        if (defect === 'frame') value.afterFrameRef = fixture.before.frame.frameRef;
        if (defect === 'unstarted-request') value.requestIds = ['not-started'];
      });
      await fixture.mutateJournal(value => { value.transitions[0].nativeActionRef = fixture.actionRef; });
      const code = defect === 'interval' || defect === 'scope'
        ? 'INCOMPLETE_ORIGINAL_ACTION' : 'WRONG_ORIGINAL_ACTION';
      await expect(prepareOriginalReplay(fixture.reportRef, fixture.read)).rejects.toThrow(code);
    },
  );
  it.each(['private', 'public'] as const)('assembles the complete %s Social window without reordering', async kind => {
    const fixture = await originalFixture(kind);
    const replay = await prepareOriginalReplay(fixture.reportRef, fixture.read);
    expect(replay.objects[0]).toMatchObject({ kind: 'social', post: { text: 'pre-write-post' },
      comments: [{ id: 'comment-0', text: 'pre-write-comment-0' },
        { id: 'comment-2', text: 'pre-write-comment-2' }, { id: 'comment-1', text: 'pre-write-comment-1' }] });
    expect(() => admitReplay(replay)).not.toThrow();
  });
  it.each(['private', 'public'] as const)('rejects a different original %s Social Open UUID', async kind => {
    const fixture = await originalFixture(kind, 'another-original-open');
    await expect(prepareOriginalReplay(fixture.reportRef, fixture.read)).rejects.toThrow('WRONG_ORIGINAL_OPEN');
  });
  it('rejects an unobserved theme rather than selecting light mode', async () => {
    const fixture = await originalFixture();
    await fixture.input.rewrite(fixture.frameRef, value => { value.environment.theme = 'normal'; });
    await fixture.mutateJournal(value => { value.frames[0].frameRef = fixture.frameRef; });
    await expect(prepareOriginalReplay(fixture.reportRef, fixture.read)).rejects.toThrow('WRONG_ORIGINAL_FRAME');
  });
  it('preserves original FAIL identity, viewport, full window and pre-write bodies', async () => {
    const fixture = await originalFixture();
    const replay = await prepareOriginalReplay(fixture.reportRef, fixture.read);
    expect(replay.identity.reportStatus).toBe('FAIL');
    expect(replay.identity.sourceDigest).toBe(`sha256:${'c'.repeat(64)}`);
    expect(replay.frames[0].viewport).toEqual({ width: 1024, height: 800 });
    expect(replay.objects[0]).toMatchObject({ kind: 'messaging',
      messages: [{ text: 'pre-write-root😀' }, { text: 'pre-write-filler-1😀' }] });
    expect(() => admitReplay(replay)).not.toThrow();
    const paths = fixture.read.mock.calls.map(([ref]) => ref.path);
    expect(new Set(paths).size).toBe(paths.length);
  });
  it('uses the actual Portal manifest and reads the report once', async () => {
    const fixture = await originalFixture();
    const root = '/linked-worktree', base = `http://localhost/@fs/${root}/.local/original/`;
    const manifest = { fixtureKind: 'synthetic-acceptance', path: base + fixture.reportRef.path,
      sha256: fixture.reportRef.sha256, reportRef: fixture.reportRef, artifactRoot: base };
    const fetches: string[] = [];
    vi.stubGlobal('fetch', async (url: URL) => {
      fetches.push(String(url));
      const bytes = String(url) === base + 'manifest.json'
        ? new TextEncoder().encode(JSON.stringify(manifest))
        : await fixture.read({ ...fixture.reportRef, path: String(url).slice(base.length) });
      return new Response(bytes);
    });
    const replay = await loadNativeReplay(base + 'manifest.json', root, 'http://localhost', new AbortController().signal);
    expect(replay.identity.reportStatus).toBe('FAIL');
    expect(fetches.filter(path => path === manifest.path)).toHaveLength(1);
  });
  it.each(['RUNNING', 'missing-build', 'wrong-source', 'missing-source-assertion'])(
    'rejects an unqualified original final report: %s', async defect => {
      const fixture = await originalFixture();
      if (defect === 'RUNNING') fixture.report.status = 'RUNNING';
      if (defect === 'missing-build') fixture.report.runtime.sourceIdentity.binary.sha256 = '';
      if (defect === 'wrong-source') fixture.report.runtime.sourceIdentity.runtimeCell.source.commit = 'a'.repeat(40);
      if (defect === 'missing-source-assertion') fixture.report.assertions[0].passed = false;
      await fixture.refreshReport();
      await expect(prepareOriginalReplay(fixture.reportRef, fixture.read)).rejects.toThrow(
        defect === 'RUNNING' ? 'ORIGINAL_FINAL_REPORT_REQUIRED' : 'WRONG_ORIGINAL_SOURCE_IDENTITY');
    },
  );
  it('rejects both declared gaps and undeclared missing required operations', async () => {
    const fixture = await originalFixture();
    await fixture.mutateJournal(value => { value.entries = []; });
    fixture.report.runtime.search.originalReplay.entryCount = 0;
    await fixture.refreshReport();
    await expect(prepareOriginalReplay(fixture.reportRef, fixture.read)).rejects.toThrow('ORIGINAL_REQUIRED_TRACE');
    await fixture.mutateJournal(value => { value.gaps = [{ rowKey: 'opaque', reason: 'missing-original-operation' }]; });
    fixture.report.runtime.search.originalReplay.gapCount = 1; await fixture.refreshReport();
    await expect(prepareOriginalReplay(fixture.reportRef, fixture.read)).rejects.toThrow('ORIGINAL_REPLAY_GAPS');
  });
  it('rejects lost original Return context', async () => {
    const fixture = await originalFixture();
    await fixture.input.rewrite(fixture.returnRef, value => { value.context.after.scrollTop = 50; });
    await fixture.mutateJournal(value => { value.entries[0].returnRef = fixture.returnRef; });
    await expect(prepareOriginalReplay(fixture.reportRef, fixture.read)).rejects.toThrow('WRONG_ORIGINAL_RETURN');
  });
  it('rejects missing actual time instead of manufacturing a label', async () => {
    const fixture = await originalFixture();
    await fixture.input.rewrite(fixture.input.targetObservationRef,
      value => { value.presentation.messages[1].at = { status: 'unknown' }; });
    await fixture.mutateJournal(value => {
      value.entries[0].targetObservationRef = fixture.input.targetObservationRef;
      value.entries[0].bodies = fixture.input.replay.commonFixture!.objects![0].bodies;
      value.fixture.readbackRefs = value.entries[0].bodies.map((body: { readbackRef: ArtifactRef }) => body.readbackRef);
    });
    await expect(prepareOriginalReplay(fixture.reportRef, fixture.read)).rejects.toThrow('WRONG_MESSAGING_TIME_EVIDENCE');
  });
});
