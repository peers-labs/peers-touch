/** Synthetic source checks for the actual report/journal loader, never proof. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { messagingReplayFixture } from './search-replay-chat.fixture';
import { socialReplayFixture } from './search-replay-social.fixture';
import { prepareOriginalReplay } from './search-replay-common';
import { admitReplay } from './search-replay';
import { artifactDigest } from './search-replay-artifacts';
import { decodeSearchTransport } from './search-replay-transport';
import type { ArtifactRef } from './search-replay.types';
import { loadNativeReplay } from './search-replay-loader';

async function originalFixture(social?: 'private' | 'public', originalOpenId = 'original-open') {
  const input = social ? await socialReplayFixture(social === 'private') : await messagingReplayFixture();
  const originalOpenRef = input.replay.opens[0].originalOpenRef;
  const addOriginal = async (path: string, value: unknown) => {
    const ref = await input.addArtifact(path, value);
    input.replay.integrity.verifiedArtifacts.push({ ref, sha256: ref.sha256 });
    return ref;
  };
  const frame = input.replay.frames[0];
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
  await input.rewrite(originalOpenRef, value => Object.assign(value, {
    artifactKind: 'search-original-open', frameRef, rowKey: association.rowKey,
    observation: { requestId: originalOpenId, generation: 7, identity: input.replay.identity.readIdentity,
      phase: 'original-target', outcome: 'opened', sourceId: association.sourceId, rowRead: association,
      read: readOperation, resource: association.resource, resolved: {
        resource: association.resource, resolverBinding: frame.targets[0].binding,
      } },
  }));
  const returnRef = await addOriginal('original-return.json', {
    artifactKind: 'search-original-return', originalRequestId: 'original-open',
    originalOpenRef, frameRef, owner,
    context: { before: context, after: context }, screenshot: 'return.png', dom: 'return.html',
  });
  const mapping = input.replay.commonFixture!.objects![0];
  const entry = { name: 'open-root', rowKey: 'opaque', frameRef, ownerObservationRef: ownerRef,
    originalRequestId: 'original-open', originalOpenRef,
    targetObservationRef: input.targetObservationRef, returnRef, returnContext: context, bodies: mapping.bodies };
  const journal = { artifactKind: 'search-original-journal',
    fixture: { inputRef: input.replay.commonFixture!.inputRef, identityRef: scope.identityRef,
      receiptRefs: mapping.bodies.map(body => body.receiptRef),
      readbackRefs: mapping.bodies.map(body => body.readbackRef), referenceRefs: [] },
    frames: [{ name: 'before-open', frameRef, ownerObservationRef: ownerRef,
      viewport: { width: 1024, height: 800 } }],
    entries: [entry], transitions: [], gaps: [],
  };
  const journalRef = await addOriginal('journal.json', journal);
  const record = { kind: 'original-operation-observations', state: 'recorded',
    inputRef: input.replay.commonFixture!.inputRef, journalRef,
    frameCount: 1, entryCount: 1, transitionCount: 0, gapCount: 0 };
  const report = { artifactKind: 'acceptance-gate-evidence-report', gate: 'unit', gateId: 'unit', status: 'FAIL',
    runtime: { search: { originalReplay: record }, sourceIdentity: {
      orchestrator: source, binary: { sourceCommit: source.commit, sha256: input.replay.identity.nativeBuildDigest },
      runtimeCell: { artifactKind: 'acceptance-runtime-cell-manifest', gateId: 'unit', state: 'LEASED',
        source: { ...source, binarySha256: input.replay.identity.nativeBuildDigest } },
    } }, manifest: { runId: 'suite', source },
    assertions: [{ name: 'source_build_runtime_identity', passed: true }] };
  const reportRef: ArtifactRef = { ...input.replay.identity.reportRef, path: 'reports/unit.json' };
  let reportBytes: Uint8Array<ArrayBuffer>;
  const refreshReport = async () => {
    reportBytes = new TextEncoder().encode(JSON.stringify(report));
    reportRef.sha256 = await artifactDigest(reportBytes);
  };
  await refreshReport();
  const read = vi.fn(async (ref: ArtifactRef) => ref.path === reportRef.path
    ? reportBytes : input.readArtifact(ref));
  return { input, report, reportRef, refreshReport, read, frameRef, returnRef, journalRef,
    mutateJournal: async (mutate: (value: Record<string, any>) => void) => {
      await input.rewrite(journalRef, mutate); record.journalRef = journalRef; await refreshReport();
    } };
}
afterEach(() => vi.unstubAllGlobals());
describe('original final report and frozen journal assembly', () => {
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
  it('rejects both declared gaps and undeclared missing row operations', async () => {
    const fixture = await originalFixture();
    await fixture.mutateJournal(value => { value.entries = []; });
    fixture.report.runtime.search.originalReplay.entryCount = 0;
    await fixture.refreshReport();
    await expect(prepareOriginalReplay(fixture.reportRef, fixture.read)).rejects.toThrow('ORIGINAL_REPLAY_GAPS');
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
    await expect(prepareOriginalReplay(fixture.reportRef, fixture.read)).rejects.toThrow('MISSING_MESSAGING_DISPLAY');
  });
});
