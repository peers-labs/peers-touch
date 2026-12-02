import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Alert, Button, Flex, Icon, IconButton, ScrollArea, Text, TextField } from '@peers-touch/ui';
import { makeTranslate, usePrefs } from '../../../prefs';
import type { BrowserSessionState } from '../types';
import {
  addBrowserTab, closeBrowserTab, editBrowserAddress, navigateBrowser, reopenBrowserTab,
  resolveBrowserAddress, selectBrowserTab, walkBrowserHistory,
} from './browser-state';

/** Browser chrome is immediately usable; its workspace-owned tabs outlive this projection. */
export function BrowserDock({ state, onChange }: {
  state: BrowserSessionState;
  onChange: (update: (previous: BrowserSessionState) => BrowserSessionState) => void;
}) {
  const t = makeTranslate(usePrefs().locale);
  const field = useRef<HTMLInputElement>(null);
  const activeTabRow = useRef<HTMLDivElement>(null);
  const reloadTimer = useRef<number | null>(null);
  const [reloading, setReloading] = useState(false);
  const [error, setError] = useState('');
  const tab = state.tabs.find(item => item.tabId === state.activeTabId)!;
  const blank = tab.url === 'about:blank';
  const canBack = tab.historyIndex > 0;
  const canForward = tab.historyIndex < tab.history.length - 1;
  const focusAddress = () => { field.current?.focus(); field.current?.select(); };
  const newTab = () => { setError(''); onChange(addBrowserTab); focusAddress(); };
  const navigate = () => {
    const url = resolveBrowserAddress(tab.address);
    if (!url) { setError(t('agent.wb.browser.invalidAddress')); return; }
    setError('');
    onChange(previous => navigateBrowser(previous, url));
  };
  const walk = (direction: -1 | 1) => { setError(''); onChange(previous => walkBrowserHistory(previous, direction)); };
  const reload = () => {
    if (reloadTimer.current !== null) window.clearTimeout(reloadTimer.current);
    setReloading(true);
    reloadTimer.current = window.setTimeout(() => { setReloading(false); reloadTimer.current = null; }, 400);
  };
  const stopLoading = () => {
    if (reloadTimer.current !== null) window.clearTimeout(reloadTimer.current);
    reloadTimer.current = null;
    setReloading(false);
  };
  useEffect(() => () => {
    if (reloadTimer.current !== null) window.clearTimeout(reloadTimer.current);
  }, []);
  useEffect(() => {
    activeTabRow.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [state.activeTabId]);
  const keyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const command = event.ctrlKey || event.metaKey;
    const key = event.key.toLocaleLowerCase();
    let action: (() => void) | undefined;
    if (command && key === 'l') action = focusAddress;
    else if (command && key === 't') action = event.shiftKey
      ? () => { onChange(reopenBrowserTab); focusAddress(); } : newTab;
    else if (command && key === 'w') action = () => onChange(previous => closeBrowserTab(previous, previous.activeTabId));
    else if (command && key === 'r') action = reload;
    else if (event.altKey && key === 'arrowleft') action = () => walk(-1);
    else if (event.altKey && key === 'arrowright') action = () => walk(1);
    else if (event.ctrlKey && key === 'tab') action = () => {
      const index = state.tabs.findIndex(item => item.tabId === state.activeTabId);
      const next = (index + (event.shiftKey ? -1 : 1) + state.tabs.length) % state.tabs.length;
      onChange(previous => selectBrowserTab(previous, state.tabs[next].tabId));
    };
    if (action) { event.preventDefault(); event.stopPropagation(); setError(''); action(); }
  };

  return (
    <div className="pa-wb-dock pa-wb-browser" data-pt-wb-browser-panel onKeyDown={keyDown}>
      <Flex direction="row" align="center" gap={4} className="pa-wb-browser__tabs">
        <ScrollArea className="pa-wb-browser__tab-scroll">
          <Flex direction="row" align="center" gap={2} className="pa-wb-browser__tab-list"
            aria-label={t('agent.wb.browser.tabs')}>
            {state.tabs.map(item => (
              <Flex key={item.tabId} ref={item.tabId === state.activeTabId ? activeTabRow : undefined}
                direction="row" align="center" className="pa-wb-browser__tab-wrap"
                data-pt-wb-browser-tab={item.tabId} data-selected={item.tabId === state.activeTabId || undefined}>
                <Button actionId={`wb.browser.tab.${item.tabId}`} emphasis={item.tabId === state.activeTabId ? 'secondary' : 'quiet'}
                  density="compact" contentAlign="start" className="pa-wb-browser__tab"
                  aria-current={item.tabId === state.activeTabId ? 'page' : undefined}
                  title={item.title || t('agent.wb.browser.blankTab')}
                  leading={<Icon iconId="globe" size={12} />}
                  onActivate={() => { setError(''); onChange(previous => selectBrowserTab(previous, item.tabId)); }}>
                  <Text truncate className="pa-wb-browser__tab-label">{item.title || t('agent.wb.browser.blankTab')}</Text>
                </Button>
                <IconButton actionId={`wb.browser.tab-close.${item.tabId}`} iconId="close" iconSize={12}
                  label={t('agent.wb.browser.closeTab')} emphasis="quiet" density="compact"
                  data-pt-wb-browser-tab-close={item.tabId}
                  onActivate={() => { setError(''); onChange(previous => closeBrowserTab(previous, item.tabId)); }} />
              </Flex>
            ))}
          </Flex>
        </ScrollArea>
        <IconButton actionId="wb.browser.new-tab" iconId="plus" iconSize={14}
          label={t('agent.wb.browser.newTab')} emphasis="quiet" density="compact"
          data-pt-wb-browser-new-tab onActivate={newTab} />
      </Flex>

      <Flex direction="row" align="center" gap={2} className="pa-wb-browser__navbar">
        <IconButton actionId="wb.browser.back" iconId="arrow-left" iconSize={15} density="compact"
          label={t('agent.wb.browser.back')} emphasis="quiet" data-pt-wb-browser-back
          availability={canBack ? undefined : { kind: 'disabled', reason: t('agent.wb.browser.noBack') }}
          onActivate={() => walk(-1)} />
        <IconButton actionId="wb.browser.forward" iconId="arrow-right" iconSize={15} density="compact"
          label={t('agent.wb.browser.forward')} emphasis="quiet" data-pt-wb-browser-forward
          availability={canForward ? undefined : { kind: 'disabled', reason: t('agent.wb.browser.noForward') }}
          onActivate={() => walk(1)} />
        <IconButton actionId="wb.browser.reload" iconId={reloading ? 'square' : 'rotate-cw'} iconSize={15} density="compact"
          label={t(reloading ? 'agent.wb.browser.stopLoading' : 'agent.wb.browser.reload')}
          emphasis="quiet" data-pt-wb-browser-reload onActivate={reloading ? stopLoading : reload} />
        <span className="pa-wb-browser__address">
          <TextField ref={field} autoFocus={blank} density="compact" value={tab.address} type="text" inputMode="url"
            aria-label={t('agent.wb.browser.urlPlaceholder')} placeholder={t('agent.wb.browser.urlPlaceholder')}
            data-pt-wb-browser-url spellCheck={false} autoComplete="off"
            onFocus={event => event.currentTarget.select()}
            onValueChange={address => { setError(''); onChange(previous => editBrowserAddress(previous, address)); }}
            onKeyDown={event => {
              if (event.key === 'Escape') {
                event.preventDefault(); event.stopPropagation(); setError('');
                onChange(previous => editBrowserAddress(previous, blank ? '' : tab.url));
                field.current?.select();
              }
            }}
            onEnter={event => { event.preventDefault(); navigate(); }} />
        </span>
      </Flex>
      {error && <Alert tone="warning" title={error} />}
      <ScrollArea className="pa-wb-browser__viewport" data-pt-wb-browser-viewport
        data-browser-url={tab.url} data-reloading={reloading || undefined} aria-busy={reloading}>
        <Flex direction="column" align="center" justify="center" gap={8} className="pa-wb-browser__frame">
          <Text tone="muted" className="pa-wb-browser__frame-hint">
            {blank ? t('agent.wb.browser.blankHint') : t('agent.wb.browser.frameHint')}
          </Text>
        </Flex>
      </ScrollArea>
    </div>
  );
}
