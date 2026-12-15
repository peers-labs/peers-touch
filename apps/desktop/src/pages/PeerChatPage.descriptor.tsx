import { registerPage } from '../kernel/page';
import { PeerChatPage } from './PeerChatPage';

export function registerPeerChatPage(): void {
  registerPage({
    id: 'peer',
    title: 'Peer',
    factory: () => <PeerChatPage />,
    // Cold launch lands here, so mount eagerly and keep the conversation
    // surface alive for instant return.
    preload: 'eager',
    keepAlive: 'forever',
    runtimes: ['agent-capability', 'agent-topic', 'agent-chat', 'agent-tool', 'social'],
  });
}
