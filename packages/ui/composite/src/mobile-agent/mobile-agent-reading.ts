/** Locate original message IDs, without assuming nested offset parents. */
export function mobileAgentReadingTarget(node: HTMLElement, messageId?: string, turnId?: string) {
  const selector = messageId ? '[data-mobile-agent-message]' : '[data-mobile-agent-turn]';
  const key = messageId ? 'mobileAgentMessage' : 'mobileAgentTurn';
  const id = messageId || turnId;
  return id ? [...node.querySelectorAll<HTMLElement>(selector)].find(item => item.dataset[key] === id) : undefined;
}

export function mobileAgentReadingOffset(node: HTMLElement, target: HTMLElement, inset = 0) {
  return node.scrollTop + target.getBoundingClientRect().top - node.getBoundingClientRect().top - inset;
}

export function mobileAgentReadingAnchor(node: HTMLElement, inset = 0) {
  const top = node.getBoundingClientRect().top + inset;
  const visible = [...node.querySelectorAll<HTMLElement>('[data-mobile-agent-message]')]
    .filter(item => item.getClientRects().length > 0);
  return visible.find(item => item.getBoundingClientRect().bottom > top + 1) ?? visible[visible.length - 1];
}
