import { describe, expect, it } from 'vitest';
import {
  addBrowserTab, closeBrowserTab, createBrowserSession, editBrowserAddress, navigateBrowser,
  reopenBrowserTab, resolveBrowserAddress, selectBrowserTab, walkBrowserHistory,
} from './browser-state';

describe('browser workspace navigation', () => {
  it('opens directly into one usable empty tab', () => {
    const state = createBrowserSession();
    expect(state.tabs).toHaveLength(1);
    expect(state.tabs[0]).toMatchObject({ url: 'about:blank', address: '', historyIndex: 0 });
    expect(state.activeTabId).toBe(state.tabs[0].tabId);
  });

  it('resolves hostnames, host ports, local URLs and search without executing unsupported schemes', () => {
    expect(resolveBrowserAddress('example.com')).toBe('https://example.com/');
    expect(resolveBrowserAddress('example.com:8080/path')).toBe('https://example.com:8080/path');
    expect(resolveBrowserAddress('localhost:3000')).toBe('http://localhost:3000/');
    expect(resolveBrowserAddress('Peers 使用指南')).toBe('https://www.google.com/search?q=Peers%20%E4%BD%BF%E7%94%A8%E6%8C%87%E5%8D%97');
    expect(resolveBrowserAddress('javascript:alert(1)')).toBeNull();
    expect(resolveBrowserAddress('https://')).toBeNull();
  });

  it('keeps empty and unfinished address drafts isolated across tab switches', () => {
    let state = navigateBrowser(createBrowserSession(), 'https://example.com/');
    const first = state.activeTabId;
    state = editBrowserAddress(state, '');
    state = addBrowserTab(state);
    state = editBrowserAddress(state, 'unfinished search');
    const second = state.activeTabId;
    expect(selectBrowserTab(state, first).tabs[0].address).toBe('');
    expect(state.tabs.find(tab => tab.tabId === second)!.address).toBe('unfinished search');
    expect(state.tabs[0].url).toBe('https://example.com/');
  });

  it('restores matching address/title from history and truncates forward history after new navigation', () => {
    let state = navigateBrowser(createBrowserSession(), 'https://first.example/');
    state = navigateBrowser(state, 'https://second.example/');
    state = walkBrowserHistory(state, -1);
    expect(state.tabs[0]).toMatchObject({ url: 'https://first.example/', address: 'https://first.example/', title: 'first.example' });
    state = navigateBrowser(state, 'https://third.example/');
    expect(state.tabs[0].history).toEqual(['about:blank', 'https://first.example/', 'https://third.example/']);
    expect(walkBrowserHistory(state, 1)).toBe(state);
  });

  it('closes to the nearest surviving tab and reopens closed history and address draft', () => {
    let state = addBrowserTab(addBrowserTab(createBrowserSession()));
    const [first, middle, last] = state.tabs;
    state = selectBrowserTab(state, middle.tabId);
    state = navigateBrowser(state, 'https://middle.example/');
    state = editBrowserAddress(state, 'middle draft');
    state = closeBrowserTab(state, middle.tabId);
    expect(state.activeTabId).toBe(last.tabId);
    expect(state.tabs.map(tab => tab.tabId)).toEqual([first.tabId, last.tabId]);
    state = reopenBrowserTab(state);
    expect(state.activeTabId).toBe(middle.tabId);
    expect(state.tabs.at(-1)).toMatchObject({ url: 'https://middle.example/', address: 'middle draft' });
  });

  it('closing the last tab retains browser chrome with a new blank tab', () => {
    const state = createBrowserSession();
    const next = closeBrowserTab(state, state.activeTabId);
    expect(next.sessionId).toBe(state.sessionId);
    expect(next.tabs).toHaveLength(1);
    expect(next.tabs[0].url).toBe('about:blank');
    expect(next.activeTabId).not.toBe(state.activeTabId);
  });
});
