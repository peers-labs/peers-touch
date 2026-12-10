export interface AgentTaskPlacement {
  id: string;
  sortOrder?: string;
  createdAt: number;
}

/** Original Conversation placement: fixed ranks, inherited rows, then append
 * ranks. Activity time is deliberately absent from this contract. */
export function compareAgentTaskPlacement(a: AgentTaskPlacement, b: AgentTaskPlacement): number {
  const placement = (value = '') => {
    const append = value.startsWith('append:');
    const rank = append ? value.slice(7) : value;
    if (/^\d+$/.test(rank) && Number.isSafeInteger(Number(rank))) {
      return { group: append ? 2 : 0, rank: Number(rank) };
    }
    return { group: 1, rank: 0 };
  };
  const first = placement(a.sortOrder), second = placement(b.sortOrder);
  return first.group - second.group || first.rank - second.rank
    || b.createdAt - a.createdAt || a.id.localeCompare(b.id);
}
