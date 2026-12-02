// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { observeSocialPresentation } from './searchTargetPresentation';

function render() {
  document.body.innerHTML = `<article data-post-id="post" data-session-ptid="viewer" data-author-ptid="author">
    <button class="sk-post-author"><span style="background:rgb(1,2,3)">A</span>
      <strong class="sk-post-name">Actual Author</strong><span class="sk-post-time">Original time</span></button>
    <div data-acceptance-id="social-trust-meta"><span class="sk-trust-seg">Actual Station
      <span class="sk-trust-dot">·</span></span><span class="sk-trust-seg">Actual reason</span></div>
    <p>private body never exported</p><ul><li data-comment-id="comment" data-depth="0">
      <button class="pt-mom-comment-avatar"><span class="pt-button-content">
        <span style="background:rgb(1,2,3)">A</span></span></button>
      <button class="pt-mom-comment-author">Actual Author</button>
      <span>private comment never exported</span><time datetime="2026-12-01T00:00:00Z"
        title="Original absolute time">Original comment time</time></li></ul></article>`;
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
    expect(result.commentTopology).toEqual({ status: 'unknown' });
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
  it('records DOM preorder and nearest root independently of original data order', () => {
    render();
    const root = document.querySelector('[data-comment-id]')!;
    root.insertAdjacentHTML('beforeend', `<div><ul class="sk-reply-list">
      <li data-comment-id="reply-2" data-depth="1"><time>Reply two time</time></li>
      <li data-comment-id="reply-1" data-depth="1"><time>Reply one time</time></li>
    </ul></div>`);
    const result = observeSocialPresentation('post', ['reply-1', 'comment', 'reply-2'], 'viewer', 'author');
    expect(result.commentTopology).toEqual({ status: 'acquired', value: [
      { id: 'comment', depth: 0 }, { id: 'reply-2', parentId: 'comment', depth: 1 },
      { id: 'reply-1', parentId: 'comment', depth: 1 },
    ] });
    expect(result.comments.map(row => row.id)).toEqual(['reply-1', 'comment', 'reply-2']);
    expect(result.comments[1].display.time).toEqual({ status: 'acquired', value: 'Original comment time' });
    root.querySelector(':scope > time')!.remove();
    expect(observeSocialPresentation('post', ['comment', 'reply-2', 'reply-1'], 'viewer', 'author')
      .comments[0].display.time).toEqual({ status: 'unknown' });
  });
  it.each(['missing', 'duplicate', 'extra', 'hidden', 'wrong-depth', 'wrong-list', 'deep'])(
    'keeps a %s topology unknown instead of trimming its rows', change => {
      render();
      const row = document.querySelector<HTMLElement>('[data-comment-id]')!;
      if (change === 'missing') row.remove();
      if (change === 'duplicate') row.after(row.cloneNode(true));
      if (change === 'extra') row.insertAdjacentHTML('afterend', '<li data-comment-id="extra" data-depth="0"></li>');
      if (change === 'hidden') row.hidden = true;
      if (change === 'wrong-depth') row.dataset.depth = '1';
      if (change === 'wrong-list') document.querySelector('article')!.append(row);
      if (change === 'deep') row.insertAdjacentHTML('beforeend',
        '<ul><li data-comment-id="reply" data-depth="1"><ul><li data-comment-id="deep" data-depth="1"></li></ul></li></ul>');
      const ids = change === 'deep' ? ['comment', 'reply', 'deep'] : ['comment'];
      expect(observeSocialPresentation('post', ids, 'viewer', 'author').commentTopology).toEqual({ status: 'unknown' });
    });
  it('observes an acquired empty card without borrowing a neighboring card', () => {
    render();
    document.querySelector('[data-comment-id]')!.remove();
    document.querySelector('article')!.insertAdjacentHTML('beforeend',
      '<article data-post-id="foreign"><ul><li data-comment-id="foreign-row" data-depth="0"></li></ul></article>');
    expect(observeSocialPresentation('post', [], 'viewer', 'author').commentTopology)
      .toEqual({ status: 'acquired', value: [] });
  });
  it.each(['visibility', 'opacity', 'display', 'ancestor-opacity', 'content-visibility'])(
    'keeps CSS %s hidden topology unknown without filtering the row', change => {
      render();
      const row = document.querySelector<HTMLElement>('[data-comment-id]')!;
      if (change === 'visibility') row.style.visibility = 'hidden';
      if (change === 'opacity') row.style.opacity = '0';
      if (change === 'display') row.style.display = 'none';
      if (change === 'ancestor-opacity') row.parentElement!.style.opacity = '0';
      if (change === 'content-visibility') row.style.contentVisibility = 'hidden';
      expect(observeSocialPresentation('post', ['comment'], 'viewer', 'author').commentTopology)
        .toEqual({ status: 'unknown' });
    });
  it.each(['duplicate-time', 'hidden-time', 'duplicate-author', 'hidden-author', 'reply-author'])(
    'does not acquire an ambiguous or invisible %s label', change => {
      render();
      const row = document.querySelector('[data-comment-id]')!;
      if (change === 'duplicate-time') row.insertAdjacentHTML('beforeend', '<time>Other time</time>');
      if (change === 'hidden-time') row.querySelector<HTMLElement>('time')!.style.visibility = 'hidden';
      if (change === 'duplicate-author') row.insertAdjacentHTML('beforeend',
        '<button class="pt-mom-comment-author">Other author</button>');
      if (change === 'hidden-author') row.querySelector<HTMLElement>('.pt-mom-comment-author')!.style.opacity = '0';
      if (change === 'reply-author') {
        row.querySelector('.pt-mom-comment-author')!.remove();
        row.insertAdjacentHTML('beforeend',
          '<ul><li data-comment-id="reply" data-depth="1"><button class="pt-mom-comment-author">Reply author</button></li></ul>');
      }
      const result = observeSocialPresentation('post', ['comment'], 'viewer', 'author');
      expect(change.includes('time') ? result.comments[0].display.time : result.comments[0].display.name)
        .toEqual({ status: 'unknown' });
    });
});
