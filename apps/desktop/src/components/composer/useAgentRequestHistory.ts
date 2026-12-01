import { useCallback, useRef, type KeyboardEvent } from 'react';
import { useChatStore, type ChatMessage } from '../../store/chat';
import { useSessionStore } from '../../store/session';
import type { AgentAttachmentRefInput } from '../../services/desktop_api';

export interface AgentRequestDraft {
  text: string;
  attachments: AgentAttachmentRefInput[];
}

/** History is a projection of actual admitted requests, not a second log. */
export function agentRequestHistory(messages: readonly ChatMessage[]): AgentRequestDraft[] {
  return messages.filter((message) => message.role === 'user' && message.turnId && !message.error)
    .map((message) => ({
      text: message.content,
      attachments: (message.attachments ?? []).map((item) => item.attachment)
        .filter((item): item is AgentAttachmentRefInput => Boolean(item))
        .map((item) => ({ ...item })),
    }));
}

export function useAgentRequestHistory(blocked = false) {
  const navigation = useRef<{
    scope: string; requests: AgentRequestDraft[]; index: number; draft: AgentRequestDraft;
  } | null>(null);
  const topic = useChatStore((state) => state.currentSessionKey);
  const epoch = useSessionStore((state) => state.sessionEpoch);
  const renderScope = useRef(`${epoch}:${topic}`);
  if (renderScope.current !== `${epoch}:${topic}`) {
    renderScope.current = `${epoch}:${topic}`;
    navigation.current = null;
  }
  const reset = useCallback(() => { navigation.current = null; }, []);
  const handleKeyDown = useCallback((event: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (blocked || !['ArrowUp', 'ArrowDown'].includes(event.key) || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey
      || event.nativeEvent.isComposing || event.currentTarget.selectionStart !== event.currentTarget.selectionEnd) return false;
    const state = useChatStore.getState();
    const session = useSessionStore.getState();
    const key = state.currentSessionKey;
    const scope = `${session.sessionEpoch}:${session.stationPeerId}:${session.currentUser?.actorPtid}:${key}`;
    if (navigation.current?.scope !== scope) navigation.current = null;
    const caret = event.currentTarget.selectionStart;
    if (event.key === 'ArrowUp' && event.currentTarget.value.slice(0, caret).includes('\n')) return false;
    if (event.key === 'ArrowDown' && event.currentTarget.value.slice(caret).includes('\n')) return false;
    if (!navigation.current) {
      if (event.key === 'ArrowDown') return false;
      const requests = agentRequestHistory(state.sessionBuffers[key] ?? state.messages);
      if (!requests.length) return false;
      navigation.current = {
        scope, requests, index: requests.length,
        draft: { text: state.composerDrafts[key] ?? '', attachments: [...state.composerAttachments[key] ?? []] },
      };
    }
    const current = navigation.current;
    current.index = Math.max(0, Math.min(current.requests.length, current.index + (event.key === 'ArrowUp' ? -1 : 1)));
    const selected = current.requests[current.index] ?? current.draft;
    const textarea = event.currentTarget;
    event.preventDefault();
    state.setComposerDraft(key, selected.text);
    state.setComposerAttachments(key, selected.attachments);
    requestAnimationFrame(() => {
      if (useChatStore.getState().currentSessionKey === key && useSessionStore.getState().sessionEpoch === session.sessionEpoch) {
        textarea.setSelectionRange(selected.text.length, selected.text.length);
      }
    });
    if (current.index === current.requests.length) navigation.current = null;
    return true;
  }, [blocked]);
  return { handleKeyDown, reset };
}
