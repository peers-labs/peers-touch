import { afterEach, describe, expect, it, vi } from 'vitest';
import { admitReplay } from './search-replay';
import { prepareCommonFixture } from './search-replay-common';
import { messagingReplayFixture } from './search-replay-chat.fixture';
import type { MessagingProjection } from './search-replay.types';
import { decodeSearchTransport } from './search-replay-transport';

afterEach(() => vi.unstubAllGlobals());
describe('original Messaging window/common-input admission (SOURCE_CHECK)', () => {
  it('qualifies different windows of one conversation only against their separate original Opens', async () => {
    const input = await messagingReplayFixture();
    const projection = structuredClone(input.projection);
    projection.objectKey = 'second-window';
    projection.messages.reverse();
    const observed = structuredClone(input.observed);
    observed.originalRequestId = 'second-open';
    observed.messages.reverse();
    observed.presentation.messages.reverse();
    observed.preview = { ...observed.preview, id: observed.messages[1].id, body: observed.messages[1].body };
    projection.conversation.last = 'pre-write-root😀';
    const targetRef = await input.addArtifact('second-target.json', observed);
    const operation = decodeSearchTransport(JSON.parse(new TextDecoder()
      .decode(await input.readArtifact(input.originalOpenRef))));
    (operation.observation as Record<string, unknown>).requestId = 'second-open';
    const frame = structuredClone(input.replay.frames[0]);
    frame.id = 'second-frame';
    operation.frameRef = frame.nativeObservationRef;
    const openRef = await input.addArtifact('second-open.json', operation);
    const provenance = [openRef, targetRef];
    projection.provenance = provenance;
    projection.openedBy = [{ ...projection.openedBy[0], originalRequestId: 'second-open',
      frameId: frame.id, provenance }];
    frame.targets[0] = { ...frame.targets[0], frameId: frame.id, objectKey: projection.objectKey,
      originalRequestId: 'second-open' };
    const firstMapping = input.replay.commonFixture!.objects![0];
    const bodies = await Promise.all(firstMapping.bodies.map(async body => {
      const readback = decodeSearchTransport(JSON.parse(new TextDecoder().decode(await input.readArtifact(body.readbackRef))));
      readback.originalRequestId = 'second-open'; readback.targetObservationRef = targetRef;
      const readbackRef = await input.addArtifact(`second-${body.id}-readback.json`, readback);
      return { ...body, readbackRef };
    }));
    input.replay.objects.push(projection); input.replay.frames.push(frame);
    input.replay.opens.push({ ...input.replay.opens[0], frameId: frame.id, originalRequestId: 'second-open',
      originalOpenRef: openRef, originalResolveRef: openRef, destinationRefs: [targetRef] });
    input.replay.commonFixture!.objects!.push({ objectKey: projection.objectKey, originalRequestId: 'second-open',
      targetObservationRef: targetRef, bodies });
    for (const ref of [targetRef, openRef, ...bodies.map(body => body.readbackRef)]) {
      input.replay.integrity.verifiedArtifacts.push({ ref, sha256: ref.sha256 });
    }
    const prepared = await prepareCommonFixture(input.replay, input.readArtifact);
    expect(() => admitReplay(prepared)).not.toThrow();
    const windows = prepared.objects as MessagingProjection[];
    expect(windows.map(window => window.conversation.id)).toEqual(['conversation', 'conversation']);
    expect(windows.map(window => window.messages.map(message => message.id))).toEqual([
      ['root', 'filler-1'], ['filler-1', 'root'],
    ]);
    windows[1].messages.reverse();
    expect(() => admitReplay(prepared)).toThrow('COMMON_MESSAGING_FIXTURE_REQUIRED');
  });
  it.each([false, true])('installs the complete original thread=%s window only from pre-write bodies', async thread => {
    const input = await messagingReplayFixture(thread);
    expect(() => admitReplay(input.replay)).toThrow('COMMON_MESSAGING_FIXTURE_REQUIRED');
    const prepared = await prepareCommonFixture(input.replay, input.readArtifact);
    expect(() => admitReplay(prepared)).not.toThrow();
    const projection = prepared.objects[0] as MessagingProjection;
    expect(projection.messages.map(message => message.id)).toEqual(thread ? ['root', 'filler-1', 'reply'] : ['root', 'filler-1']);
    expect(projection.messages.map(message => message.text)).toEqual(thread
      ? ['pre-write-root😀', 'pre-write-filler-1😀', 'pre-write-reply😀'] : ['pre-write-root😀', 'pre-write-filler-1😀']);
    expect(projection.conversation.last).toBe('pre-write-filler-1😀');
    expect(projection.messages[0].reactions).toEqual({ counts: { like: 1 }, viewer: ['like'] });
    if (thread) expect(projection.threads.root[0].text).toBe('pre-write-reply😀');
    expect(JSON.stringify(prepared.objects)).not.toContain('Native diagnostic');
    expect(input.projection.messages[0].text).toBe('Native diagnostic body');
    expect(prepared.identity.reportStatus).toBe('FAIL');
  });
  it.each(['body', 'author', 'readback', 'receipt', 'parent', 'write', 'batch', 'preview', 'preview-id', 'preview-thread'])(
    'rejects wrong %s relationships despite new valid artifact hashes', async field => {
      const input = await messagingReplayFixture(true);
      const bodies = input.replay.commonFixture!.objects![0].bodies;
      if (field === 'body') await input.rewrite(input.targetObservationRef, value => { value.messages[0].body.sha256 = '0'.repeat(64); });
      if (field === 'author') await input.rewrite(input.targetObservationRef, value => { value.messages[0].authorId = 'foreign'; });
      if (field === 'readback') await input.rewrite(bodies[0].readbackRef, value => { value.originalRequestId = 'foreign'; });
      if (field === 'receipt') await input.rewrite(bodies[0].receiptRef, value => { value.receipt.messageId = 'foreign'; });
      if (field === 'parent') bodies[2].parentReceiptRef = bodies[1].receiptRef;
      if (field === 'write') await input.rewrite(bodies[0].receiptRef, value => { value.receipt.projection.content = 'foreign'; });
      if (field === 'batch') await input.rewrite(bodies[1].receiptRef, value => { value.receipt.batchReceipt.messageIds = ['foreign']; });
      if (field === 'preview') await input.rewrite(input.targetObservationRef, value => { value.preview.body.sha256 = '0'.repeat(64); });
      if (field === 'preview-id') await input.rewrite(input.targetObservationRef, value => { value.preview.id = 'root'; });
      if (field === 'preview-thread') await input.rewrite(input.targetObservationRef, value => {
        value.preview.id = 'reply'; value.preview.body = value.messages[2].body;
      });
      await expect(prepareCommonFixture(input.replay, input.readArtifact)).rejects.toThrow({
        body: 'WRONG_MESSAGING_BODY_RECEIPT', author: 'WRONG_MESSAGING_SAMPLE', readback: 'WRONG_MESSAGING_BODY_RECEIPT',
        receipt: 'WRONG_MESSAGING_BODY_RECEIPT', parent: 'WRONG_MESSAGING_BODY_PARENT',
        write: 'WRONG_MESSAGING_WRITE_PROJECTION', batch: 'WRONG_MESSAGING_BATCH_RECEIPT', preview: 'UNBOUND_MESSAGING_PREVIEW',
        'preview-id': 'UNBOUND_MESSAGING_PREVIEW', 'preview-thread': 'UNBOUND_MESSAGING_PREVIEW',
      }[field]);
    });
  it.each(['drop', 'order', 'reply', 'mapping', 'duplicate', 'mixed'])('rejects %s replacing a loaded window', async field => {
    const input = await messagingReplayFixture(true);
    if (field === 'drop') input.projection.messages.pop();
    if (field === 'order') input.projection.messages.reverse();
    if (field === 'reply') input.projection.threads = {};
    if (field === 'mapping') input.replay.commonFixture!.objects![0].bodies.pop();
    if (field === 'duplicate') input.replay.commonFixture!.objects![0].bodies[0].id = 'filler-1';
    if (field === 'mixed') await input.rewrite(input.targetObservationRef, value => {
      value.thread.replies[0].sentAtMs++;
    });
    await expect(prepareCommonFixture(input.replay, input.readArtifact)).rejects.toThrow(
      ['mapping', 'duplicate'].includes(field) ? 'INCOMPLETE_MESSAGING_WINDOW'
        : field === 'mixed' ? 'MIXED_MESSAGING_BODY' : 'WRONG_MESSAGING_LOADED_FIELDS');
  });
  it.each(['UUID', 'activation', 'read', 'resource', 'destination', 'cancelled', 'loaded'])(
    'rejects a different original %s operation', async field => {
      const input = await messagingReplayFixture();
      await input.rewrite(input.targetObservationRef, value => {
        if (field === 'UUID') value.originalRequestId = 'foreign';
        if (field === 'activation') value.sessionEpoch++;
        if (field === 'read') value.read.sources[0].policyRevision = 'foreign';
        if (field === 'resource') value.resolved.anchor.id = 'foreign';
        if (field === 'destination') value.destination.conversationId = 'foreign';
        if (field === 'cancelled') value.accepted = false;
        if (field === 'loaded') value.window.loaded = false;
      });
      await expect(prepareCommonFixture(input.replay, input.readArtifact)).rejects.toThrow('WRONG_MESSAGING_ORIGINAL_OPERATION');
    });
  it.each(['generation', 'requestId', 'outcome', 'resource', 'read', 'row'])('rejects wrong original Open %s', async field => {
    const input = await messagingReplayFixture();
    await input.rewrite(input.originalOpenRef, value => {
      if (field === 'generation') value.observation.generation++;
      if (field === 'requestId') value.observation.requestId = 'foreign';
      if (field === 'outcome') value.observation.outcome = 'cancelled';
      if (field === 'resource') value.observation.resource.contentRevision = 'foreign';
      if (field === 'read') value.observation.read.sources[0].readScope = 'foreign';
      if (field === 'row') value.observation.rowRead.rowKey = 'foreign';
    });
    await expect(prepareCommonFixture(input.replay, input.readArtifact)).rejects.toThrow('WRONG_MESSAGING_ORIGINAL_OPEN');
  });
  it.each(['name', 'lastAt', 'tone', 'unread', 'pinned'])('does not fill unobserved conversation %s', async field => {
    const input = await messagingReplayFixture();
    await input.rewrite(input.targetObservationRef, value => { value.presentation.conversation[field] = { status: 'unknown' }; });
    await expect(prepareCommonFixture(input.replay, input.readArtifact)).rejects.toThrow('MISSING_MESSAGING_DISPLAY');
  });
  it('does not fill an unmounted message time with a prototype seed', async () => {
    const input = await messagingReplayFixture();
    await input.rewrite(input.targetObservationRef, value => { value.presentation.messages[1].at = { status: 'unknown' }; });
    await expect(prepareCommonFixture(input.replay, input.readArtifact)).rejects.toThrow('MISSING_MESSAGING_DISPLAY');
  });
  it.each(['body', 'preview', 'time', 'reaction', 'row', 'read', 'Open', 'clone'])(
    'invalidates prepared admission when the consumed %s changes', async field => {
      const input = await messagingReplayFixture();
      const prepared = await prepareCommonFixture(input.replay, input.readArtifact);
      const object = prepared.objects[0] as MessagingProjection;
      if (field === 'body') object.messages[0].text = 'changed';
      if (field === 'preview') object.conversation.last = 'changed';
      if (field === 'time') object.messages[0].at = 'changed';
      if (field === 'reaction') object.messages[0].reactions!.counts.like = 0;
      if (field === 'row') prepared.frames[0].presentation.model.groups[0].rows[0].title = 'changed';
      if (field === 'read') prepared.frames[0].readObservation!.reads[0].sources[0].policyRevision = 'changed';
      if (field === 'Open') prepared.opens[0].destinationRefs = [];
      expect(() => admitReplay(field === 'clone' ? structuredClone(prepared) : prepared))
        .toThrow(field === 'Open' ? 'WRONG_DESTINATION_PROVENANCE' : 'COMMON_MESSAGING_FIXTURE_REQUIRED');
    });
});
