import { useEffect, useRef, type ReactNode } from 'react';
import { Icon } from './icon';
import { IconButton } from './actions';
import { TextField } from './fields';
import './browser-surface.css';

export interface BrowserSurfaceTab { id: string; title: string; url: string }
export type BrowserSurfaceShortcut = 'address' | 'new-tab' | 'reopen' | 'close' | 'reload'
  | 'back' | 'forward' | 'next-tab' | 'previous-tab';
export interface BrowserSurfaceProps {
  tabs: readonly BrowserSurfaceTab[];
  activeTabId?: string;
  available: boolean;
  busy?: boolean;
  error?: string;
  canGoBack: boolean;
  canGoForward: boolean;
  addressDraft: string;
  onAddressDraftChange: (value: string) => void;
  labels: {
    address: string; blankTab: string; blankHint: string; unavailable: string;
    back: string; forward: string; reload: string; newTab: string; closeTab: string;
  };
  onNavigate: (address: string) => void;
  onBack: () => void;
  onForward: () => void;
  onReload: () => void;
  onNewTab: () => void;
  onCloseTab: (id: string) => void;
  onSelectTab: (id: string) => void;
  onReopenTab: () => void;
  /** Native page focus bypasses DOM keydown; the host forwards the same actions. */
  shortcut?: { id: number; action: BrowserSurfaceShortcut };
  viewport?: ReactNode;
}
/** Browser presentation is shared; the host supplies the real page and operations. */
export function BrowserSurface({
  tabs, activeTabId, available, busy = false, error, canGoBack, canGoForward, labels,
  addressDraft: draft, onAddressDraftChange: setDraft,
  onNavigate, onBack, onForward, onReload, onNewTab, onCloseTab, onSelectTab, onReopenTab, shortcut, viewport,
}: BrowserSurfaceProps) {
  const tab = tabs.find(item => item.id === activeTabId) ?? tabs[0];
  const address = !tab || tab.url === 'about:blank' ? '' : tab.url;
  const field = useRef<HTMLInputElement>(null);
  const selectedTab = useRef<HTMLDivElement>(null);
  const focusNewTab = useRef(false);
  const lastShortcut = useRef<number | undefined>(undefined);
  const focusAddress = () => { field.current?.focus(); field.current?.select(); };
  useEffect(() => {
    if (focusNewTab.current) { focusNewTab.current = false; focusAddress(); }
  }, [tab?.id]);
  useEffect(() => {
    selectedTab.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [tab?.id, tabs.length, available]);
  const newTab = () => { focusNewTab.current = true; onNewTab(); };
  const switchTab = (offset: number) => {
    if (tabs.length < 2) return;
    const index = tabs.findIndex(item => item.id === tab?.id);
    onSelectTab(tabs[(index + offset + tabs.length) % tabs.length].id);
  };
  useEffect(() => {
    if (!available || !shortcut || lastShortcut.current === shortcut.id) return;
    lastShortcut.current = shortcut.id;
    switch (shortcut.action) {
      case 'address': focusAddress(); break;
      case 'new-tab': focusNewTab.current = true; onNewTab(); break;
      case 'reopen': onReopenTab(); break;
      case 'close': if (tab) onCloseTab(tab.id); break;
      case 'reload': if (tab) onReload(); break;
      case 'back': if (canGoBack) onBack(); break;
      case 'forward': if (canGoForward) onForward(); break;
      case 'next-tab': switchTab(1); break;
      case 'previous-tab': switchTab(-1); break;
    }
  });
  if (!available) return <div data-pt-browser-panel className="pt-browser-surface">
    <div data-pt-browser-unavailable className="pt-browser-surface-empty">
      <Icon iconId="globe" size={24} /><span>{labels.unavailable}</span>
    </div>
  </div>;
  return <div data-pt-browser-panel data-pt-wb-browser-panel className="pt-browser-surface"
    aria-busy={busy} onKeyDownCapture={event => {
      const command = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      let action: (() => void) | undefined;
      if (command && key === 'l') action = focusAddress;
      else if (command && key === 't' && !event.shiftKey) action = newTab;
      else if (command && key === 't' && event.shiftKey) action = onReopenTab;
      else if (command && key === 'w' && tab) action = () => onCloseTab(tab.id);
      else if (command && key === 'r') action = onReload;
      else if (event.altKey && key === 'arrowleft' && canGoBack) action = onBack;
      else if (event.altKey && key === 'arrowright' && canGoForward) action = onForward;
      else if (event.ctrlKey && key === 'tab' && tabs.length > 1) action = () => switchTab(event.shiftKey ? -1 : 1);
      if (action) { event.preventDefault(); event.stopPropagation(); action(); }
    }}>
    <div className="pt-browser-surface-tabs" aria-label={labels.blankTab}>
      <div className="pt-browser-surface-tab-scroll">
        {(tabs.length ? tabs : [{ id: '', title: '', url: 'about:blank' }]).map(item =>
          <div key={item.id} className="pt-browser-surface-tab"
            ref={item.id === tab?.id ? selectedTab : undefined}
            data-pt-browser-tab={item.id || undefined} data-pt-wb-browser-tab={item.id || undefined}
            data-selected={item.id === tab?.id || !tab || undefined}>
            <button type="button" className="pt-browser-surface-tab-select"
              title={item.title || labels.blankTab} aria-current={item.id === tab?.id ? 'page' : undefined}
              onClick={() => { if (item.id) onSelectTab(item.id); }}>
              <Icon iconId="globe" size={12} /><span>{item.title || labels.blankTab}</span>
            </button>
            {item.id && <IconButton actionId={`wb.browser.tab-close.${item.id}`} iconId="close"
              label={labels.closeTab} emphasis="quiet" density="compact" iconSize={12}
              data-pt-browser-tab-close={item.id} data-pt-wb-browser-tab-close={item.id}
              onActivate={() => onCloseTab(item.id)} />}
          </div>)}
      </div>
      <IconButton actionId="wb.browser.new-tab" iconId="plus" label={labels.newTab}
        emphasis="quiet" density="compact" iconSize={14} data-pt-browser-new-tab data-pt-wb-browser-new-tab
        onActivate={newTab} />
    </div>
    <div className="pt-browser-surface-toolbar" data-pt-browser-start-form={!tab || undefined}>
      <IconButton actionId="wb.browser.back" iconId="arrow-left" label={labels.back}
        emphasis="quiet" density="compact" iconSize={15} data-pt-browser-back data-pt-wb-browser-back
        availability={canGoBack ? undefined : { kind: 'disabled', reason: labels.back }} onActivate={onBack} />
      <IconButton actionId="wb.browser.forward" iconId="arrow-right" label={labels.forward}
        emphasis="quiet" density="compact" iconSize={15} data-pt-browser-forward data-pt-wb-browser-forward
        availability={canGoForward ? undefined : { kind: 'disabled', reason: labels.forward }} onActivate={onForward} />
      <IconButton actionId="wb.browser.reload" iconId="rotate-cw" label={labels.reload}
        emphasis="quiet" density="compact" iconSize={15} data-pt-browser-reload data-pt-wb-browser-reload
        availability={tab ? undefined : { kind: 'disabled', reason: labels.reload }} onActivate={onReload} />
      <span className="pt-browser-surface-address">
        <TextField ref={field} value={draft} density="compact" type="text" inputMode="url"
          aria-label={labels.address} placeholder={labels.address} spellCheck={false} autoComplete="off"
          data-pt-browser-url data-pt-wb-browser-url data-pt-browser-start-url={!tab || undefined}
          onFocus={event => event.currentTarget.select()} onValueChange={setDraft}
          onKeyDown={event => {
            if (event.key === 'Escape') { event.preventDefault(); setDraft(address); field.current?.select(); }
          }}
          onEnter={event => { event.preventDefault(); if (draft.trim() && !busy) onNavigate(draft); }} />
      </span>
    </div>
    {error && <div role="alert" data-pt-browser-error className="pt-browser-surface-error">{error}</div>}
    <div className="pt-browser-surface-viewport" data-pt-wb-browser-viewport data-browser-url={tab?.url ?? 'about:blank'}>
      {viewport ?? <div className="pt-browser-surface-empty">{labels.blankHint}</div>}
    </div>
  </div>;
}
