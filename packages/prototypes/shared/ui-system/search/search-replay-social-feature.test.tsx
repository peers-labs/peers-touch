import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MomentsFeature } from '../moments/MomentsFeature';
import { selectSocialWindow } from '../moments/useMomentsReplay';
import { socialReplayFixture } from './search-replay-social.fixture';
import { prepareCommonFixture } from './search-replay-common';
import { admitReplay } from './search-replay';
import type { SocialNavigationRequest, SocialProjection, SocialProjectionInput } from './search-replay-social.types';

let root: Root;
let host: HTMLDivElement;
async function fixture() {
  const input = await socialReplayFixture();
  const replay = admitReplay(await prepareCommonFixture(input.replay, input.readArtifact));
  if (!('identity' in replay)) throw new Error('expected original replay');
  const object = replay.objects[0] as SocialProjection;
  const projection: SocialProjectionInput = { ...replay.identity, objects: [object] };
  const context = object.openedBy[0];
  const navigation: SocialNavigationRequest = { nonce: 1, kind: 'social', ...projection,
    objectKey: object.objectKey, postId: object.post.id, commentId: 'comment-1',
    originalRequestId: context.originalRequestId, frameId: context.frameId,
    readRequestId: context.readRequestId, rowKey: context.rowKey };
  return { projection, navigation, object };
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
describe('Social original-window Feature reception (source only)', () => {
  it('installs the full original order without first-page replacement, seed identity or invented zero', async () => {
    const { projection, navigation, object } = await fixture();
    const ready = vi.fn();
    await act(async () => root.render(<MomentsFeature projection={projection} navigation={navigation} onAnchorReady={ready} />));
    expect(host.textContent).toContain(object.post.text);
    expect([...host.querySelectorAll<HTMLElement>('[data-comment-id]')].map(row => row.dataset.commentId))
      .toEqual(object.commentTopology.status === 'acquired' ? object.commentTopology.value.map(row => row.id) : []);
    expect(host.querySelector('[data-comment-remaining]')).toBeNull();
    expect(host.textContent).not.toMatch(/林野|林晚|刚刚/);
    expect(host.querySelector('[data-social-comment-count]')).toBeNull();
    expect(host.textContent).toContain('反应未取得');
    expect(host.querySelector('[data-next-cursor]')?.getAttribute('data-next-cursor')).toBe('original-history-cursor');
    expect(ready).toHaveBeenCalledTimes(1);
    expect(ready.mock.calls[0][1].dataset.commentId).toBe('comment-1');
  });
  it('keeps observed zero, selection, viewer identity, resolved labels and parent relation', async () => {
    const { projection, navigation, object } = await fixture();
    object.post.commentsCount = { status: 'acquired', value: '0' };
    object.post.display = { name: { status: 'acquired', value: 'Observed Author' },
      tone: { status: 'acquired', value: '#123456' }, glyph: { status: 'acquired', value: 'O' },
      time: { status: 'acquired', value: 'Original resolved time' },
      dateTime: { status: 'unknown' }, timeTitle: { status: 'unknown' } };
    object.post.trust = { status: 'acquired', value: ['Original Station', 'Original reason', 'Friends'] };
    object.post.reactions = { status: 'acquired', value: [{ kind: 1, count: '0', reactedByViewer: true }] };
    object.comments[0].replyToCommentId = 'comment-1';
    object.commentTopology = { status: 'acquired', value: [
      { id: 'comment-2', depth: 0 }, { id: 'comment-1', depth: 0 },
      { id: 'comment-0', depth: 1, parentId: 'comment-1' },
    ] };
    object.comments[0].likesCount = { status: 'acquired', value: '0' };
    await act(async () => root.render(<MomentsFeature projection={projection} navigation={navigation} />));
    expect(host.textContent).toContain('Original resolved time');
    expect(host.textContent).toContain('Original reason');
    expect(host.textContent).toContain('Observed Author');
    expect(host.querySelector('[data-social-comment-count]')?.getAttribute('data-social-comment-count')).toBe('0');
    expect(host.querySelector('[data-reaction-selected]')?.getAttribute('data-reaction-selected')).toBe('true');
    expect(host.querySelector('[data-comment-id="comment-0"]')?.getAttribute('data-reply-to-comment-id')).toBe('comment-1');
    const reply = host.querySelector('[data-comment-id="comment-0"]')!;
    expect(reply.parentElement?.className).toBe('sk-reply-list');
    expect(reply.parentElement?.closest('[data-comment-id]')?.getAttribute('data-comment-id')).toBe('comment-1');
    expect(reply.getAttribute('data-depth')).toBe('1');
    expect(host.querySelector('[data-social-replay]')?.getAttribute('data-viewer-id')).toBe(projection.actorId);
    // Mutation here is a direct Feature test; the admission suite independently
    // rejects mutations of already prepared transport data.
  });
  it.each(['captureId', 'generation', 'actorId', 'activationId', 'objectKey',
    'originalRequestId', 'frameId', 'readRequestId', 'rowKey', 'postId', 'commentId'])(
    'refuses a foreign %s before any target reception', async field => {
      const { projection, navigation } = await fixture();
      const foreign = { ...navigation, [field]: field === 'generation' ? 99 : 'foreign' };
      expect(selectSocialWindow(projection, foreign)).toBeUndefined();
      const ready = vi.fn();
      await act(async () => root.render(<MomentsFeature projection={projection} navigation={foreign} onAnchorReady={ready} />));
      expect(host.querySelector('[data-post-id]')).toBeNull();
      expect(ready).not.toHaveBeenCalled();
    });
  it('selects the object/Open pair when different windows share the same post ID', async () => {
    const { projection, navigation, object } = await fixture();
    const second = structuredClone(object);
    second.objectKey = 'second-window'; second.comments.reverse();
    if (second.commentTopology.status === 'acquired') second.commentTopology.value.reverse();
    second.openedBy[0].originalRequestId = 'second-open';
    projection.objects.push(second);
    expect(selectSocialWindow(projection, navigation)).toBe(object);
    const next = { ...navigation, nonce: 2, objectKey: second.objectKey, originalRequestId: 'second-open' };
    await act(async () => root.render(<MomentsFeature projection={projection} navigation={next} />));
    expect([...host.querySelectorAll<HTMLElement>('[data-comment-id]')].map(row => row.dataset.commentId))
      .toEqual(second.commentTopology.status === 'acquired' ? second.commentTopology.value.map(row => row.id) : []);
  });
  it('keeps reception once-only through hidden/resume and clears a cancelled or replaced scope', async () => {
    const { projection, navigation } = await fixture();
    const ready = vi.fn();
    const render = (active: boolean, input = projection, cancelledOpenId?: number) =>
      act(async () => root.render(<MomentsFeature active={active} projection={input} navigation={navigation}
        cancelledOpenId={cancelledOpenId} onAnchorReady={ready} />));
    await render(false); expect(ready).not.toHaveBeenCalled();
    await render(true); expect(ready).toHaveBeenCalledTimes(1);
    await render(false); await render(true); expect(ready).toHaveBeenCalledTimes(1);
    await render(true, projection, navigation.nonce); expect(host.querySelector('[data-post-id]')).toBeNull();
    await render(true, { ...projection, actorId: 'another-viewer' });
    expect(host.querySelector('[data-post-id]')).toBeNull();
    expect(ready).toHaveBeenCalledTimes(1);
  });
  it('moves only its own viewport and reports the post anchor without focusing it', async () => {
    const { projection, navigation } = await fixture();
    delete navigation.commentId; projection.objects[0].openedBy[0].destination.commentId = undefined;
    const baseline = document.activeElement;
    const ready = vi.fn();
    const focus = vi.spyOn(HTMLElement.prototype, 'focus');
    const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return { top: this.hasAttribute('data-pt-reading-anchor') ? 140 : 40 } as DOMRect;
    });
    await act(async () => root.render(<MomentsFeature projection={projection} navigation={navigation} onAnchorReady={ready} />));
    expect((host.querySelector('.sk-moments-scroll') as HTMLElement).scrollTop).toBe(100);
    expect(ready.mock.calls[0][1].hasAttribute('data-pt-reading-anchor')).toBe(true);
    expect(document.activeElement).toBe(baseline); expect(focus).not.toHaveBeenCalled();
    rect.mockRestore(); focus.mockRestore();
  });
  it('dispatches search return and does not expose unrecorded writes or profile seed actions', async () => {
    const { projection, navigation } = await fixture();
    const back = vi.fn();
    await act(async () => root.render(<MomentsFeature projection={projection} navigation={navigation} onSearchReturn={back} />));
    await act(async () => (host.querySelector('[data-search-return]') as HTMLButtonElement).click());
    expect(back).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[data-card-composer]')).toBeNull();
    expect(host.querySelector('[data-comment-reply]')).toBeNull();
    expect(host.querySelector('[data-compose-value]')).toBeNull();
  });
});
