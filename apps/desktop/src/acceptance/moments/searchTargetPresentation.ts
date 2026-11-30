/** Read only the current original card's resolved labels, never its body. */
type Acquired<T> = { status: 'acquired'; value: T } | { status: 'unknown' };
const acquired = <T>(value: T | undefined): Acquired<T> =>
  value === undefined ? { status: 'unknown' } : { status: 'acquired', value };
function visible(element: HTMLElement) {
  return !element.closest('[hidden], [aria-hidden="true"]') && element.getBoundingClientRect().height > 0;
}
function display(owner: HTMLElement | undefined, authorSelector: string, avatarSelector: string, timeSelector: string) {
  const author = owner?.querySelector<HTMLElement>(authorSelector);
  const avatar = owner?.querySelector<HTMLElement>(avatarSelector);
  // A remote bitmap is not a letter tile. Its appearance remains unknown.
  const content = avatar?.querySelector(':scope > .pt-button-content') ?? avatar;
  const tile = avatar && !avatar.querySelector('img') ? content?.firstElementChild as HTMLElement | null : null;
  const paint = tile ? getComputedStyle(tile) : undefined;
  const tone = paint ? paint.backgroundImage !== 'none' ? paint.backgroundImage : paint.backgroundColor : undefined;
  const time = owner?.querySelector<HTMLElement>(timeSelector);
  return {
    name: acquired(author?.textContent?.trim()),
    tone: acquired(tone), glyph: acquired(tile?.textContent?.trim()),
    time: acquired(time?.textContent?.trim()),
    dateTime: acquired(time?.getAttribute('datetime') ?? undefined),
    timeTitle: acquired(time?.getAttribute('title') ?? undefined),
  };
}
export function observeSocialPresentation(postId: string, commentIds: string[], viewerId: string, authorId: string) {
  const cards = typeof document === 'undefined' ? [] :
    [...document.querySelectorAll<HTMLElement>('[data-post-id]')]
      .filter(card => card.dataset.postId === postId && visible(card)
        && card.dataset.sessionPtid === viewerId && card.dataset.authorPtid === authorId);
  const card = cards.length === 1 ? cards[0] : undefined;
  return {
    post: {
      display: display(card, '.sk-post-name', '.sk-post-author', '.sk-post-time'),
      trust: acquired(card?.querySelector('[data-acceptance-id="social-trust-meta"]')
        ? [...card.querySelectorAll<HTMLElement>('.sk-trust-seg')]
          .map(segment => [...segment.childNodes].filter(node =>
            !(node instanceof Element && node.classList.contains('sk-trust-dot')))
            .map(node => node.textContent ?? '').join('').trim())
        : undefined),
    },
    comments: commentIds.map(id => {
      const rows = card ? [...card.querySelectorAll<HTMLElement>('[data-comment-id]')]
        .filter(row => row.dataset.commentId === id && visible(row)) : [];
      return { id, display: display(rows.length === 1 ? rows[0] : undefined,
        '[class~="pt-mom-comment-author"]', '[class~="pt-mom-comment-avatar"]', 'time') };
    }),
  };
}
