import { afterEach, describe, expect, it, vi } from 'vitest';
import { admitReplay } from './search-replay';
import { prepareCommonFixture } from './search-replay-common';
import { socialReplayFixture } from './search-replay-social.fixture';
import { decodeSearchTransport } from './search-replay-transport';
import type { SocialProjection } from './search-replay-social.types';
import { admitSocialObject, admitSocialTarget } from './search-replay-social';
import { nativeSocialSchema } from './search-replay-schema';

afterEach(() => vi.unstubAllGlobals());
describe('original Social common-window admission (source checks only)', () => {
  async function originalPublicTarget(comment: boolean) {
    const input = await socialReplayFixture(false, comment);
    const frame = input.replay.frames[0], target = frame.targets[0];
    const sourceId = 'station.social.public', namespace = 'social:public:station.test';
    for (const read of [...frame.readObservation!.reads, frame.readObservation!.responseRead!]) {
      Object.assign(read.sources[0], { sourceId, bindingId: 'social.station.public.read', noStore: true });
    }
    const association = frame.readObservation!.rows[0];
    association.sourceId = target.sourceId = sourceId;
    frame.presentation.model.groups[0].rows[0].resource!.sourceId = sourceId;
    frame.presentation.model.groups[0].rows[0].kind = 'content';
    for (const resource of [association.resource, target.requested, target.resolved,
      input.projection.openedBy[0].resolved]) {
      resource.authorityNamespace = namespace;
      if (comment) resource.parent!.authorityNamespace = namespace;
      else delete resource.anchor;
    }
    Object.assign(input.projection, { sourceId, authorityNamespace: namespace, noStore: true });
    return { ...input, frame, target };
  }
  it.each([false, true])('retains the original public no-store namespace and comment=%s target', async comment => {
    const input = await originalPublicTarget(comment);
    const before = JSON.stringify([input.frame, input.target, input.projection]);
    expect(() => nativeSocialSchema(input.projection, 'original public object')).not.toThrow();
    expect(() => admitSocialTarget(input.replay, input.frame, input.target, input.projection)).not.toThrow();
    expect(input.projection.noStore).toBe(true);
    expect(JSON.stringify([input.frame, input.target, input.projection])).toBe(before);
  });
  it.each(['foreign', 'social:public:', 'social:public: space'])(
    'still refuses unsupported original Social namespace %s', async namespace => {
      const input = await originalPublicTarget(false);
      input.projection.authorityNamespace = namespace;
      expect(() => nativeSocialSchema(input.projection, 'original public object')).toThrow('UNSUPPORTED_FIELD');
    },
  );
  it('refuses a declared public namespace from a private resolver', async () => {
    const input = await originalPublicTarget(false);
    input.target.binding = 'social.device.open';
    expect(() => admitSocialTarget(input.replay, input.frame, input.target, input.projection))
      .toThrow('WRONG_SOCIAL_SOURCE');
  });
  it('keeps the explicit anchor mandatory for a private post', async () => {
    const input = await socialReplayFixture(true, false);
    const frame = input.replay.frames[0], target = frame.targets[0];
    delete target.resolved.anchor;
    expect(() => admitSocialTarget(input.replay, frame, target, input.projection)).toThrow('WRONG_RESOLVED_ANCHOR');
  });
  it.each([[true, true], [true, false], [false, true], [false, false]])(
    'admits private=%s comment=%s only after binding the original opened window', async (privateOwner, comment) => {
      const input = await socialReplayFixture(privateOwner, comment);
      expect(() => admitReplay(input.replay)).toThrow('COMMON_SOCIAL_FIXTURE_REQUIRED');
      const prepared = await prepareCommonFixture(input.replay, input.readArtifact);
      expect(() => admitReplay(prepared)).not.toThrow();
      const object = prepared.objects[0] as SocialProjection;
      expect(object.post.text).toBe('pre-write-post');
      expect(object.comments.map(comment => comment.id)).toEqual(['comment-0', 'comment-2', 'comment-1']);
      expect(object.comments.map(comment => comment.text)).toEqual([
        'pre-write-comment-0', 'pre-write-comment-2', 'pre-write-comment-1',
      ]);
      expect(object.commentTopology).toEqual({ status: 'acquired', value: [
        { id: 'comment-2', depth: 0 }, { id: 'comment-1', depth: 0 }, { id: 'comment-0', depth: 0 },
      ] });
      expect(object.post.commentsCount).toEqual({ status: 'unknown' });
      expect(object.post.createdAtMillis).toEqual({ status: 'unknown' });
      expect(object.authors[0].name).toEqual({ status: 'unknown' });
      expect(object.window.nextCursor).toEqual({ status: 'acquired', value: 'original-history-cursor' });
      expect(object.openedBy[0].originalGeneration).toBe(7);
      expect(JSON.stringify(prepared.objects)).not.toContain('Native diagnostic');
      expect(input.projection.post.text).toBe('Native diagnostic body');
      expect(prepared.identity.reportStatus).toBe('FAIL');
    });
  it.each(['body', 'count', 'time', 'author', 'window', 'reply', 'display', 'trust', 'viewer', 'topology'])(
    'rejects unobserved %s fields instead of filling defaults', async field => {
      const input = await socialReplayFixture();
      if (field === 'count') input.projection.post.commentsCount = { status: 'acquired', value: '0' };
      if (field === 'time') input.projection.post.createdAtMillis = { status: 'acquired', value: 0 };
      if (field === 'author') input.projection.authors[0].name = { status: 'acquired', value: 'seed-author' };
      if (field === 'window') input.projection.window.hasMore = { status: 'acquired', value: false };
      if (field === 'reply') input.projection.comments[0].replyToCommentId = 'comment-1';
      if (field === 'display') input.projection.post.display.time = { status: 'acquired', value: 'invented time' };
      if (field === 'trust') input.projection.post.trust = { status: 'acquired', value: ['invented Station'] };
      if (field === 'viewer') input.projection.viewer.name = { status: 'acquired', value: 'seed viewer' };
      if (field === 'topology' && input.projection.commentTopology.status === 'acquired') {
        input.projection.commentTopology.value.reverse();
      }
      if (field === 'body') await input.rewrite(input.targetObservationRef, value => { value.post.body.sha256 = '0'.repeat(64); });
      await expect(prepareCommonFixture(input.replay, input.readArtifact)).rejects.toThrow(
        field === 'body' ? 'WRONG_SOCIAL_LOADED_BODY' : field === 'reply'
          ? 'WRONG_SOCIAL_BODY_REPLY' : 'WRONG_SOCIAL_LOADED_FIELDS');
    });
  it.each(['drop', 'order', 'mapping', 'duplicate', 'receipt', 'readback', 'parent', 'sample'])(
    'rejects a %s window/body relation despite valid JSON digests', async field => {
      const input = await socialReplayFixture();
      const mapping = input.replay.commonFixture!.objects![0];
      if (field === 'drop') input.projection.comments.pop();
      if (field === 'order') input.projection.comments.reverse();
      if (field === 'mapping') mapping.bodies.pop();
      if (field === 'duplicate') mapping.bodies[1].id = mapping.bodies[2].id;
      if (field === 'receipt') await input.rewrite(mapping.bodies[1].receiptRef, value => {
        value.receipt.commentIdSha256 = '0'.repeat(64);
      });
      if (field === 'readback') await input.rewrite(mapping.bodies[1].readbackRef, value => {
        value.readback.authorPtidSha256 = '0'.repeat(64);
      });
      if (field === 'parent') mapping.bodies[1].parentReceiptRef = mapping.bodies[2].receiptRef;
      if (field === 'sample') mapping.bodies[1].sampleKey = mapping.bodies[2].sampleKey;
      await expect(prepareCommonFixture(input.replay, input.readArtifact)).rejects.toThrow(
        ['drop', 'mapping', 'duplicate'].includes(field) ? 'INCOMPLETE_SOCIAL_WINDOW'
          : field === 'order' ? 'WRONG_SOCIAL_WINDOW_ORDER' : field === 'parent'
            ? 'WRONG_SOCIAL_BODY_PARENT' : 'WRONG_SOCIAL_BODY_RECEIPT');
    });
  it.each(['UUID', 'read', 'activation', 'generation', 'source', 'binding', 'requested', 'destination', 'cancelled'])(
    'rejects a foreign/late original %s observation', async field => {
      const input = await socialReplayFixture();
      await input.rewrite(input.targetObservationRef, value => {
        if (field === 'UUID') value.originalRequestId = 'another-open';
        if (field === 'read') value.read.sources[0].policyRevision = 'another-policy';
        if (field === 'activation') value.sessionEpoch = 2;
        if (field === 'generation') value.generation++;
        if (field === 'source') value.sourceId = 'another-source';
        if (field === 'binding') value.resolverBinding = 'prototype.social';
        if (field === 'requested') value.requested.anchor.id = 'another-anchor';
        if (field === 'destination') value.destination.commentId = 'another-comment';
        if (field === 'cancelled') value.accepted = false;
      });
      await expect(prepareCommonFixture(input.replay, input.readArtifact)).rejects.toThrow('WRONG_SOCIAL_ORIGINAL_OPERATION');
    });
  it.each(['body', 'author', 'window', 'count', 'identity', 'mapping', 'clone', 'topology'])(
    'invalidates byte admission when the prepared %s changes', async field => {
      const input = await socialReplayFixture();
      const prepared = await prepareCommonFixture(input.replay, input.readArtifact);
      const object = prepared.objects[0] as SocialProjection;
      if (field === 'body') object.post.text = 'changed';
      if (field === 'author') object.authors[0].avatar = { status: 'acquired', value: 'changed' };
      if (field === 'window') object.comments.reverse();
      if (field === 'count') object.post.commentsCount = { status: 'acquired', value: '0' };
      if (field === 'identity') prepared.identity.fixtureEpoch = 'changed';
      if (field === 'mapping') prepared.commonFixture!.objects![0].originalRequestId = 'changed';
      if (field === 'topology' && object.commentTopology.status === 'acquired') object.commentTopology.value.reverse();
      expect(() => admitReplay(field === 'clone' ? structuredClone(prepared) : prepared))
        .toThrow('COMMON_SOCIAL_FIXTURE_REQUIRED');
    });
  it.each(['no-object-mapping', 'unknown-with-value', 'counter-number', 'extra-profile', 'duplicate-object'])(
    'rejects %s at the original closed boundary', async field => {
      const input = await socialReplayFixture();
      if (field === 'no-object-mapping') delete input.replay.commonFixture!.objects;
      if (field === 'unknown-with-value') Object.assign(input.projection.post.commentsCount, { value: '0' });
      if (field === 'counter-number') Object.assign(input.projection.post.commentsCount, { status: 'acquired', value: 0 });
      if (field === 'extra-profile') Object.assign(input.projection.authors[0], { followers: 0 });
      if (field === 'duplicate-object') input.replay.objects.push(input.projection);
      await expect(prepareCommonFixture(input.replay, input.readArtifact)).rejects.toThrow(
        ['no-object-mapping', 'duplicate-object'].includes(field) ? 'INCOMPLETE_SOCIAL_PROJECTION'
          : field === 'counter-number' ? 'INVALID_IDENTITY' : 'UNSUPPORTED_FIELD');
    });
  it.each(['policy', 'source-revision', 'binding', 'scope', 'Open', 'row', 'target', 'stage'])(
    'invalidates public admission after the consumed %s changes', async field => {
      const input = await socialReplayFixture(false);
      const prepared = await prepareCommonFixture(input.replay, input.readArtifact);
      const frame = prepared.frames[0];
      const source = frame.readObservation!.reads[0].sources[0];
      if (field === 'policy') source.policyRevision = 'other-policy';
      if (field === 'source-revision') source.sourceRevision = 'other-revision';
      if (field === 'binding') source.bindingId = 'other-binding';
      if (field === 'scope') source.readScope = 'other-scope';
      if (field === 'Open') prepared.opens[0].originalRequestId = 'other-open';
      if (field === 'row') frame.presentation.model.groups[0].rows[0].title = 'changed';
      if (field === 'target') frame.targets[0].objectKey = 'other';
      if (field === 'stage') frame.readObservation!.rows[0].stage = 'progressive';
      expect(() => admitReplay(prepared)).toThrow('COMMON_SOCIAL_FIXTURE_REQUIRED');
    });
  it('bounds repeated opened windows before they multiply fixture text past the Portal budget', async () => {
    const input = await socialReplayFixture(false, true, 'x'.repeat(60 * 1024));
    const replay = input.replay;
    const initial = replay.frames[0];
    const common = replay.commonFixture!.objects![0];
    const original = decodeSearchTransport(JSON.parse(new TextDecoder().decode(await input.readArtifact(input.targetObservationRef))));
    for (let index = 1; index < 18; index++) {
      const frame = structuredClone(initial);
      const object = structuredClone(input.projection);
      const open = structuredClone(replay.opens[0]);
      const mapping = structuredClone(common);
      const id = `window-${index}`;
      const observationRef = await input.addArtifact(`${id}.json`, { ...original, originalRequestId: id });
      replay.integrity.verifiedArtifacts.push({ ref: observationRef, sha256: observationRef.sha256 });
      frame.id = id; frame.targets[0].frameId = id; frame.targets[0].objectKey = id;
      frame.targets[0].originalRequestId = id;
      object.objectKey = id; object.openedBy[0].frameId = id; object.openedBy[0].originalRequestId = id;
      object.provenance = object.provenance.map(ref => ref.path === input.targetObservationRef.path ? observationRef : ref);
      object.openedBy[0].provenance = object.provenance;
      open.frameId = id; open.originalRequestId = id; open.destinationRefs = [observationRef];
      mapping.objectKey = id; mapping.originalRequestId = id; mapping.targetObservationRef = observationRef;
      replay.frames.push(frame); replay.objects.push(object); replay.opens.push(open);
      replay.commonFixture!.objects!.push(mapping);
    }
    await expect(prepareCommonFixture(replay, input.readArtifact)).rejects.toThrow('OVER_BUDGET: text');
  });
  it.each(['unknown', 'drop', 'duplicate', 'foreign', 'parent', 'depth', 'noncontiguous'])(
    'rejects %s actual topology independently of file digests', async defect => {
      const { projection } = await socialReplayFixture();
      if (projection.commentTopology.status !== 'acquired') throw new Error('expected acquired unit topology');
      const rows = projection.commentTopology.value;
      if (defect === 'unknown') projection.commentTopology = { status: 'unknown' };
      if (defect === 'drop') rows.pop();
      if (defect === 'duplicate') rows[0].id = rows[1].id;
      if (defect === 'foreign') rows[0].id = 'foreign';
      if (defect === 'parent') rows[0].parentId = 'comment-1';
      if (defect === 'depth') rows[0].depth = 1;
      if (defect === 'noncontiguous') {
        projection.comments[0].replyToCommentId = 'comment-2';
        Object.assign(rows[2], { parentId: 'comment-2', depth: 1 });
      }
      expect(() => admitSocialObject(projection)).toThrow(
        ['unknown', 'drop', 'duplicate', 'foreign'].includes(defect)
          ? 'INCOMPLETE_SOCIAL_PRESENTATION' : 'WRONG_SOCIAL_PRESENTATION_PARENT');
    });
  it('accepts the actual root grouping for an indirect reply without changing body order', async () => {
    const { projection } = await socialReplayFixture();
    projection.comments[0].replyToCommentId = 'comment-1';
    projection.comments[2].replyToCommentId = 'comment-2';
    projection.commentTopology = { status: 'acquired', value: [
      { id: 'comment-2', depth: 0 }, { id: 'comment-0', parentId: 'comment-2', depth: 1 },
      { id: 'comment-1', parentId: 'comment-2', depth: 1 },
    ] };
    expect(() => admitSocialObject(projection)).not.toThrow();
    expect(projection.comments.map(comment => comment.id)).toEqual(['comment-0', 'comment-2', 'comment-1']);
  });
});
