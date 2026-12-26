import { useState } from 'react';
import { resolveBrowserAddress } from '@peers-touch/ui';
import { BrowserSurface } from '@peers-touch/ui-composite';
import { makeTranslate, usePrefs } from '../../../prefs';
import type { BrowserSessionState } from '../types';
import {
  addBrowserTab, closeBrowserTab, editBrowserAddress, navigateBrowser, reopenBrowserTab, selectBrowserTab, walkBrowserHistory,
} from './browser-state';
import { BrowserPreview } from './BrowserPreview';

export function BrowserDock({ state, onChange }: {
  state: BrowserSessionState;
  onChange: (update: (previous: BrowserSessionState) => BrowserSessionState) => void;
}) {
  const t = makeTranslate(usePrefs().locale);
  const [error, setError] = useState('');
  const tab = state.tabs.find(item => item.tabId === state.activeTabId)!;
  return <BrowserSurface tabs={state.tabs.map(item => ({ id: item.tabId, title: item.title, url: item.url }))}
    activeTabId={state.activeTabId} available error={error}
    addressDraft={tab.address}
    onAddressDraftChange={value => onChange(previous => editBrowserAddress(previous, value))}
    canGoBack={tab.historyIndex > 0} canGoForward={tab.historyIndex < tab.history.length - 1}
    labels={{
      address: t('agent.wb.browser.urlPlaceholder'), blankTab: t('agent.wb.browser.blankTab'),
      blankHint: t('agent.wb.browser.blankHint'), unavailable: t('agent.wb.browser.invalidAddress'),
      back: t('agent.wb.browser.back'), forward: t('agent.wb.browser.forward'), reload: t('agent.wb.browser.reload'),
      newTab: t('agent.wb.browser.newTab'), closeTab: t('agent.wb.browser.closeTab'),
    }}
    onNavigate={address => {
      const url = resolveBrowserAddress(address);
      if (!url) { setError(t('agent.wb.browser.invalidAddress')); return; }
      setError(''); onChange(previous => navigateBrowser(previous, url));
    }}
    onBack={() => onChange(previous => walkBrowserHistory(previous, -1))}
    onForward={() => onChange(previous => walkBrowserHistory(previous, 1))}
    onReload={() => setError('')}
    onNewTab={() => onChange(addBrowserTab)}
    onReopenTab={() => onChange(reopenBrowserTab)}
    onCloseTab={id => onChange(previous => closeBrowserTab(previous, id))}
    onSelectTab={id => onChange(previous => selectBrowserTab(previous, id))}
    viewport={tab.url === 'about:blank' ? undefined : <BrowserPreview url={tab.url} />} />;
}
