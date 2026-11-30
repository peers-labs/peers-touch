/** Read only the current original card's resolved labels, never its body. */
type Acquired<T> = { status: 'acquired'; value: T } | { status: 'unknown' };
const acquired = <T>(value: T | undefined): Acquired<T> =>
  value === undefined ? { status: 'unknown' } : { status: 'acquired', value };
function visible(element: HTMLElement) {
  if (element.closest('[hidden], [aria-hidden="true"]') || element.getBoundingClientRect().height <= 0) return false;
  for (let node: HTMLElement | null = element; node; node = node.parentElement) {
    const style = getComputedStyle(node);
    if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse'
      || Number.parseFloat(style.opacity) === 0 || style.contentVisibility === 'hidden') return false;
  }
  return true;
}
function display(owner: HTMLElement | undefined, authorSelector: string, avatarSelector: string, timeSelector: string) {
  // Descendant replies belong to their own row. A root without a time or
  // author must not borrow that label from its first reply.
  const own = (selector: string) => {
    const candidates = owner ? [...owner.querySelectorAll<HTMLElement>(selector)]
      .filter(element => owner.matches('[data-comment-id]')
      ? element.closest('[data-comment-id]') === owner
      : !element.closest('[data-comment-id]') && element.closest('[data-post-id]') === owner) : [];
    return candidates.length === 1 && visible(candidates[0]) ? candidates[0] : undefined;
  };
  const author = own(authorSelector);
  const avatar = own(avatarSelector);
  // A remote bitmap is not a letter tile. Its appearance remains unknown.
  const content = avatar?.querySelector(':scope > .pt-button-content') ?? avatar;
  const tile = avatar && !avatar.querySelector('img') ? content?.firstElementChild as HTMLElement | null : null;
  const paint = tile ? getComputedStyle(tile) : undefined;
  const tone = paint ? paint.backgroundImage !== 'none' ? paint.backgroundImage : paint.backgroundColor : undefined;
  const time = own(timeSelector);
  return {
    name: acquired(author?.textContent?.trim()),
    tone: acquired(tone), glyph: acquired(tile?.textContent?.trim()),
    time: acquired(time?.textContent?.trim()),
    dateTime: acquired(time?.getAttribute('datetime') ?? undefined),
    timeTitle: acquired(time?.getAttribute('title') ?? undefined),
  };
}
function commentTopology(card: HTMLElement | undefined, ids: string[]) {
  if (!card || new Set(ids).size !== ids.length) return acquired<{
    id: string; parentId?: string; depth: 0 | 1;
  }[]>(undefined);
  const rows = [...card.querySelectorAll<HTMLElement>('[data-comment-id]')]
    .filter(row => row.closest('[data-post-id]') === card);
  const expected = new Set(ids);
  const observed = new Set<string>();
  const topology: { id: string; parentId?: string; depth: 0 | 1 }[] = [];
  for (const row of rows) {
    const id = row.dataset.commentId!;
    const parent = row.parentElement?.closest<HTMLElement>('[data-comment-id]');
    const depth = row.dataset.depth;
    if (!visible(row) || !expected.has(id) || observed.has(id)
      || row.tagName !== 'LI' || row.parentElement?.tagName !== 'UL'
      || depth !== (parent ? '1' : '0')
      || parent && (parent.closest('[data-post-id]') !== card
        || parent.dataset.depth !== '0' || !observed.has(parent.dataset.commentId!))) {
      return acquired<typeof topology>(undefined);
    }
    observed.add(id);
    topology.push({ id, ...(parent ? { parentId: parent.dataset.commentId! } : {}), depth: parent ? 1 : 0 });
  }
  return acquired(observed.size === ids.length ? topology : undefined);
}
export function observeSocialPresentation(postId: string, commentIds: string[], viewerId: string, authorId: string) {
  const cards = typeof document === 'undefined' ? [] :
    [...document.querySelectorAll<HTMLElement>('[data-post-id]')]
      .filter(card => card.dataset.postId === postId && visible(card)
        && card.dataset.sessionPtid === viewerId && card.dataset.authorPtid === authorId);
  const card = cards.length === 1 ? cards[0] : undefined;
  return {
    commentTopology: commentTopology(card, commentIds),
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
        .filter(row => row.dataset.commentId === id && row.closest('[data-post-id]') === card && visible(row)) : [];
      return { id, display: display(rows.length === 1 ? rows[0] : undefined,
        '[class~="pt-mom-comment-author"]', '[class~="pt-mom-comment-avatar"]', 'time') };
    }),
  };
}
