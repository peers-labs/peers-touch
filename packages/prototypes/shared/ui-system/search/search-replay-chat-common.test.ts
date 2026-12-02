import { afterEach, describe, expect, it, vi } from 'vitest';
import { admitReplay } from './search-replay';
import { prepareCommonFixture } from './search-replay-common';
import { messagingReplayFixture } from './search-replay-chat.fixture';
import type { MessagingProjection } from './search-replay.types';
import { decodeSearchTransport } from './search-replay-transport';

afterEach(() => vi.unstubAllGlobals());
describe('original Messaging window/common-input admission (SOURCE_CHECK)', () => {
  it.each([false, true])('retains original consumed peer messages without sender status, thread=%s', async thread => {
    const input = await messagingReplayFixture(thread);
    await input.rewrite(input.targetObservationRef, value => {
      for (const message of [...value.messages, ...(value.thread?.replies ?? [])]) {
        message.deliveryState = 'consumed';
      }
    });
    const prepared = await prepareCommonFixture(input.replay, input.readArtifact);
    expect(() => admitReplay(prepared)).not.toThrow();
    const projection = prepared.objects[0] as MessagingProjection;
    expect(projection.messages.every(message => message.from === 'peer' && message.status === undefined)).toBe(true);
    if (thread) expect(projection.threads.root.every(message => message.from === 'peer')).toBe(true);
    const original = decodeSearchTransport(JSON.parse(new TextDecoder()
      .decode(await input.readArtifact(input.targetObservationRef))));
    expect(original.messages.every((message: { deliveryState: string }) =>
      message.deliveryState === 'consumed')).toBe(true);
  });
  it.each(['unknown', 'CONSUMED', 42])('still refuses an unsupported original delivery state %s', async state => {
    const input = await messagingReplayFixture();
    await input.rewrite(input.targetObservationRef, value => { value.messages[0].deliveryState = state; });
    await expect(prepareCommonFixture(input.replay, input.readArtifact)).rejects.toThrow('UNSUPPORTED_MESSAGING_FIELDS');
  });
  it('qualifies different windows of one conversation only against their separate original Opens', async () => {
    const input = await messagingReplayFixture();
    const projection = structuredClone(input.projection);
    projection.objectKey = 'second-window';
    projection.messages.reverse();
    projection.timeEvidence[0].originalRequestId = 'second-open';
    projection.timeEvidence[0].main.reverse();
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
  it('retains an observed inline avatar only when it matches the original loaded owner', async () => {
    const input = await messagingReplayFixture();
    const avatarImage = 'data:image/svg+xml;base64,PHN2Zy8+';
    input.projection.conversation.avatarImage = avatarImage;
    await input.rewrite(input.targetObservationRef, value => {
      value.conversationDisplay.avatar = avatarImage;
      value.presentation.conversation.avatar = { status: 'acquired', value: avatarImage };
    });
    const prepared = await prepareCommonFixture(input.replay, input.readArtifact);
    expect((prepared.objects[0] as MessagingProjection).conversation.avatarImage).toBe(avatarImage);
    expect(() => admitReplay(prepared)).not.toThrow();
    await input.rewrite(input.targetObservationRef, value => {
      value.presentation.conversation.avatar.value = 'data:image/svg+xml;base64,Zm9yZWlnbg==';
    });
    await expect(prepareCommonFixture(input.replay, input.readArtifact)).rejects.toThrow('WRONG_MESSAGING_AVATAR');
  });
  it('refuses an unobserved image instead of substituting a prototype initials tile', async () => {
    const input = await messagingReplayFixture();
    await input.rewrite(input.targetObservationRef, value => {
      value.conversationDisplay.avatar = 'data:image/svg+xml;base64,PHN2Zy8+';
      value.presentation.conversation.avatar = { status: 'unknown' };
    });
    await expect(prepareCommonFixture(input.replay, input.readArtifact)).rejects.toThrow('MISSING_MESSAGING_DISPLAY');
  });
  it('does not fill an unmounted message time with a prototype seed', async () => {
    const input = await messagingReplayFixture();
    await input.rewrite(input.targetObservationRef, value => { value.presentation.messages[1].at = { status: 'unknown' }; });
    await expect(prepareCommonFixture(input.replay, input.readArtifact)).rejects.toThrow('WRONG_MESSAGING_TIME_EVIDENCE');
  });
  it('retains unknown DOM for an unmounted row and takes its label only from original formatter evidence', async () => {
    const input = await messagingReplayFixture();
    await input.rewrite(input.targetObservationRef, value => {
      const display = value.presentation.messages[1];
      display.at = { status: 'unknown' };
      display.timeEvidence.domAt = { status: 'unknown' };
      display.timeEvidence.domState = 'not-mounted';
    });
    const evidence = input.projection.timeEvidence[0].main[1];
    evidence.domAt = { status: 'unknown' }; evidence.domState = 'not-mounted';
    const prepared = await prepareCommonFixture(input.replay, input.readArtifact);
    const projection = prepared.objects[0] as MessagingProjection;
    expect(projection.messages[1].at).toBe(evidence.resolved);
    expect(projection.timeEvidence[0].main[1].domAt).toEqual({ status: 'unknown' });
    expect(() => admitReplay(prepared)).not.toThrow();
  });
  it('keeps the root thread evidence separately from root body and main time', async () => {
    const input = await messagingReplayFixture(true);
    const prepared = await prepareCommonFixture(input.replay, input.readArtifact);
    const projection = prepared.objects[0] as MessagingProjection;
    expect(projection.timeEvidence[0].thread?.root.surface).toBe('thread');
    expect(projection.timeEvidence[0].main[0].surface).toBe('main');
    expect(projection.threads.root.map(reply => reply.id)).toEqual(['reply']);
    expect(projection.timeEvidence[0].main[2].domState).toBe('not-on-surface');
  });
  it.each(['loaded-root', 'root-only', 'empty-loaded'])('preserves original root/reply selection: %s', async state => {
    const input = await messagingReplayFixture(true);
    await input.rewrite(input.targetObservationRef, value => {
      value.thread.loadedMessageIds = state === 'loaded-root' ? ['root', 'reply']
        : state === 'root-only' ? ['root'] : [];
      value.thread.replySource = state === 'loaded-root' ? 'loaded-thread' : 'current-messages';
    });
    const prepared = await prepareCommonFixture(input.replay, input.readArtifact);
    expect(() => admitReplay(prepared)).not.toThrow();
    expect((prepared.objects[0] as MessagingProjection).threads.root.map(reply => reply.id)).toEqual(['reply']);
  });
  it.each(['root-not-mounted', 'root-as-reply', 'loaded-drop', 'loaded-extra', 'loaded-duplicate',
    'wrong-source', 'fallback-metadata'])('rejects original %s despite a refreshed artifact chain', async field => {
    const input = await messagingReplayFixture(true);
    await input.rewrite(input.targetObservationRef, value => {
      if (field === 'root-not-mounted') {
        const root = value.presentation.threadRoot;
        root.at = { status: 'unknown' }; root.timeEvidence.domAt = { status: 'unknown' };
        root.timeEvidence.domState = 'not-mounted';
      }
      if (field === 'root-as-reply') {
        value.thread.replies.unshift(value.messages[0]);
        value.presentation.replies.unshift(value.presentation.threadRoot);
        value.thread.loadedMessageIds.unshift('root');
      }
      if (field === 'loaded-drop') value.thread.loadedMessageIds = [];
      if (field === 'loaded-extra') value.thread.loadedMessageIds.push('foreign');
      if (field === 'loaded-duplicate') value.thread.loadedMessageIds.push('reply');
      if (field === 'wrong-source') value.thread.replySource = 'current-messages';
      if (field === 'fallback-metadata') {
        value.thread.loadedMessageIds = ['root']; value.thread.replySource = 'current-messages';
        value.thread.replies[0].sentAtMs++;
        value.presentation.replies[0].timeEvidence.sentAtMs++;
      }
    });
    if (field === 'root-not-mounted') {
      const root = input.projection.timeEvidence[0].thread!.root;
      root.domAt = { status: 'unknown' }; root.domState = 'not-mounted';
    }
    if (field === 'root-as-reply') {
      input.projection.threads.root.unshift({ ...input.projection.threads.root[0], id: 'root' });
      input.projection.timeEvidence[0].thread!.replies.unshift(input.projection.timeEvidence[0].thread!.root);
    }
    await expect(prepareCommonFixture(input.replay, input.readArtifact)).rejects.toThrow(
      field === 'fallback-metadata' ? 'MIXED_MESSAGING_BODY'
        : ['root-not-mounted', 'root-as-reply'].includes(field) ? 'WRONG_MESSAGING_TIME_EVIDENCE'
        : 'WRONG_MESSAGING_THREAD_SELECTION');
  });
  it.each(['id', 'surface', 'not-mounted', 'root-as-reply'])('rejects root slot %s in closed native schema', async field => {
    const input = await messagingReplayFixture(true);
    const thread = input.projection.timeEvidence[0].thread!;
    if (field === 'id') thread.root.messageId = 'foreign';
    if (field === 'surface') thread.root.surface = 'main';
    if (field === 'not-mounted') { thread.root.domState = 'not-mounted'; thread.root.domAt = { status: 'unknown' }; }
    if (field === 'root-as-reply') thread.replies.unshift(thread.root);
    await expect(prepareCommonFixture(input.replay, input.readArtifact)).rejects.toThrow('WRONG_MESSAGING_TIME_EVIDENCE');
  });
  it.each(['missing', 'unknown-owner', 'unknown-field', 'surface', 'id', 'sender', 'timestamp',
    'overflow', 'resolved', 'dom-at', 'dom-state', 'excluded', 'root', 'duplicate-display'])(
    'rejects malformed original %s time evidence with a current artifact chain', async field => {
      const input = await messagingReplayFixture(true);
      await input.rewrite(input.targetObservationRef, value => {
        const display = value.presentation.messages[0], evidence = display.timeEvidence;
        if (field === 'missing') delete display.timeEvidence;
        if (field === 'unknown-owner') evidence.owner = 'prototype.time';
        if (field === 'unknown-field') evidence.extra = 'forged';
        if (field === 'surface') evidence.surface = 'thread';
        if (field === 'id') evidence.messageId = 'foreign';
        if (field === 'sender') evidence.senderPtid = 'foreign';
        if (field === 'timestamp') evidence.sentAtMs++;
        if (field === 'overflow') {
          value.messages[0].sentAtMs = 8.64e15 + 1; evidence.sentAtMs = 8.64e15 + 1;
        }
        if (field === 'resolved') evidence.resolved = 'forged';
        if (field === 'dom-at') evidence.domAt.value = 'forged';
        if (field === 'dom-state') evidence.domState = 'not-mounted';
        if (field === 'excluded') value.presentation.messages[2].timeEvidence.domState = 'not-mounted';
        if (field === 'root') value.presentation.threadRoot.timeEvidence.surface = 'main';
        if (field === 'duplicate-display') value.presentation.messages.push(display);
      });
      const code = field === 'missing' ? 'INVALID_SHAPE'
        : ['unknown-owner', 'unknown-field'].includes(field) ? 'UNSUPPORTED_FIELD'
        : field === 'duplicate-display' ? 'WRONG_MESSAGING_DISPLAY_WINDOW' : 'WRONG_MESSAGING_TIME_EVIDENCE';
      await expect(prepareCommonFixture(input.replay, input.readArtifact)).rejects.toThrow(code);
    });
  it('accepts an observed zero as an empty label without treating a missing node as empty', async () => {
    const input = await messagingReplayFixture();
    await input.rewrite(input.targetObservationRef, value => {
      const display = value.presentation.messages[0], evidence = display.timeEvidence;
      value.messages[0].sentAtMs = 0;
      evidence.sentAtMs = 0; evidence.resolved = ''; evidence.domAt.value = '';
      display.at.value = '';
    });
    input.projection.messages[0].ts = 0; input.projection.messages[0].at = '';
    Object.assign(input.projection.timeEvidence[0].main[0], { sentAtMs: 0, resolved: '', domAt: { status: 'acquired', value: '' } });
    const prepared = await prepareCommonFixture(input.replay, input.readArtifact);
    expect(() => admitReplay(prepared)).not.toThrow();
  });
  it.each(['owner', 'surface', 'messageId', 'senderPtid', 'sentAtMs', 'resolved', 'domState', 'domAt', 'originalRequestId'])(
    'invalidates prepared admission after changing %s evidence', async field => {
      const input = await messagingReplayFixture();
      const prepared = await prepareCommonFixture(input.replay, input.readArtifact);
      const window = (prepared.objects[0] as MessagingProjection).timeEvidence[0];
      if (field === 'originalRequestId') window.originalRequestId = 'changed';
      else Object.assign(window.main[0], { [field]: field === 'sentAtMs' ? 13
        : field === 'domAt' ? { status: 'unknown' } : 'changed' });
      expect(() => admitReplay(prepared)).toThrow();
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
