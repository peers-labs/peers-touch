import { useEffect, useRef, useState } from 'react';
import {
  CONVERSATION_FLOOR_WIDTH, NARROW_WIDTH, ROSTER_COLLAPSED_WIDTH, ROSTER_WIDTH,
  TOPIC_COLLAPSED_WIDTH, TOPIC_WIDTH, ULTRA_NARROW_WIDTH,
  type RailState, type WorkbenchLayout,
} from './types';

/**
 * Observe an element's content-box width. Browser ResizeObserver only —
 * no foreign layout library. Width 0 means "not measured yet", matching the
 * production deriveAgentWorkbenchLayout guard.
 */
export function useContainerWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const element = ref.current;
    if (!element) return undefined;
    const observer = new ResizeObserver((entries) => {
      const next = entries[0]?.contentRect.width;
      if (typeof next === 'number') setWidth(next);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return { ref, width };
}

/**
 * Left-rail layout only. The workbench overlays the unchanged conversation,
 * so opening/resizing it never changes this width budget. Topic then roster
 * yields to the 400px reading floor; ultra-narrow moves both to drawers.
 */
export function deriveLayout(
  width: number,
  agentRailOpen: boolean,
  topicRailOpen: boolean,
  options: { agentRailPresent?: boolean } = {},
): WorkbenchLayout {
  // A peer-locked surface hides the agent roster, so that rail must neither
  // consume width budget nor trigger the narrow mutual-exclusion rule.
  const agentRailPresent = options.agentRailPresent ?? true;
  const narrow = width > 0 && width < NARROW_WIDTH;
  const ultraNarrow = width > 0 && width < ULTRA_NARROW_WIDTH;

  if (ultraNarrow) {
    return {
      narrow,
      ultraNarrow,
      agentRail: 'hidden',
      topicRail: 'hidden',
      workbenchVisible: true,
    };
  }

  // Preferred rail geometry, honoring the narrow mutual-exclusion rule.
  let agentRail: RailState = !agentRailPresent
    ? 'hidden'
    : agentRailOpen ? 'expanded' : 'collapsed';
  const agentRailClaimsSpace = agentRailPresent && agentRailOpen;
  let topicRail: RailState = topicRailOpen && !(narrow && agentRailClaimsSpace)
    ? 'expanded'
    : 'collapsed';

  const railWidth = (state: RailState, expanded: number, collapsed: number) =>
    state === 'expanded' ? expanded : state === 'collapsed' ? collapsed : 0;

  // Fold fixed chrome in priority order until the conversation floor holds.
  const fits = () => {
    const fixed = railWidth(agentRail, ROSTER_WIDTH, ROSTER_COLLAPSED_WIDTH)
      + railWidth(topicRail, TOPIC_WIDTH, TOPIC_COLLAPSED_WIDTH);
    return width - fixed >= CONVERSATION_FLOOR_WIDTH;
  };

  if (width > 0) {
    if (topicRail === 'expanded' && !fits()) topicRail = 'collapsed';
    if (agentRail === 'expanded' && !fits()) agentRail = 'collapsed';
  }

  return {
    narrow,
    ultraNarrow,
    agentRail,
    topicRail,
    workbenchVisible: true,
  };
}
