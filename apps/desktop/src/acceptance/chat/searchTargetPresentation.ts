/** Original-owner observation. No request, navigation, scrolling or focus. */
import { formatChatMessageTime } from '../../components/chat/message/chatMessageModel';

type Acquired<T> = { status: 'acquired'; value: T } | { status: 'unknown' };
type Message = { id: string; senderPtid: string; sentAtMs: number; threadRootUlid?: string };
const acquired = <T>(value: T | undefined): Acquired<T> =>
  value === undefined ? { status: 'unknown' } : { status: 'acquired', value };
class PresentationFailure extends Error {}
function requirePresentation(condition: unknown, reason: string): asserts condition {
  if (!condition) throw new PresentationFailure(reason);
}
function visible(element: HTMLElement, inactiveBoundary?: HTMLElement): boolean {
  for (let node: HTMLElement | null = element; node && node !== inactiveBoundary; node = node.parentElement) {
    const style = getComputedStyle(node);
    if (node.hidden || node.getAttribute('aria-hidden') === 'true' || node.hasAttribute('inert')
      || style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse'
      || style.contentVisibility === 'hidden' || Number.parseFloat(style.opacity) === 0) return false;
  }
  // Native own-message avatars use a display:contents identity wrapper.
  return element.getBoundingClientRect().height > 0
    || getComputedStyle(element).display === 'contents'
      && [...element.children].some(child => child instanceof HTMLElement && visible(child, inactiveBoundary));
}
function uniqueOwner(elements: HTMLElement[], detail: string, inactiveBoundary?: HTMLElement) {
  requirePresentation(elements.length === 1, `${detail}:missing-or-duplicate-owner`);
  requirePresentation(visible(elements[0], inactiveBoundary), `${detail}:hidden-owner`);
  return elements[0];
}
/** SocialChatPage retains the catalog and pauses main only for a covering leaf. */
function inactiveThreadTracks(pane: HTMLElement, conversation: HTMLElement, panel: HTMLElement) {
  const layout = pane.closest<HTMLElement>('[data-social-chat-layout]');
  const main = pane.closest<HTMLElement>('.sc-chat-work__body');
  const catalog = conversation.closest<HTMLElement>('[data-drawer-catalog]');
  const work = main?.parentElement;
  const leaf = panel.closest<HTMLElement>('[data-drawer-leaf]');
  if (!layout || layout.dataset.drawerAssembly !== 'shared'
    || layout.dataset.chatSidePanelOpen !== 'true'
    || layout.dataset.navigationProgress !== '1' || layout.dataset.leafProgress !== '1'
    || !main || !catalog || !leaf || !work
    || work.dataset.drawerWork !== 'true' || work.dataset.visible !== 'true'
    || work.getAttribute('aria-hidden') !== 'false' || work.hasAttribute('inert')
    || catalog.dataset.drawerCatalog !== 'true'
    || !catalog.classList.contains('sc-catalog-guide')
    || leaf.dataset.visible !== 'true' || leaf.getAttribute('aria-hidden') !== 'false'
    || leaf.hasAttribute('inert')
    || [catalog, leaf].some(track => track.closest('[data-social-chat-layout]') !== layout)
    || catalog.getAttribute('aria-hidden') !== 'true' || !catalog.hasAttribute('inert')
    || !['true', 'false'].includes(leaf.dataset.docked ?? '')) return undefined;
  const docked = leaf.dataset.docked === 'true';
  if (docked ? main.getAttribute('aria-hidden') !== 'false' || main.hasAttribute('inert')
    : main.getAttribute('aria-hidden') !== 'true' || !main.hasAttribute('inert')) return undefined;
  return { main: docked ? undefined : main, catalog };
}
function tileTone(avatar: HTMLElement | undefined, imageBackdrop = false) {
  if (!avatar) return acquired<string>(undefined);
  const image = avatar.querySelector('img');
  if (image) return acquired(imageBackdrop ? getComputedStyle(image).backgroundColor : undefined);
  const content = avatar.querySelector(':scope > .pt-button-content') ?? avatar;
  const tile = content.firstElementChild;
  if (!(tile instanceof HTMLElement)) return acquired<string>(undefined);
  const paint = getComputedStyle(tile);
  return acquired(paint.backgroundImage && paint.backgroundImage !== 'none'
    ? paint.backgroundImage : paint.backgroundColor);
}
function tileImage(avatar: HTMLElement | undefined, inactiveBoundary?: HTMLElement) {
  const images = avatar?.querySelectorAll('img');
  const image = images?.length === 1 ? images[0] : undefined;
  return acquired(image && visible(image, inactiveBoundary) && image.complete && image.naturalWidth > 0
    ? image.currentSrc || image.src : undefined);
}
function label(owner: HTMLElement, selector: string, inactiveBoundary?: HTMLElement) {
  const candidates = [...owner.querySelectorAll<HTMLElement>(selector)];
  return acquired(candidates.length === 1 && visible(candidates[0], inactiveBoundary)
    ? candidates[0].textContent?.trim() : undefined);
}
function messageDisplay(owner: HTMLElement, message: Message, surface: 'main' | 'thread',
  inactiveBoundary?: HTMLElement) {
  const { id, senderPtid, sentAtMs } = message;
  requirePresentation(typeof sentAtMs === 'number' && Number.isFinite(sentAtMs) && sentAtMs >= 0
    && !Number.isNaN(new Date(sentAtMs).getTime()), `${surface}:${id}:invalid-timestamp`);
  const resolved = formatChatMessageTime(sentAtMs, surface);
  const selector = surface === 'main' ? '[data-message-ulid]' : '[data-thread-message-id]';
  // Count raw IDs first: a duplicate with a wrong sender is still a duplicate.
  const rows = [...owner.querySelectorAll<HTMLElement>(selector)].filter(row =>
    (surface === 'main' ? row.dataset.messageUlid : row.dataset.threadMessageId) === id);
  const excluded = surface === 'main' && !!message.threadRootUlid;
  requirePresentation(rows.length <= 1, `${surface}:${id}:duplicate-row`);
  requirePresentation(!excluded || rows.length === 0, `${surface}:${id}:excluded-row-mounted`);
  let at = acquired<string>(undefined), tone = acquired<string>(undefined);
  if (rows.length) {
    const row = rows[0];
    requirePresentation(visible(row, inactiveBoundary), `${surface}:${id}:hidden-row`);
    requirePresentation(row.closest(surface === 'main' ? '[data-chat-conversation-pane]'
      : '[data-chat-thread-panel]') === owner, `${surface}:${id}:wrong-row-owner`);
    const ownNodes = (nodeSelector: string) => [...row.querySelectorAll<HTMLElement>(nodeSelector)]
      .filter(node => node.closest(selector) === row);
    const avatars = ownNodes('[data-chat-avatar-ptid]');
    requirePresentation(avatars.length === 1 && avatars[0].dataset.chatAvatarPtid === senderPtid,
      `${surface}:${id}:missing-duplicate-or-wrong-sender`);
    requirePresentation(visible(avatars[0], inactiveBoundary), `${surface}:${id}:hidden-sender`);
    const times = ownNodes(surface === 'main' ? '.sc-msg-time' : '.sc-thread__time');
    requirePresentation(times.length === 1, `${surface}:${id}:missing-or-duplicate-time`);
    requirePresentation(visible(times[0], inactiveBoundary), `${surface}:${id}:hidden-time`);
    requirePresentation(times[0].textContent === resolved, `${surface}:${id}:time-mismatch`);
    // DOM presence and an acquired time node do not assert screen visibility.
    // The separate settled-track witness marks the retained inactive surface.
    at = acquired(times[0].textContent ?? undefined);
    tone = tileTone(avatars[0]);
  }
  return { id, at, tone, timeEvidence: {
    owner: 'desktop.chatMessageModel.formatChatMessageTime' as const,
    surface, messageId: id, senderPtid, sentAtMs, resolved,
    domState: excluded ? 'not-on-surface' as const
      : rows.length ? 'mounted' as const : 'not-mounted' as const,
    domAt: at,
  } };
}
export function observeMessagingPresentation(
  conversationId: string, messages: Message[],
  thread?: { rootId: string; root: Message; replies: Message[] },
) {
  try {
    requirePresentation(typeof document !== 'undefined', 'missing-document');
    const elements = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)];
    // React serializes the session rail's boolean data marker as "true".
    // Only that exact rail is unaddressed; all other panes remain qualified.
    // Establish the whole addressed owner set before checking the expected ID.
    const panes = elements('[data-chat-conversation-pane]').filter(element =>
      !(element.dataset.chatConversationPane === 'true' && element.classList.contains('sc-sessions')
        && element.hasAttribute('data-rail-tab')));
    const conversations = elements('[data-pt-conversation-item]')
      .filter(element => element.dataset.ptConversationItem === conversationId);
    // ChatThreadPanel unmounts when closed; any mounted marker must be open.
    const panels = elements('[data-chat-thread-panel]');
    requirePresentation(panels.every(element => element.dataset.chatThreadPanel === 'open'),
      'thread-panel:malformed-marker');
    const panel = thread ? uniqueOwner(panels, 'thread-panel') : undefined;
    requirePresentation(thread ? panel?.dataset.chatThreadRoot === thread.rootId : panels.length === 0,
      'thread-panel:wrong-owner');
    const inactive = thread && panel && panes.length === 1 && conversations.length === 1
      ? inactiveThreadTracks(panes[0], conversations[0], panel) : undefined;
    const pane = uniqueOwner(panes, 'conversation-pane', inactive?.main);
    requirePresentation(pane.dataset.chatConversationPane === conversationId, 'conversation-pane:wrong-owner');
    const conversation = uniqueOwner(conversations, 'conversation-row', inactive?.catalog);
    requirePresentation(!thread || thread.root.id === thread.rootId
      && messages.some(message => message.id === thread.rootId
        && message.senderPtid === thread.root.senderPtid && message.sentAtMs === thread.root.sentAtMs),
    'thread-root:mixed-owner');
    requirePresentation(!thread || !thread.replies.some(message => message.id === thread.rootId),
      'thread-root:included-as-reply');
    const rawUnread = conversation.dataset.chatConversationUnread;
    const unread = rawUnread !== undefined && /^(0|[1-9]\d*)$/.test(rawUnread) ? Number(rawUnread) : undefined;
    const threadRoot = thread && panel ? messageDisplay(panel, thread.root, 'thread') : undefined;
    requirePresentation(!threadRoot || threadRoot.timeEvidence.domState === 'mounted', 'thread-root:missing-row');
    return {
      accepted: true as const,
      ...(inactive && thread ? { inactiveTracks: {
        owner: 'desktop.SocialChatPage' as const, conversationId, threadRootId: thread.rootId,
        navigationProgress: 1, leafProgress: 1,
        main: inactive.main ? 'inert' as const : 'interactive' as const, catalog: 'inert' as const,
      } } : {}),
      conversation: {
        name: label(conversation, '.sc-session-row__name-text', inactive?.catalog),
        lastAt: label(conversation, '.sc-session-row__time', inactive?.catalog),
        tone: tileTone(conversation.querySelector<HTMLElement>('.sc-session-avatar') ?? undefined, true),
        avatar: tileImage(conversation.querySelector<HTMLElement>('.sc-session-avatar') ?? undefined, inactive?.catalog),
        unread: acquired(unread !== undefined && Number.isSafeInteger(unread) ? unread : undefined),
        pinned: acquired(conversation.classList.contains('is-pinned-row')),
      },
      messages: messages.map(message => messageDisplay(pane, message, 'main', inactive?.main)),
      ...(thread && panel ? { threadRoot,
        replies: thread.replies.map(message => messageDisplay(panel, message, 'thread')) } : {}),
    };
  } catch (error) {
    if (!(error instanceof PresentationFailure)) throw error;
    return { accepted: false as const, reason: error.message };
  }
}
