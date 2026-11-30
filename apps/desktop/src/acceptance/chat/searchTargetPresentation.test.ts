// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { observeMessagingPresentation } from './searchTargetPresentation';

function render() {
  document.body.innerHTML = `<div data-pt-conversation-item="conversation" data-chat-conversation-unread="3"
    class="is-pinned-row"><span class="sc-session-avatar"><span style="background:rgb(1,2,3)">B</span></span>
    <span class="sc-session-row__name-text">Original Bob</span><span class="sc-session-row__time">Original time</span>
    <span class="sc-session-row__preview">body must not be exported</span></div>
    <section data-chat-conversation-pane="conversation"><div data-message-ulid="root">
      <span data-chat-avatar-ptid="bob"><span style="background:rgb(1,2,3)">B</span></span>
      <span class="sc-msg-time">Original message time</span><p>body must not be exported</p></div></section>
    <aside data-chat-thread-panel="open" data-chat-thread-root="root"><div data-thread-message-id="reply">
      <span data-chat-avatar-ptid="bob"><span style="background:rgb(1,2,3)">B</span></span>
      <span class="sc-thread__time">Original reply time</span></div></aside>`;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ height: 30 } as DOMRect);
}
const observe = (conversationId = 'conversation', senderPtid = 'bob') =>
  observeMessagingPresentation(conversationId, [{ id: 'root', senderPtid }, { id: 'unmounted', senderPtid }],
    { rootId: 'root', replies: [{ id: 'reply', senderPtid }] });
afterEach(() => { document.body.replaceChildren(); vi.restoreAllMocks(); });
describe('original Chat display observation', () => {
  it('preserves actual labels and unknown unmounted rows without reading body text', () => {
    render();
    const before = document.body.innerHTML;
    const result = observe();
    expect(result.conversation).toMatchObject({
      name: { status: 'acquired', value: 'Original Bob' },
      lastAt: { status: 'acquired', value: 'Original time' },
      unread: { status: 'acquired', value: 3 }, pinned: { status: 'acquired', value: true },
    });
    expect(result.messages[0].at).toEqual({ status: 'acquired', value: 'Original message time' });
    expect(result.messages[1].at).toEqual({ status: 'unknown' });
    expect(result.replies![0].at).toEqual({ status: 'acquired', value: 'Original reply time' });
    expect(JSON.stringify(result)).not.toContain('must not');
    expect(document.body.innerHTML).toBe(before);
  });
  it.each(['hidden', 'duplicate', 'wrong-conversation', 'wrong-sender'])('does not guess %s message labels', change => {
    render();
    const pane = document.querySelector<HTMLElement>('section')!;
    if (change === 'hidden') pane.hidden = true;
    if (change === 'duplicate') document.body.append(pane.cloneNode(true));
    const result = observe(change === 'wrong-conversation' ? 'foreign' : 'conversation',
      change === 'wrong-sender' ? 'foreign' : 'bob');
    expect(result.messages[0].at).toEqual({ status: 'unknown' });
  });
  it('keeps an absent timestamp empty and a bitmap avatar unknown', () => {
    render();
    document.querySelector('.sc-msg-time')!.textContent = '';
    document.querySelector('.sc-session-avatar')!.append(document.createElement('img'));
    expect(observe().messages[0].at).toEqual({ status: 'acquired', value: '' });
    expect(observe().conversation.tone).toEqual({ status: 'unknown' });
  });
  it.each(['-1', 'NaN', '9007199254740993', ''])('refuses malformed unread text %s', raw => {
    render();
    document.querySelector<HTMLElement>('[data-pt-conversation-item]')!.dataset.chatConversationUnread = raw;
    expect(observe().conversation.unread).toEqual({ status: 'unknown' });
  });
});
