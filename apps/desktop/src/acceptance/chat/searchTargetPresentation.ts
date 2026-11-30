/** Resolved labels on the original Chat owner. Never scroll, focus or acquire. */
type Acquired<T> = { status: 'acquired'; value: T } | { status: 'unknown' };
const acquired = <T>(value: T | undefined): Acquired<T> =>
  value === undefined ? { status: 'unknown' } : { status: 'acquired', value };
function painted(element: HTMLElement) {
  return !element.closest('[hidden], [aria-hidden="true"]') && element.getBoundingClientRect().height > 0;
}
function unique(elements: HTMLElement[], matches: (element: HTMLElement) => boolean) {
  const candidates = elements.filter(element => matches(element) && painted(element));
  return candidates.length === 1 ? candidates[0] : undefined;
}
function tileTone(avatar: HTMLElement | undefined) {
  if (!avatar || avatar.querySelector('img')) return acquired<string>(undefined);
  const content = avatar.querySelector(':scope > .pt-button-content') ?? avatar;
  const tile = content.firstElementChild;
  if (!(tile instanceof HTMLElement)) return acquired<string>(undefined);
  const paint = getComputedStyle(tile);
  return acquired(paint.backgroundImage !== 'none' ? paint.backgroundImage : paint.backgroundColor);
}
function label(owner: HTMLElement | undefined, selector: string) {
  return acquired(owner?.querySelector(selector)?.textContent?.trim());
}
export function observeMessagingPresentation(
  conversationId: string, messages: { id: string; senderPtid: string }[],
  thread?: { rootId: string; replies: { id: string; senderPtid: string }[] },
) {
  const elements = (selector: string) => typeof document === 'undefined' ? [] :
    [...document.querySelectorAll<HTMLElement>(selector)];
  const conversation = unique(elements('[data-pt-conversation-item]'),
    element => element.dataset.ptConversationItem === conversationId);
  const pane = unique(elements('[data-chat-conversation-pane]'),
    element => element.dataset.chatConversationPane === conversationId);
  const timeline = pane ? [...pane.querySelectorAll<HTMLElement>('[data-message-ulid]')] : [];
  const panel = unique(elements('[data-chat-thread-panel="open"]'),
    element => element.dataset.chatThreadRoot === thread?.rootId);
  const replies = panel ? [...panel.querySelectorAll<HTMLElement>('[data-thread-message-id]')] : [];
  const messageDisplay = (rows: HTMLElement[], id: string, sender: string, threaded = false) => {
    const row = unique(rows, element => (threaded ? element.dataset.threadMessageId : element.dataset.messageUlid) === id
      && !![...element.querySelectorAll<HTMLElement>('[data-chat-avatar-ptid]')]
        .find(avatar => avatar.dataset.chatAvatarPtid === sender));
    const avatar = row && [...row.querySelectorAll<HTMLElement>('[data-chat-avatar-ptid]')]
      .find(element => element.dataset.chatAvatarPtid === sender);
    return { id, at: label(row, threaded ? '.sc-thread__time' : '.sc-msg-time'), tone: tileTone(avatar) };
  };
  const rawUnread = conversation?.dataset.chatConversationUnread;
  const unread = rawUnread !== undefined && /^(0|[1-9]\d*)$/.test(rawUnread) ? Number(rawUnread) : undefined;
  return {
    conversation: {
      name: label(conversation, '.sc-session-row__name-text'),
      lastAt: label(conversation, '.sc-session-row__time'),
      tone: tileTone(conversation?.querySelector<HTMLElement>('.sc-session-avatar') ?? undefined),
      unread: acquired(unread !== undefined && Number.isSafeInteger(unread) ? unread : undefined),
      pinned: acquired(conversation ? conversation.classList.contains('is-pinned-row') : undefined),
    },
    // Full loaded order stays with the original owner. Unmounted rows remain
    // explicit unknowns; the Portal must not manufacture their display labels.
    messages: messages.map(message => messageDisplay(timeline, message.id, message.senderPtid)),
    ...(thread ? { replies: thread.replies.map(message =>
      messageDisplay(replies, message.id, message.senderPtid, true)) } : {}),
  };
}
