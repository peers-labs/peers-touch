import { AgentWorkbench } from '../components/agent/workbench/AgentWorkbench';
import { usePeerLandingSession } from '../hooks/usePeerLandingSession';
import { usePageContext } from '../kernel/usePageContext';

/**
 * Dedicated 小派/Peer surface.
 *
 * Unlike the generic `agent` workbench (which lists and switches every
 * agent), this surface is locked to the built-in Peer: the multi-agent
 * roster rail is hidden and the conversation-history rail stays. Other
 * agents are reached through the primary `agent` entry.
 */
export function PeerChatPage() {
  usePeerLandingSession();
  const { navigation } = usePageContext();

  return (
    <AgentWorkbench
      peerLocked
      onSwitchAgents={() => navigation.navigateTo('agent')}
    />
  );
}
