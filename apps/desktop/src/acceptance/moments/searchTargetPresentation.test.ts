// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { observeSocialPresentation } from './searchTargetPresentation';

function render() {
  document.body.innerHTML = `<article data-post-id="post" data-session-ptid="viewer" data-author-ptid="author">
    <button class="sk-post-author"><span style="background:rgb(1,2,3)">A</span>
      <strong class="sk-post-name">Actual Author</strong><span class="sk-post-time">Original time</span></button>
    <div data-acceptance-id="social-trust-meta"><span class="sk-trust-seg">Actual Station
      <span class="sk-trust-dot">·</span></span><span class="sk-trust-seg">Actual reason</span></div>
    <p>private body never exported</p><li data-comment-id="comment">
      <button class="pt-mom-comment-avatar"><span class="pt-button-content">
        <span style="background:rgb(1,2,3)">A</span></span></button>
      <button class="pt-mom-comment-author">Actual Author</button>
      <span>private comment never exported</span><time datetime="2026-12-01T00:00:00Z"
        title="Original absolute time">Original comment time</time></li></article>`;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ height: 30 } as DOMRect);
}
afterEach(() => { document.body.replaceChildren(); vi.restoreAllMocks(); });
describe('original resolved Social presentation source observation', () => {
  it('reads only actual labels and tile paint, with explicit unknown unpainted comments', () => {
    render();
    const result = observeSocialPresentation('post', ['comment', 'not-painted'], 'viewer', 'author');
    expect(result.post).toMatchObject({ display: { name: { status: 'acquired', value: 'Actual Author' },
      time: { status: 'acquired', value: 'Original time' }, glyph: { status: 'acquired', value: 'A' } },
      trust: { status: 'acquired', value: ['Actual Station', 'Actual reason'] } });
    expect(result.comments[0].display.time).toEqual({ status: 'acquired', value: 'Original comment time' });
    expect(result.comments[0].display.dateTime).toEqual({ status: 'acquired', value: '2026-12-01T00:00:00Z' });
    expect(result.comments[0].display.timeTitle).toEqual({ status: 'acquired', value: 'Original absolute time' });
    expect(result.comments[1].display.name).toEqual({ status: 'unknown' });
    expect(JSON.stringify(result)).not.toContain('never exported');
  });
  it.each(['hidden', 'duplicate', 'wrong-post', 'wrong-viewer', 'wrong-author'])('keeps %s owner presentation unknown', change => {
    render();
    if (change === 'hidden') document.querySelector('article')!.hidden = true;
    if (change === 'duplicate') document.body.append(document.querySelector('article')!.cloneNode(true));
    const result = observeSocialPresentation(change === 'wrong-post' ? 'foreign' : 'post', ['comment'],
      change === 'wrong-viewer' ? 'foreign' : 'viewer', change === 'wrong-author' ? 'foreign' : 'author');
    expect(result.post.display.name).toEqual({ status: 'unknown' });
    expect(result.post.trust).toEqual({ status: 'unknown' });
    expect(result.comments[0].display.name).toEqual({ status: 'unknown' });
  });
  it('does not turn a bitmap avatar into an invented letter tile', () => {
    render();
    document.querySelector('.sk-post-author > span')!.append(document.createElement('img'));
    expect(observeSocialPresentation('post', [], 'viewer', 'author').post.display.tone).toEqual({ status: 'unknown' });
  });
});
