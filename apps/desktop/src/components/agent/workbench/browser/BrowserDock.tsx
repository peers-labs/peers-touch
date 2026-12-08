import { useEffect, useState } from 'react';
import { BrowserSurface, resolveBrowserAddress } from '@peers-touch/ui';
import { useTranslation } from 'react-i18next';
import { useChatStore } from '../../../../store/chat';
import { resolveBrowserDeviceId, useBrowserSessionsStore } from '../../../../store/browserSessions';
import { useWorkbenchTabsStore } from '../../../../store/workbenchTabs';
import { BrowserViewport } from './BrowserViewport';
import { EmbeddedSpikeSlot } from './EmbeddedSpikeSlot';

// Slice-0 D11 spike: host a real native WKWebView in the viewport instead of
// the CDP screencast <img>. It is a hardcoded baidu proof-of-gate, not a
// usable browser, so it is opt-in only (`localStorage.peers.embeddedBrowserSpike
// = '1'`). The product panel keeps the CDP BrowserViewport plus the PR #6 real
// local Chrome window until Slice 1/2 replaces the projection path.
const EMBEDDED_SPIKE_ENABLED = typeof window !== 'undefined'
  && window.localStorage?.getItem('peers.embeddedBrowserSpike') === '1';

export function BrowserDock() {
  const conversationId = useChatStore(state => state.currentSessionKey);
  const active = useWorkbenchTabsStore(state => state.active);
  const initConversation = useBrowserSessionsStore(state => state.initConversation);
  const probeHost = useBrowserSessionsStore(state => state.probeHost);
  const hostChecked = useBrowserSessionsStore(state => state.hostChecked);
  const hostAvailable = useBrowserSessionsStore(state => state.host?.available === true);
  const [deviceId, setDeviceId] = useState('');
  useEffect(() => { void probeHost(); }, [probeHost]);
  useEffect(() => {
    if (!hostChecked || !hostAvailable) return;
    void resolveBrowserDeviceId().then(setDeviceId).catch(() => setDeviceId(''));
  }, [hostChecked, hostAvailable]);
  useEffect(() => {
    if (active !== 'browser' || !conversationId || !deviceId) return;
    void initConversation(conversationId, deviceId).catch(() => undefined);
  }, [active, conversationId, deviceId, initConversation]);
  if (!hostChecked || active !== 'browser') return null;
  return <BrowserPanel conversationId={conversationId ?? ''} deviceId={deviceId} />;
}

export function BrowserPanel({ conversationId, deviceId }: { conversationId: string; deviceId: string }) {
  const { t } = useTranslation('chat');
  const host = useBrowserSessionsStore(state => state.host);
  const sessions = useBrowserSessionsStore(state => state.sessionsByConversation[conversationId] ?? EMPTY_SESSIONS);
  const activeSessionId = useBrowserSessionsStore(state => state.activeSessionByConversation[conversationId] ?? null);
  const activeTabId = useBrowserSessionsStore(state => state.activeTabByConversation[conversationId] ?? null);
  const createSession = useBrowserSessionsStore(state => state.createSession);
  const openTab = useBrowserSessionsStore(state => state.openTab);
  const closeTab = useBrowserSessionsStore(state => state.closeTab);
  const reopenTab = useBrowserSessionsStore(state => state.reopenTab);
  const removeSession = useBrowserSessionsStore(state => state.removeSession);
  const setAddressDraft = useBrowserSessionsStore(state => state.setAddressDraft);
  const addressDrafts = useBrowserSessionsStore(state => state.addressDraftByTab);
  const selectTab = useBrowserSessionsStore(state => state.selectTab);
  const navigate = useBrowserSessionsStore(state => state.navigate);
  const history = useBrowserSessionsStore(state => state.history);
  const frameByTab = useBrowserSessionsStore(state => state.frameByTab);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const session = sessions.find(candidate => candidate.sessionId === activeSessionId
    && candidate.live && candidate.status === 'active') ?? null;
  const tab = session?.tabs.find(candidate => candidate.tabId === activeTabId) ?? session?.tabs[0] ?? null;
  const savedAddress = addressDrafts[tab?.tabId ?? conversationId];
  const address = !tab || tab.url === 'about:blank' ? '' : tab.url;
  const run = async (action: () => Promise<unknown>) => {
    if (busy) return;
    setError(''); setBusy(true);
    try { await action(); }
    catch (error) { setError(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  };
  return <BrowserSurface available={host?.available === true} busy={busy} error={error}
    tabs={(session?.tabs ?? []).map(item => ({ id: item.tabId, title: item.title, url: item.url }))}
    activeTabId={tab?.tabId} canGoBack={tab?.canGoBack === true} canGoForward={tab?.canGoForward === true}
    addressDraft={savedAddress?.url === (tab?.url ?? '') ? savedAddress.value : address}
    onAddressDraftChange={value => setAddressDraft(tab?.tabId ?? conversationId, tab?.url ?? '', value)}
    labels={{
      address: t('chat.browser.urlPlaceholder'), blankTab: t('chat.browser.newTab'),
      blankHint: t('chat.browser.start.hint'), unavailable: t('chat.browser.unavailable'),
      back: t('chat.browser.back'), forward: t('chat.browser.forward'), reload: t('chat.browser.reload'),
      newTab: t('chat.browser.newTab'), closeTab: t('chat.browser.closeTab'),
    }}
    onNavigate={address => {
      const url = resolveBrowserAddress(address);
      if (!url) return;
      void run(() => tab ? navigate(conversationId, tab.tabId, url)
        : createSession({ conversationId, deviceId, initialUrl: url }));
    }}
    onNewTab={() => void run(() => session ? openTab(conversationId) : createSession({ conversationId, deviceId }))}
    onReopenTab={() => void run(() => reopenTab(conversationId))}
    onBack={() => { if (tab) void run(() => history(conversationId, tab.tabId, 'back')); }}
    onForward={() => { if (tab) void run(() => history(conversationId, tab.tabId, 'forward')); }}
    onReload={() => { if (tab) void run(() => history(conversationId, tab.tabId, 'reload')); }}
    onSelectTab={id => selectTab(conversationId, id)}
    onCloseTab={id => void run(async () => {
      await closeTab(conversationId, id);
      if (session?.tabs.length === 1) await removeSession(conversationId);
    })}
    viewport={EMBEDDED_SPIKE_ENABLED
      ? <EmbeddedSpikeSlot />
      : session && tab ? <BrowserViewport key={tab.tabId} sessionId={session.sessionId}
        tabId={tab.tabId} frame={frameByTab[tab.tabId] ?? null} /> : undefined} />;
}
const EMPTY_SESSIONS: never[] = [];
