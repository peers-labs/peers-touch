import i18n from '../i18n';
import { resolveBrowserAddress } from '@peers-touch/ui';
import { useChatStore } from '../store/chat';
import { useSessionStore } from '../store/session';
import { useWorkspaceFsStore } from '../store/workspaceFs';
import { useWorkbenchTabsStore } from '../store/workbenchTabs';
import { resolveBrowserDeviceId, useBrowserSessionsStore } from '../store/browserSessions';
import { errorMessage, presentError } from './errorPresenter';

function showLocationError(cause: unknown) {
  presentError(new Error(i18n.t(errorMessage(cause), { ns: 'chat' })));
}

export async function openToolFileLocation(toolCallId: string, path: string): Promise<void> {
  const key = useChatStore.getState().currentSessionKey;
  if (!key) return;
  const epoch = useSessionStore.getState().sessionEpoch;
  const current = () => useSessionStore.getState().sessionEpoch === epoch
    && useChatStore.getState().currentSessionKey === key;
  try {
    await useWorkspaceFsStore.getState().openToolLocation(toolCallId, path, 'file');
    if (current()) useWorkbenchTabsStore.getState().openTool('file');
  } catch (cause) { if (current()) showLocationError(cause); }

}

/** URL navigation uses the existing real browser inventory and worker. */
export async function openAgentBrowserLocation(address: string): Promise<void> {
  const url = resolveBrowserAddress(address);
  if (!url || !/^https?:\/\//i.test(url)) return;
  const key = useChatStore.getState().currentSessionKey;
  if (!key) return;
  const epoch = useSessionStore.getState().sessionEpoch;
  const current = () => useSessionStore.getState().sessionEpoch === epoch
    && useChatStore.getState().currentSessionKey === key;
  try {
    const browser = useBrowserSessionsStore.getState();
    const deviceId = await resolveBrowserDeviceId();
    if (!current()) return;
    await browser.initConversation(key, deviceId);
    if (!current()) return;
    const state = useBrowserSessionsStore.getState();
    const active = state.sessionsByConversation[key]?.find(session =>
      session.sessionId === state.activeSessionByConversation[key] && session.live && session.status === 'active');
    if (active) await state.openTab(key, url);
    else await state.createSession({ conversationId: key, deviceId, initialUrl: url });
    if (current()) useWorkbenchTabsStore.getState().openTool('browser');
  } catch (cause) {
    if (current()) { useWorkbenchTabsStore.getState().openTool('browser'); showLocationError(cause); }
  }
}
