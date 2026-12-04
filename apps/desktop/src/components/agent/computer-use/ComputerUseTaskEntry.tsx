import { useEffect } from 'react';
import { listen } from '@tauri-apps/api/event';
import { useChatStore } from '../../../store/chat';
import { ComputerUseSurfaceHost } from './ComputerUseSurfaceHost';

function focusComposer() {
  requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-pt-agent-composer-input]')?.focus());
}

export function ComputerUseTaskEntry() {
  const conversationId = useChatStore(state => state.currentSessionKey);
  useEffect(() => {
    const events = listen<{ conversationId: string }>('computer-use:return', async event => {
      const original = event.payload.conversationId;
      if (original && original !== useChatStore.getState().currentSessionKey) {
        await useChatStore.getState().selectSession(original);
      }
      focusComposer();
    });
    return () => { void events.then(unlisten => unlisten()); };
  }, []);
  return <ComputerUseSurfaceHost presentation="task" conversationId={conversationId}
    onTaskReturn={focusComposer} />;
}
