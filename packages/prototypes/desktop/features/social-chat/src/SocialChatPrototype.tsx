import { SocialChatPage } from './pages/SocialChatPage';

// The legacy desktop-shell frame was removed in favor of the North Star host
// (DesignDirections). The chat surface is self-contained; render it directly.
export function SocialChatPrototype() {
  return (
    <div style={{ height: '100%', minHeight: 0 }}>
      <SocialChatPage />
    </div>
  );
}
