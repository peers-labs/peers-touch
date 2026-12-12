import { useEffect, useRef } from 'react';
import { useAgentStore } from '../store/agent';
import { openAgentChatSession } from '../services/openAgentChatSession';
import { log } from '../utils/logger';
import { usePageContext } from '../kernel/usePageContext';

/**
 * Locks the dedicated 小派/Peer surface to the built-in personal assistant.
 *
 * The primary rail keeps two distinct entries:
 * - `peer` (小派): this immersive, Peer-only conversation surface;
 * - `agent` (智能体): the full multi-agent workbench where any agent can be
 *   chosen.
 *
 * Entering the Peer surface always resolves the built-in Peer and opens its
 * session. The lock is activation-scoped: leaving the surface resets the
 * one-shot guard so a later return re-asserts Peer even after the user picked
 * another agent in the generic workbench.
 */
export function usePeerLandingSession(): void {
  const { router } = usePageContext();
  const active = router.page === 'peer';
  const agents = useAgentStore((state) => state.agents);
  const issuedForRef = useRef<string | null>(null);

  useEffect(() => {
    if (!active) {
      issuedForRef.current = null;
      return;
    }
    if (agents.length === 0) return;

    const peer =
      agents.find((agent) => agent.builtinKey === 'peer')
      ?? agents.find((agent) => agent.isDefault)
      ?? agents[0];
    if (!peer) return;

    // Do NOT mutate the shared `agentRosterOpen` flag here: the generic
    // `agent` page owns that roster state. The Peer surface hides its roster
    // via the `peerLocked` workbench prop instead.

    if (useAgentStore.getState().selectedAgent === peer.name) {
      issuedForRef.current = peer.name;
      return;
    }
    if (issuedForRef.current === peer.name) return;
    issuedForRef.current = peer.name;

    void openAgentChatSession(peer, {
      draftTitle: peer.title || peer.name,
      reason: 'peer-entry',
    }).catch((error: unknown) => {
      // A missing/empty conversation must not break the immersive shell; the
      // workbench keeps its draft/empty state and the user can retry.
      issuedForRef.current = null;
      log.warn('peerLanding', 'open session failed', error);
    });
  }, [active, agents]);
}
