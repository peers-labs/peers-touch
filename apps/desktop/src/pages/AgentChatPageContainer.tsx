import { AgentChatPage } from './AgentChatPage';

// The generic Agent entry is the full multi-agent workbench. The dedicated
// 小派/Peer surface lives on the `peer` page (PeerChatPage) and owns the
// built-in Peer lock, so this container must not force a selection.
export function AgentChatPageContainer() {
  return <AgentChatPage />;
}
