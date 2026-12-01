import { draftId } from '../../conversation/composer-state';
import type { BrowserSessionState, BrowserTabState } from '../types';

const blankTab = (): BrowserTabState => ({
  tabId: `browser-tab-${draftId()}`, title: '', url: 'about:blank',
  history: ['about:blank'], historyIndex: 0, address: '',
});

export function createBrowserSession(): BrowserSessionState {
  const tab = blankTab();
  return { sessionId: `browser-${draftId()}`, tabs: [tab], activeTabId: tab.tabId, closedTabs: [] };
}

export function browserTitle(url: string): string {
  if (url === 'about:blank') return '';
  try {
    const parsed = new URL(url);
    if (parsed.hostname === 'www.google.com' && parsed.pathname === '/search') return parsed.searchParams.get('q') ?? parsed.host;
    return parsed.host;
  } catch { return url; }
}

/** Conventional omnibox: hostnames navigate; ordinary text becomes a search query. */
export function resolveBrowserAddress(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  if (value === 'about:blank') return value;
  if (/^https?:\/\//i.test(value)) {
    try { return new URL(value).href; } catch { return null; }
  }
  const local = /^(localhost|127(?:\.\d{1,3}){3}|\[::1\])(?=[:/]|$)/i.test(value);
  const hostname = /^[a-z\d](?:[a-z\d.-]*\.)[a-z\d-]+(?::\d+)?(?:[/?#]|$)/i.test(value);
  if (!local && !hostname && /^[a-z][a-z\d+.-]*:/i.test(value)) return null;
  if (!/\s/.test(value) && (local || hostname)) {
    try { return new URL(`${local ? 'http' : 'https'}://${value}`).href; } catch { return null; }
  }
  return `https://www.google.com/search?q=${encodeURIComponent(value)}`;
}

function updateActive(state: BrowserSessionState, update: (tab: BrowserTabState) => BrowserTabState): BrowserSessionState {
  return { ...state, tabs: state.tabs.map(tab => tab.tabId === state.activeTabId ? update(tab) : tab) };
}

export function editBrowserAddress(state: BrowserSessionState, address: string): BrowserSessionState {
  return updateActive(state, tab => ({ ...tab, address }));
}

export function navigateBrowser(state: BrowserSessionState, url: string): BrowserSessionState {
  return updateActive(state, tab => {
    const history = [...tab.history.slice(0, tab.historyIndex + 1), url];
    return { ...tab, url, title: browserTitle(url), address: url === 'about:blank' ? '' : url,
      history, historyIndex: history.length - 1 };
  });
}

export function walkBrowserHistory(state: BrowserSessionState, direction: -1 | 1): BrowserSessionState {
  const tab = state.tabs.find(item => item.tabId === state.activeTabId)!;
  const historyIndex = tab.historyIndex + direction;
  if (historyIndex < 0 || historyIndex >= tab.history.length) return state;
  const url = tab.history[historyIndex];
  return updateActive(state, current => ({
    ...current, historyIndex, url, title: browserTitle(url), address: url === 'about:blank' ? '' : url,
  }));
}

export function addBrowserTab(state: BrowserSessionState): BrowserSessionState {
  const tab = blankTab();
  return { ...state, tabs: [...state.tabs, tab], activeTabId: tab.tabId };
}

export function selectBrowserTab(state: BrowserSessionState, tabId: string): BrowserSessionState {
  return state.tabs.some(tab => tab.tabId === tabId) ? { ...state, activeTabId: tabId } : state;
}

export function closeBrowserTab(state: BrowserSessionState, tabId: string): BrowserSessionState {
  const index = state.tabs.findIndex(tab => tab.tabId === tabId);
  if (index < 0) return state;
  const closedTabs = [...state.closedTabs, state.tabs[index]].slice(-20);
  const tabs = state.tabs.filter(tab => tab.tabId !== tabId);
  if (!tabs.length) return { ...createBrowserSession(), sessionId: state.sessionId, closedTabs };
  const activeTabId = state.activeTabId === tabId ? tabs[Math.min(index, tabs.length - 1)].tabId : state.activeTabId;
  return { ...state, tabs, activeTabId, closedTabs };
}

export function reopenBrowserTab(state: BrowserSessionState): BrowserSessionState {
  const tab = state.closedTabs.at(-1);
  if (!tab) return state;
  return { ...state, tabs: [...state.tabs, tab], activeTabId: tab.tabId, closedTabs: state.closedTabs.slice(0, -1) };
}
