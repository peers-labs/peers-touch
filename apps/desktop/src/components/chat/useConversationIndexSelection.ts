import { useCallback, useState } from 'react';

/**
 * Owns the RequestIndex selection for one conversation.
 *
 * `readingMessageId` is a scroll-spy projection derived from viewport
 * geometry. Right after an explicit index jump it can keep resolving to the
 * previous turn: a tall preceding assistant answer still crosses the spy's
 * top threshold band while the destination prompt is already in view. An
 * explicit click is a stronger user intent, so the navigated id is pinned as
 * the single active id until the reader scrolls again on the REAL virtualized
 * scroll element (wheel / touch / scrollbar drag / keyboard) or the
 * conversation changes.
 *
 * Programmatic `locateMessage` scrolling never calls {@link handleUserScroll}:
 * the intent is emitted only from genuine user input gestures attached to the
 * scroll element, so a smooth programmatic glide cannot release the pin.
 */
export function useConversationIndexSelection(
  readingMessageId: string | null,
  sessionKey: string,
) {
  const [pinnedId, setPinnedId] = useState<string | null>(null);
  // Reset the pin when the session changes using the React-supported
  // adjust-state-during-render pattern (no effect cascade).
  const [trackedSessionKey, setTrackedSessionKey] = useState(sessionKey);
  if (trackedSessionKey !== sessionKey) {
    setTrackedSessionKey(sessionKey);
    setPinnedId(null);
  }

  const pinNavigation = useCallback((id: string) => {
    setPinnedId(id);
  }, []);

  const releasePin = useCallback(() => {
    setPinnedId(null);
  }, []);

  // Stable event/callback boundary for MessageList's real-scroll intent.
  const handleUserScroll = useCallback(() => {
    setPinnedId(null);
  }, []);

  return {
    activeId: pinnedId ?? readingMessageId,
    pinned: pinnedId !== null,
    pinNavigation,
    releasePin,
    handleUserScroll,
  };
}
