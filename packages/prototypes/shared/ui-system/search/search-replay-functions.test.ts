import { describe, expect, it } from 'vitest';
import { admitReplay } from './search-replay';
import { prepareCommonFixture } from './search-replay-common';
import { encodeSearchTransport } from './search-replay-transport';
import type { ArtifactRef, PrototypeSearchReplay } from './search-replay.types';

// Original-shape synthetic source checks; never Native evidence.
function fixture() {
  const artifacts = new Map<string, { ref: ArtifactRef; value: Record<string, unknown>; bytes: Uint8Array<ArrayBuffer> }>();
  const add = (path: string, value: Record<string, unknown>) => {
    const ref: ArtifactRef = { artifactKind: 'acceptance-artifact-ref', workspaceId: 'a'.repeat(16),
      gateId: 'unit', runId: 'unit', path, sha256: 'b'.repeat(64), mediaType: 'application/json' };
    artifacts.set(path, { ref, value, bytes: new Uint8Array() });
    return ref;
  };
  const ownerRef = add('owner.json', {
    open: true, identity: 'actor:activation', functionNavigationSequence: 4, readObservation: null,
    draft: { query: '隐私', mode: 'functions', filter: 'messages' },
  });
  const presentation = { labels: {}, theme: {}, model: {
    query: '隐私', displayedQuery: '隐私', status: 'idle' as const, functionsMode: true,
    isProgressive: false, opening: false, showEmpty: false, hasMore: false,
    groupTitleKey: 'functions', pendingSources: [], coverage: [],
    filters: [{ id: 'functions', labelKey: 'Functions', active: true }],
    groups: [{ key: 'functions', labelKey: 'Functions', rows: [
      { rowKey: 'function:security', kind: 'function' as const, title: 'Privacy' },
    ] }],
  } };
  const frameRef = add('frame.json', {
    artifactKind: 'search-original-frame', inputRef: ownerRef,
    ownerObservationRef: ownerRef, presentation,
  });
  const navigationRef = add('navigation.json', {
    artifactKind: 'search-original-function-navigation', inputRef: ownerRef,
    beforeFrameRef: frameRef, beforeOwnerRef: ownerRef, action: 'original-semantic-row-click',
    rowKey: 'function:security', navigation: {
      sequence: 5, identity: 'actor:activation', rowKey: 'function:security', outcome: 'executed',
      destination: { page: 'settings', tab: 'security' },
    }, target: { page: 'settings', tab: 'security', group: 'general' },
    screenshot: { ...ownerRef, path: 'original.png', mediaType: 'image/png' },
    dom: { ...ownerRef, path: 'original.html', mediaType: 'text/html' },
  });
  const replay: PrototypeSearchReplay = {
    version: 1, identity: {
      captureId: 'unit', nativeCommit: 'c'.repeat(40), nativeBuildDigest: 'd'.repeat(64),
      sourceDigest: `sha256:${'e'.repeat(64)}`, reportRef: ownerRef, reportStatus: 'FAIL', actorId: 'actor',
      activationId: 'activation', readIdentity: 'actor:activation', fixtureEpoch: 'epoch',
      fixtureKind: 'synthetic-acceptance', scenarioId: 'unit', scriptId: 'unit', generation: 1,
      viewport: { width: 1024, height: 800 }, locale: 'en', theme: 'light',
      exportPolicy: 'fixture-presentation-only',
    }, integrity: { assembledBy: 'device-search-journey', verifiedArtifacts: [] },
    initialFrameId: 'frame', frames: [{
      id: 'frame', revision: 1, mode: 'functions', filter: 'functions',
      presentation: structuredClone(presentation), readObservation: null, nativeObservationRef: frameRef,
      targets: [{ frameId: 'frame', rowKey: 'function:security', objectKey: 'settings',
        binding: 'prototype.settings', navigationSequence: 5, navigationRef,
        destination: { kind: 'settings', group: 'general', section: 'privacy' } }],
    }], objects: [{ kind: 'settings', objectKey: 'settings', revision: 'original',
      destination: { group: 'general', section: 'privacy' }, provenance: [navigationRef] }],
    transitions: [], opens: [],
  };
  async function seal() {
    // Dependencies are owner -> frame -> navigation. Recompute their actual
    // byte digests rather than granting a changed payload its previous receipt.
    for (const artifact of artifacts.values()) {
      artifact.bytes = new TextEncoder().encode(JSON.stringify(encodeSearchTransport(artifact.value)));
      artifact.ref.sha256 = [...new Uint8Array(await crypto.subtle.digest('SHA-256', artifact.bytes))]
        .map(value => value.toString(16).padStart(2, '0')).join('');
    }
    replay.integrity.verifiedArtifacts = [...artifacts.values()].map(({ ref }) => ({ ref, sha256: ref.sha256 }));
  }
  return { replay, artifacts, seal, read: async (ref: ArtifactRef) => artifacts.get(ref.path)!.bytes };
}

describe('original local function replay admission', () => {
  it('admits original sequence and destination without inventing content Open', async () => {
    const input = fixture(); await input.seal();
    const prepared = await prepareCommonFixture(input.replay, input.read);
    expect(admitReplay(prepared).frames[0].targets[0].binding).toBe('prototype.settings');
    expect(prepared.opens).toEqual([]);
  });

  it('rejects a shaped but unprepared navigation and a changed prepared target', async () => {
    const input = fixture(); await input.seal();
    expect(() => admitReplay(input.replay)).toThrow('ORIGINAL_FUNCTION_REQUIRED');
    const prepared = await prepareCommonFixture(input.replay, input.read);
    const target = prepared.frames[0].targets[0];
    if (target.binding !== 'prototype.settings') throw new Error('wrong fixture');
    target.navigationSequence++;
    expect(() => admitReplay(prepared)).toThrow('ORIGINAL_FUNCTION_REQUIRED');
  });

  it.each(['sequence', 'scope', 'row', 'destination', 'frame', 'draft', 'failed', 'missing-ref', 'content-UUID'])(
    'rejects %s even when the changed bytes have matching digests', async defect => {
      const input = fixture();
      const operation = input.artifacts.get('navigation.json')!.value;
      const navigation = operation.navigation as Record<string, unknown>;
      if (defect === 'sequence') navigation.sequence = 6;
      if (defect === 'scope') navigation.identity = 'another';
      if (defect === 'row') navigation.rowKey = 'function:account';
      if (defect === 'destination') operation.target = { page: 'settings', tab: 'account', group: 'general' };
      if (defect === 'frame') {
        const raw = input.artifacts.get('frame.json')!.value.presentation as typeof input.replay.frames[0]['presentation'];
        raw.model.groups[0].rows[0].title = 'another';
      }
      if (defect === 'draft') input.artifacts.get('owner.json')!.value.draft =
        { query: 'another', mode: 'functions', filter: 'messages' };
      if (defect === 'failed') navigation.outcome = 'failed';
      if (defect === 'missing-ref') input.replay.objects[0].provenance = [];
      if (defect === 'content-UUID') Object.assign(input.replay.frames[0].targets[0], { originalRequestId: 'invented' });
      await input.seal();
      await expect(prepareCommonFixture(input.replay, input.read)).rejects.toThrow();
    });

  it('accepts semantic field equality after the EvidenceStore sorts JSON keys', async () => {
    const input = fixture();
    const operation = input.artifacts.get('navigation.json')!.value;
    (operation.navigation as Record<string, unknown>).destination = { tab: 'security', page: 'settings' };
    await input.seal();
    expect(admitReplay(await prepareCommonFixture(input.replay, input.read)).frames).toHaveLength(1);
  });

  it.each(['screenshot', 'dom'])('keeps the original %s reference unchanged', async field => {
    const input = fixture(); await input.seal();
    const before = JSON.stringify(input.artifacts.get('navigation.json')!.value);
    expect(admitReplay(await prepareCommonFixture(input.replay, input.read)).frames).toHaveLength(1);
    expect(JSON.stringify(input.artifacts.get('navigation.json')!.value)).toBe(before);
    expect(input.artifacts.get('navigation.json')!.value[field]).toMatchObject({
      workspaceId: input.replay.identity.reportRef.workspaceId,
      gateId: input.replay.identity.reportRef.gateId, runId: input.replay.identity.reportRef.runId,
    });
  });

  it.each(['screenshot', 'dom'])('refuses a path string or foreign %s reference', async field => {
    for (const defect of ['path', 'workspaceId', 'gateId', 'runId', 'mediaType']) {
      const input = fixture();
      const operation = input.artifacts.get('navigation.json')!.value;
      operation[field] = defect === 'path' ? 'original.png'
        : { ...(operation[field] as ArtifactRef),
          [defect]: defect === 'workspaceId' ? 'f'.repeat(16) : 'foreign' };
      await input.seal();
      await expect(prepareCommonFixture(input.replay, input.read)).rejects.toThrow();
    }
  });
});
