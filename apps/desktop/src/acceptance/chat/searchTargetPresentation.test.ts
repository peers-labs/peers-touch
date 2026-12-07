// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { resolveDrawerAssembly } from '@peers-touch/ui';
import { ChatLeafSurface } from '@peers-touch/ui-composite/chat';
import { observeMessagingPresentation } from './searchTargetPresentation';
import { formatChatMessageTime } from '../../components/chat/message/chatMessageModel';

const root = { id: 'root', senderPtid: 'bob', sentAtMs: 12 };
const reply = { id: 'reply', senderPtid: 'bob', sentAtMs: 13, threadRootUlid: 'root' };
const unmounted = { id: 'unmounted', senderPtid: 'bob', sentAtMs: 14 };
const observe = () => observeMessagingPresentation('conversation', [root, unmounted, reply],
  { rootId: 'root', root, replies: [reply] });
function render() {
  const row = (message: typeof root, thread: boolean) => `<div ${thread ? 'data-thread-message-id' : 'data-message-ulid'}="${message.id}">
    <span data-chat-avatar-ptid="bob"><span style="background:rgb(1,2,3)">B</span></span>
    <span class="${thread ? 'sc-thread__time' : 'sc-msg-time'}">${formatChatMessageTime(message.sentAtMs, thread ? 'thread' : 'main')}</span>
    <p>body must not be exported</p></div>`;
  document.body.innerHTML = `<div data-pt-conversation-item="conversation" data-chat-conversation-unread="3"
    class="is-pinned-row"><span class="sc-session-avatar"><span style="background:rgb(1,2,3)">B</span></span>
    <span class="sc-session-row__name-text">Original Bob</span><span class="sc-session-row__time">Original time</span></div>
    ${renderToStaticMarkup(createElement('div', {
      className: 'sc-sessions', 'data-chat-conversation-pane': true, 'data-rail-tab': 'chats',
    }))}
    <section class="sc-conversation" data-chat-conversation-pane="conversation">${row(root, false)}</section>
    <aside data-chat-thread-panel="open" data-chat-thread-root="root">${row(root, true)}${row(reply, true)}</aside>`;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ height: 30 } as DOMRect);
}
function renderLeaf(width = 800) {
  render();
  const pose = resolveDrawerAssembly(width, 300, 1, 1, 800);
  const pane = document.querySelector<HTMLElement>('section')!;
  const conversation = document.querySelector<HTMLElement>('[data-pt-conversation-item]')!;
  const panel = document.querySelector<HTMLElement>('aside')!;
  const layout = document.createElement('div');
  layout.setAttribute('data-social-chat-layout', 'true');
  Object.assign(layout.dataset, { drawerAssembly: 'shared', chatSidePanelOpen: 'true',
    navigationProgress: '1', leafProgress: '1' });
  layout.innerHTML = `<div class="sc-catalog-guide" data-drawer-catalog="true" inert aria-hidden="true"></div>
    <div data-drawer-work="true" data-visible="true" aria-hidden="false">
      ${renderToStaticMarkup(createElement('div', { className: 'sc-chat-work__body',
        inert: !pose.workInteractive, 'aria-hidden': !pose.workInteractive }))}</div>
    ${renderToStaticMarkup(createElement(ChatLeafSurface, { width: pose.leafWidth,
      offset: pose.leafX, visible: true, interactive: true, docked: pose.leafDocked,
      kind: 'thread', content: null }))}`;
  document.body.append(layout);
  layout.querySelector('[data-drawer-catalog]')!.append(conversation);
  layout.querySelector('.sc-chat-work__body')!.append(pane);
  layout.querySelector('[data-drawer-leaf]')!.append(panel);
  return layout;
}
afterEach(() => { root.sentAtMs = 12; document.body.replaceChildren(); vi.restoreAllMocks(); });
describe('original Chat display and formatter evidence (SOURCE_CHECK)', () => {
  it.each(['', 'conversation', 'foreign', 'false'])('refuses a malformed or addressed rail marker %s', marker => {
    render();
    document.querySelector<HTMLElement>('.sc-sessions')!.dataset.chatConversationPane = marker;
    expect(observe()).toEqual({ accepted: false, reason: 'conversation-pane:missing-or-duplicate-owner' });
  });
  it.each(['class', 'tab'])('does not exempt a true marker without its rail %s', missing => {
    render();
    const rail = document.querySelector<HTMLElement>('.sc-sessions')!;
    if (missing === 'class') rail.classList.remove('sc-sessions');
    else rail.removeAttribute('data-rail-tab');
    expect(observe()).toEqual({ accepted: false, reason: 'conversation-pane:missing-or-duplicate-owner' });
  });
  it('retains both surfaces, a separate root, exclusions and truthful unmounted DOM without side effects', () => {
    render(); const before = document.body.innerHTML, active = document.activeElement;
    const result = observe();
    expect(result.accepted).toBe(true);
    if (!result.accepted) throw new Error(result.reason);
    expect(result.messages[0].timeEvidence).toMatchObject({ surface: 'main', domState: 'mounted' });
    expect(result.messages[1]).toMatchObject({ at: { status: 'unknown' },
      timeEvidence: { resolved: formatChatMessageTime(14, 'main'), domState: 'not-mounted', domAt: { status: 'unknown' } } });
    expect(result.messages[2].timeEvidence.domState).toBe('not-on-surface');
    expect(result.threadRoot!.timeEvidence.surface).toBe('thread');
    expect(result.replies![0].timeEvidence.surface).toBe('thread');
    expect(JSON.stringify(result)).not.toContain('must not');
    expect(document.body.innerHTML).toBe(before); expect(document.activeElement).toBe(active);
  });
  it('observes the settled original thread leaf without claiming its retained tracks are displayed', () => {
    renderLeaf();
    const before = document.body.innerHTML, active = document.activeElement;
    const result = observe();
    if (!result.accepted) throw new Error(result.reason);
    expect(result.conversation.name).toEqual({ status: 'acquired', value: 'Original Bob' });
    expect(result.conversation.lastAt).toEqual({ status: 'acquired', value: 'Original time' });
    expect(result.conversation.tone.status).toBe('acquired');
    expect(result.inactiveTracks).toEqual({ owner: 'desktop.SocialChatPage', conversationId: 'conversation',
      threadRootId: 'root', navigationProgress: 1, leafProgress: 1, main: 'inert', catalog: 'inert' });
    expect(result.messages[0]).toMatchObject({ at: { status: 'acquired', value: formatChatMessageTime(12, 'main') },
      tone: { status: 'acquired' }, timeEvidence: { domState: 'mounted',
        resolved: formatChatMessageTime(12, 'main'), domAt: { status: 'acquired', value: formatChatMessageTime(12, 'main') } } });
    expect(result.messages[1].timeEvidence.domState).toBe('not-mounted');
    expect(result.messages[2].timeEvidence.domState).toBe('not-on-surface');
    expect(result.threadRoot!.timeEvidence.domState).toBe('mounted');
    expect(result.replies![0].timeEvidence.domState).toBe('mounted');
    expect(document.body.innerHTML).toBe(before);
    expect(document.activeElement).toBe(active);
  });
  it('observes a real docked leaf with an interactive parent and retained catalog', () => {
    const pose = resolveDrawerAssembly(1200, 300, 1, 1, 800);
    expect(pose).toMatchObject({ leafDocked: true, workInteractive: true });
    renderLeaf(1200);
    const before = document.body.innerHTML, active = document.activeElement;
    const result = observe();
    if (!result.accepted) throw new Error(result.reason);
    expect(result.inactiveTracks).toMatchObject({ main: 'interactive', catalog: 'inert' });
    expect(result.conversation.name).toEqual({ status: 'acquired', value: 'Original Bob' });
    expect(result.messages[0].timeEvidence.domState).toBe('mounted');
    expect(result.threadRoot!.timeEvidence.domState).toBe('mounted');
    expect(result.replies![0].timeEvidence.domState).toBe('mounted');
    expect(document.body.innerHTML).toBe(before);
    expect(document.activeElement).toBe(active);
  });
  it.each(['hidden-parent', 'inert-parent', 'hidden-time', 'missing-dock-marker', 'invalid-dock-marker'])(
    'keeps ordinary visibility checks for the docked parent: %s', change => {
      const layout = renderLeaf(1200);
      const main = layout.querySelector<HTMLElement>('.sc-chat-work__body')!;
      if (change === 'hidden-parent') main.hidden = true;
      if (change === 'inert-parent') main.setAttribute('inert', '');
      if (change === 'hidden-time') layout.querySelector<HTMLElement>('.sc-msg-time')!.hidden = true;
      const leaf = layout.querySelector<HTMLElement>('[data-drawer-leaf]')!;
      if (change === 'missing-dock-marker') leaf.removeAttribute('data-docked');
      if (change === 'invalid-dock-marker') leaf.dataset.docked = 'invalid';
      expect(observe().accepted).toBe(false);
    });
  it.each(['moving-leaf', 'moving-work', 'no-side-panel', 'wrong-assembly', 'hidden-leaf',
    'inert-leaf', 'wrong-leaf-layout', 'wrong-catalog-layout', 'no-main-inert', 'no-catalog-inert',
    'no-main-hidden', 'no-catalog-hidden', 'hidden-pane', 'hidden-row', 'hidden-sender',
    'hidden-time', 'wrong-time', 'wrong-sender', 'duplicate-row', 'duplicate-pane'])(
    'refuses malformed or locally hidden retained thread content: %s', change => {
      const layout = renderLeaf();
      const pane = layout.querySelector<HTMLElement>('section')!;
      const row = pane.firstElementChild as HTMLElement;
      const leaf = layout.querySelector<HTMLElement>('[data-drawer-leaf]')!;
      const main = layout.querySelector<HTMLElement>('.sc-chat-work__body')!;
      const catalog = layout.querySelector<HTMLElement>('[data-drawer-catalog]')!;
      if (change === 'moving-leaf') layout.dataset.leafProgress = '0.5';
      if (change === 'moving-work') layout.dataset.navigationProgress = '0.5';
      if (change === 'no-side-panel') layout.dataset.chatSidePanelOpen = 'false';
      if (change === 'wrong-assembly') layout.dataset.drawerAssembly = 'foreign';
      if (change === 'hidden-leaf') leaf.setAttribute('aria-hidden', 'true');
      if (change === 'inert-leaf') leaf.setAttribute('inert', '');
      if (change === 'wrong-leaf-layout' || change === 'wrong-catalog-layout') {
        const foreign = document.createElement('div');
        foreign.setAttribute('data-social-chat-layout', 'true');
        document.body.append(foreign);
        foreign.append(change === 'wrong-leaf-layout' ? leaf : catalog);
      }
      if (change === 'no-main-inert') main.removeAttribute('inert');
      if (change === 'no-catalog-inert') catalog.removeAttribute('inert');
      if (change === 'no-main-hidden') main.setAttribute('aria-hidden', 'false');
      if (change === 'no-catalog-hidden') catalog.setAttribute('aria-hidden', 'false');
      if (change === 'hidden-pane') pane.hidden = true;
      if (change === 'hidden-row') row.style.opacity = '0';
      if (change === 'hidden-sender') row.querySelector<HTMLElement>('[data-chat-avatar-ptid]')!.hidden = true;
      if (change === 'hidden-time') row.querySelector<HTMLElement>('.sc-msg-time')!.hidden = true;
      if (change === 'wrong-time') row.querySelector('.sc-msg-time')!.textContent = 'wrong';
      if (change === 'wrong-sender') row.querySelector<HTMLElement>('[data-chat-avatar-ptid]')!.dataset.chatAvatarPtid = 'foreign';
      if (change === 'duplicate-row') pane.append(row.cloneNode(true));
      if (change === 'duplicate-pane') main.append(pane.cloneNode(true));
      expect(observe().accepted).toBe(false);
    });
  it('requires the ordinary main surface when there is no original thread target', () => {
    renderLeaf();
    document.querySelector('aside')!.remove();
    expect(observeMessagingPresentation('conversation', [root]).accepted).toBe(false);
  });
  it.each(['hidden-pane', 'duplicate-pane', 'wrong-pane', 'hidden-panel', 'duplicate-panel',
    'wrong-panel', 'foreign-pane', 'foreign-panel', 'empty-panel-marker', 'invalid-panel-marker',
    'closed-panel-marker', 'unvalued-pane', 'duplicate-row',
    'duplicate-wrong-sender', 'wrong-sender', 'hidden-row', 'inert-row',
    'hidden-time', 'missing-time', 'duplicate-time', 'wrong-time', 'missing-sender', 'duplicate-sender',
    'hidden-sender', 'excluded-mounted', 'missing-root', 'mixed-root', 'time-whitespace'])('refuses %s before allowing virtualization', change => {
      render();
      const pane = document.querySelector<HTMLElement>('section')!, panel = document.querySelector<HTMLElement>('aside')!;
      const row = pane.firstElementChild as HTMLElement, time = row.querySelector<HTMLElement>('.sc-msg-time')!;
      if (change === 'hidden-pane') pane.hidden = true;
      if (change === 'duplicate-pane') document.body.append(pane.cloneNode(true));
      if (change === 'wrong-pane') pane.dataset.chatConversationPane = 'foreign';
      if (change === 'hidden-panel') panel.style.visibility = 'hidden';
      if (change === 'duplicate-panel') document.body.append(panel.cloneNode(true));
      if (change === 'wrong-panel') panel.dataset.chatThreadRoot = 'foreign';
      if (change === 'foreign-pane' || change === 'unvalued-pane') {
        const foreign = pane.cloneNode(true) as HTMLElement;
        foreign.dataset.chatConversationPane = change === 'foreign-pane' ? 'foreign' : '';
        document.body.append(foreign);
      }
      if (change === 'foreign-panel') {
        const foreign = panel.cloneNode(true) as HTMLElement;
        foreign.dataset.chatThreadRoot = 'foreign'; document.body.append(foreign);
      }
      if (['empty-panel-marker', 'invalid-panel-marker', 'closed-panel-marker'].includes(change)) {
        const foreign = panel.cloneNode(true) as HTMLElement;
        foreign.dataset.chatThreadRoot = 'foreign';
        foreign.dataset.chatThreadPanel = change === 'empty-panel-marker' ? ''
          : change === 'invalid-panel-marker' ? 'invalid' : 'closed';
        document.body.append(foreign);
      }
      if (change === 'duplicate-row') pane.append(row.cloneNode(true));
      if (change === 'duplicate-wrong-sender') {
        const duplicate = row.cloneNode(true) as HTMLElement;
        duplicate.querySelector<HTMLElement>('[data-chat-avatar-ptid]')!.dataset.chatAvatarPtid = 'foreign';
        pane.append(duplicate);
      }
      if (change === 'wrong-sender') row.querySelector<HTMLElement>('[data-chat-avatar-ptid]')!.dataset.chatAvatarPtid = 'foreign';
      if (change === 'hidden-row') row.style.opacity = '0';
      if (change === 'inert-row') row.setAttribute('inert', '');
      if (change === 'hidden-time') time.setAttribute('aria-hidden', 'true');
      if (change === 'missing-time') time.remove();
      if (change === 'duplicate-time') row.append(time.cloneNode(true));
      if (change === 'wrong-time') time.textContent = 'wrong';
      if (change === 'time-whitespace') time.textContent = ` ${time.textContent} `;
      if (change === 'missing-sender') row.querySelector('[data-chat-avatar-ptid]')!.remove();
      if (change === 'duplicate-sender') row.append(row.querySelector('[data-chat-avatar-ptid]')!.cloneNode(true));
      if (change === 'hidden-sender') row.querySelector<HTMLElement>('[data-chat-avatar-ptid]')!.style.display = 'none';
      if (change === 'excluded-mounted') { row.dataset.messageUlid = 'reply'; }
      if (change === 'missing-root') panel.firstElementChild!.remove();
      const result = change === 'mixed-root' ? observeMessagingPresentation('conversation', [root],
        { rootId: 'root', root: { ...root, senderPtid: 'foreign' }, replies: [reply] }) : observe();
      expect(result.accepted).toBe(false);
    });
  it.each([undefined, '12', -1, NaN, Infinity, -Infinity, 8.64e15 + 1])('refuses timestamp %s at observation boundary', value => {
    render();
    expect(observeMessagingPresentation('conversation', [{ ...root, sentAtMs: value as number }]).accepted).toBe(false);
  });
  it('observes the original display:contents avatar wrapper only while its content is rendered', () => {
    render();
    const avatar = document.querySelector<HTMLElement>('section [data-chat-avatar-ptid]')!;
    avatar.style.display = 'contents';
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return { height: this === avatar ? 0 : 30 } as DOMRect;
    });
    expect(observe().accepted).toBe(true);
    (avatar.firstElementChild as HTMLElement).hidden = true;
    expect(observe().accepted).toBe(false);
  });
  it('allows known zero only when the mounted empty node exists', () => {
    root.sentAtMs = 0; render();
    const result = observe(); expect(result.accepted).toBe(true);
    if (!result.accepted) throw new Error(result.reason);
    expect(result.messages[0]).toMatchObject({ at: { status: 'acquired', value: '' },
      timeEvidence: { sentAtMs: 0, resolved: '' } });
    document.querySelector('.sc-msg-time')!.textContent = ' ';
    expect(observe().accepted).toBe(false);
    document.querySelector('.sc-msg-time')!.remove();
    expect(observe().accepted).toBe(false);
  });
  it('refuses the root inside replies even when its time and owner match', () => {
    render();
    expect(observeMessagingPresentation('conversation', [root, reply],
      { rootId: 'root', root, replies: [root, reply] })).toEqual({
      accepted: false, reason: 'thread-root:included-as-reply',
    });
  });
  it.each(['-1', 'NaN', '9007199254740993', ''])('keeps malformed unread unknown: %s', raw => {
    render(); document.querySelector<HTMLElement>('[data-pt-conversation-item]')!.dataset.chatConversationUnread = raw;
    const result = observe();
    if (!result.accepted) throw new Error(result.reason);
    expect(result.conversation.unread).toEqual({ status: 'unknown' });
  });
});

describe('original formatter compatibility (SOURCE_CHECK)', () => {
  it.each([0, -0, -1, 12, 12.5, NaN, Infinity, -Infinity, 8.64e15 + 1])('preserves both original guards for %s', value => {
    const expectedMain = value <= 0 ? '' : new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const expectedThread = value > 0 ? new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
    expect(formatChatMessageTime(value, 'main')).toBe(expectedMain);
    expect(formatChatMessageTime(value, 'thread')).toBe(expectedThread);
  });
  it('uses the original empty locale array and hour/minute options without normalization', () => {
    const format = vi.spyOn(Date.prototype, 'toLocaleTimeString').mockReturnValue('native-time');
    expect(formatChatMessageTime(12, 'main')).toBe('native-time');
    expect(formatChatMessageTime(12, 'thread')).toBe('native-time');
    expect(format.mock.calls).toEqual([[[], { hour: '2-digit', minute: '2-digit' }], [[], { hour: '2-digit', minute: '2-digit' }]]);
  });
});
