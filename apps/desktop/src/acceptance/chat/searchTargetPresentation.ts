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
function visible(element: HTMLElement): boolean {
  for (let node: HTMLElement | null = element; node; node = node.parentElement) {
    const style = getComputedStyle(node);
    if (node.hidden || node.getAttribute('aria-hidden') === 'true' || node.hasAttribute('inert')
      || style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse'
      || style.contentVisibility === 'hidden' || Number.parseFloat(style.opacity) === 0) return false;
  }
  // Native own-message avatars use a display:contents identity wrapper.
  return element.getBoundingClientRect().height > 0
    || getComputedStyle(element).display === 'contents'
      && [...element.children].some(child => child instanceof HTMLElement && visible(child));
}
function uniqueOwner(elements: HTMLElement[], detail: string) {
  requirePresentation(elements.length === 1, `${detail}:missing-or-duplicate-owner`);
  requirePresentation(visible(elements[0]), `${detail}:hidden-owner`);
  return elements[0];
}
function tileTone(avatar: HTMLElement | undefined) {
  if (!avatar || avatar.querySelector('img')) return acquired<string>(undefined);
  const content = avatar.querySelector(':scope > .pt-button-content') ?? avatar;
  const tile = content.firstElementChild;
  if (!(tile instanceof HTMLElement)) return acquired<string>(undefined);
  const paint = getComputedStyle(tile);
  return acquired(paint.backgroundImage && paint.backgroundImage !== 'none'
    ? paint.backgroundImage : paint.backgroundColor);
}
function label(owner: HTMLElement, selector: string) {
  const candidates = [...owner.querySelectorAll<HTMLElement>(selector)];
  return acquired(candidates.length === 1 && visible(candidates[0])
    ? candidates[0].textContent?.trim() : undefined);
}
function messageDisplay(owner: HTMLElement, message: Message, surface: 'main' | 'thread') {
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
    requirePresentation(visible(row), `${surface}:${id}:hidden-row`);
    requirePresentation(row.closest(surface === 'main' ? '[data-chat-conversation-pane]'
      : '[data-chat-thread-panel]') === owner, `${surface}:${id}:wrong-row-owner`);
    const ownNodes = (nodeSelector: string) => [...row.querySelectorAll<HTMLElement>(nodeSelector)]
      .filter(node => node.closest(selector) === row);
    const avatars = ownNodes('[data-chat-avatar-ptid]');
    requirePresentation(avatars.length === 1 && avatars[0].dataset.chatAvatarPtid === senderPtid,
      `${surface}:${id}:missing-duplicate-or-wrong-sender`);
    requirePresentation(visible(avatars[0]), `${surface}:${id}:hidden-sender`);
    const times = ownNodes(surface === 'main' ? '.sc-msg-time' : '.sc-thread__time');
    requirePresentation(times.length === 1, `${surface}:${id}:missing-or-duplicate-time`);
    requirePresentation(visible(times[0]), `${surface}:${id}:hidden-time`);
    at = acquired(times[0].textContent ?? undefined);
    requirePresentation(at.status === 'acquired' && at.value === resolved, `${surface}:${id}:time-mismatch`);
    tone = tileTone(avatars[0]);
  }
  return { id, at, tone, timeEvidence: {
    owner: 'desktop.chatMessageModel.formatChatMessageTime' as const,
    surface, messageId: id, senderPtid, sentAtMs, resolved,
    domState: excluded ? 'not-on-surface' as const : rows.length ? 'mounted' as const : 'not-mounted' as const,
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
    const pane = uniqueOwner(panes, 'conversation-pane');
    requirePresentation(pane.dataset.chatConversationPane === conversationId, 'conversation-pane:wrong-owner');
    const conversation = uniqueOwner(elements('[data-pt-conversation-item]')
      .filter(element => element.dataset.ptConversationItem === conversationId), 'conversation-row');
    // ChatThreadPanel unmounts when closed; any mounted marker must be open.
    const panels = elements('[data-chat-thread-panel]');
    requirePresentation(panels.every(element => element.dataset.chatThreadPanel === 'open'),
      'thread-panel:malformed-marker');
    const panel = thread ? uniqueOwner(panels, 'thread-panel') : undefined;
    requirePresentation(thread ? panel?.dataset.chatThreadRoot === thread.rootId : panels.length === 0,
      'thread-panel:wrong-owner');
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
      conversation: {
        name: label(conversation, '.sc-session-row__name-text'),
        lastAt: label(conversation, '.sc-session-row__time'),
        tone: tileTone(conversation.querySelector<HTMLElement>('.sc-session-avatar') ?? undefined),
        unread: acquired(unread !== undefined && Number.isSafeInteger(unread) ? unread : undefined),
        pinned: acquired(conversation.classList.contains('is-pinned-row')),
      },
      messages: messages.map(message => messageDisplay(pane, message, 'main')),
      ...(thread && panel ? { threadRoot,
        replies: thread.replies.map(message => messageDisplay(panel, message, 'thread')) } : {}),
    };
  } catch (error) {
    if (!(error instanceof PresentationFailure)) throw error;
    return { accepted: false as const, reason: error.message };
  }
}
