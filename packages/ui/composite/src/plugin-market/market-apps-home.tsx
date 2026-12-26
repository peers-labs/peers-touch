/**
 * Apps home: the first-level installed-plugin launcher.
 *
 * Single-row fixed-cell tiles (logo + one-line name), app/Agent scope
 * Segmented, edge-faded horizontal scroll, hover/focus reveal uninstall and
 * long-press drag reorder. Drag mechanics are UI-transient; ordering data and
 * persistence stay with the host through `onReorder`.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Icon } from '@peers-touch/ui';
import { ModuleGantry } from '../frame/ModuleGantry';
import { resolveMarketIcon } from './market-icons';
import { LaunchName, KindScroller, MarketIconMark } from './market-parts';
import type { CompositeTranslate } from '../i18n';
import type {
  InstalledMap,
  MarketIconName,
  MarketKind,
  MarketLauncherCard,
} from './plugin-market.types';

interface AppsHomeProps {
  applets: MarketLauncherCard[];
  agents: MarketLauncherCard[];
  installed: InstalledMap;
  t: CompositeTranslate;
  icons?: Partial<Record<MarketIconName, React.ReactNode>>;
  onOpen: (id: string) => void;
  onOpenAgentHome?: () => void;
  onBrowse: () => void;
  onRequestUninstall: (id: string) => void;
  onReorder: (kind: MarketKind, activeId: string, overId: string) => void;
  /** Native Tauri chrome: mark the top bar as a deep window-drag region. */
  nativeChrome?: boolean;
}

const LONG_PRESS_MS = 420;
const MOVE_CANCEL_PX = 10;

export function AppsHome({
  applets,
  agents,
  t,
  icons,
  onOpen,
  onOpenAgentHome,
  onBrowse,
  onRequestUninstall,
  onReorder,
  nativeChrome = false,
}: AppsHomeProps) {
  const [kindTab, setKindTab] = useState<MarketKind>('applet');
  const sourceList = kindTab === 'applet' ? applets : agents;

  const trackRef = useRef<HTMLDivElement>(null);
  const pressTimer = useRef<number | null>(null);
  const pressOrigin = useRef<{ x: number; y: number } | null>(null);
  const pressId = useRef<string | null>(null);
  const dragIdRef = useRef<string | null>(null);
  const suppressClickRef = useRef(false);
  const [dragId, setDragId] = useState<string | null>(null);

  const clearPressTimer = () => {
    if (pressTimer.current !== null) {
      window.clearTimeout(pressTimer.current);
      pressTimer.current = null;
    }
  };

  const handlePointerMove = useCallback((event: PointerEvent) => {
    if (dragIdRef.current) {
      const el = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('.pm-launch-tile[data-id]');
      const overId = el?.dataset.id;
      if (overId) onReorder(kindTab, dragIdRef.current, overId);
      return;
    }
    const origin = pressOrigin.current;
    if (origin && Math.hypot(event.clientX - origin.x, event.clientY - origin.y) > MOVE_CANCEL_PX) {
      clearPressTimer();
      pressOrigin.current = null;
    }
  }, [kindTab, onReorder]);

  const handlePointerUp = useCallback(() => {
    const wasDragging = dragIdRef.current !== null;
    clearPressTimer();
    window.removeEventListener('pointermove', handlePointerMove);
    window.removeEventListener('pointerup', handlePointerUp);
    window.removeEventListener('pointercancel', handlePointerUp);
    if (wasDragging) suppressClickRef.current = true;
    dragIdRef.current = null;
    pressId.current = null;
    pressOrigin.current = null;
    setDragId(null);
  }, [handlePointerMove]);

  useEffect(() => () => {
    clearPressTimer();
    window.removeEventListener('pointermove', handlePointerMove);
    window.removeEventListener('pointerup', handlePointerUp);
    window.removeEventListener('pointercancel', handlePointerUp);
  }, [handlePointerMove, handlePointerUp]);

  const onTilePointerDown = (event: React.PointerEvent<HTMLButtonElement>, id: string) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    suppressClickRef.current = false;
    pressId.current = id;
    pressOrigin.current = { x: event.clientX, y: event.clientY };
    clearPressTimer();
    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    pressTimer.current = window.setTimeout(() => {
      dragIdRef.current = id;
      setDragId(id);
      suppressClickRef.current = true;
      try { navigator.vibrate?.(12); } catch { /* unsupported */ }
    }, LONG_PRESS_MS);
  };

  const activate = (entry: MarketLauncherCard) => {
    if (suppressClickRef.current) { suppressClickRef.current = false; return; }
    if (entry.category === 'agent') onOpenAgentHome?.();
    else onOpen(entry.id);
  };

  return (
    <div className="pm-root pm-apps-root">
      <ModuleGantry<MarketKind>
        className="pm-apps-bar"
        tabsAriaLabel={t('apps.kindAria')}
        scopeIsland
        value={kindTab}
        onChange={value => setKindTab(value)}
        dragRegion={nativeChrome ? 'deep' : undefined}
        tabs={[
          {
            value: 'applet',
            leading: <Icon iconId="blocks" size={13} />,
            label: (
              <span className="pm-kind-label">
                {t('apps.scopeApplet')}<span className="pm-kind-count">{applets.length}</span>
              </span>
            ),
          },
          {
            value: 'agent',
            leading: <Icon iconId="bot" size={13} />,
            label: (
              <span className="pm-kind-label">
                {t('apps.scopeAgent')}<span className="pm-kind-count">{agents.length}</span>
              </span>
            ),
          },
        ]}
        actions={(
          <Button
            actionId="apps.add"
            emphasis="quiet"
            density="compact"
            className="pm-apps-add"
            aria-label={t('apps.add')}
            title={t('apps.add')}
            onActivate={onBrowse}
          >
            {resolveMarketIcon('plus', icons, 17)}
          </Button>
        )}
      />

      <main className="pm-body pm-apps-body">
        {sourceList.length === 0 ? (
          kindTab === 'applet' ? (
            <div className="pm-state pm-apps-empty">
              <div className="pm-state-icon">{resolveMarketIcon('package-open', icons, 26)}</div>
              <div className="pm-state-title">{t('apps.emptyAppletTitle')}</div>
              <div className="pm-state-desc">{t('apps.emptyAppletDesc')}</div>
              <Button actionId="apps.browse-empty" emphasis="primary" leading={resolveMarketIcon('plus', icons, 15)} onActivate={onBrowse}>
                {t('apps.browseMarket')}
              </Button>
            </div>
          ) : (
            <div className="pm-state pm-apps-empty">
              <div className="pm-state-icon">{resolveMarketIcon('bot', icons, 26)}</div>
              <div className="pm-state-title">{t('apps.emptyAgentTitle')}</div>
              <div className="pm-state-desc">{t('apps.emptyAgentDesc')}</div>
              <Button actionId="apps.browse-agent-empty" emphasis="primary" leading={resolveMarketIcon('plus', icons, 15)} onActivate={onBrowse}>
                {t('apps.browseAgent')}
              </Button>
            </div>
          )
        ) : (
          <KindScroller className="pm-launch-scroll" ariaLabel={t('apps.launchScrollAria')}>
            <div className="pm-launch-track" ref={trackRef}>
              {sourceList.map((entry) => {
                const isAgent = entry.category === 'agent';
                const isDragging = dragId === entry.id;
                return (
                  <div
                    className={`pm-launch-tile${isDragging ? ' is-dragging' : ''}`}
                    key={entry.id}
                    data-id={entry.id}
                  >
                    <Button
                      actionId={`apps.${isAgent ? 'agent' : 'open'}.${entry.id}`}
                      className="pm-launch-open"
                      aria-label={isAgent ? t('apps.agentAria', { name: entry.name }) : t('apps.openAria', { name: entry.name })}
                      aria-grabbed={isDragging || undefined}
                      onPointerDown={(event) => onTilePointerDown(event, entry.id)}
                      onClick={() => activate(entry)}
                    >
                      <span className="pm-launch-mark">
                        <MarketIconMark mark={entry.mark} size={52} />
                        {entry.official && (
                          <span className="pm-launch-badge" title={t('apps.officialTitle')}>
                            {resolveMarketIcon('badge-check', icons, 13)}
                          </span>
                        )}
                      </span>
                      <LaunchName name={entry.name} />
                    </Button>
                    <Button
                      actionId={`apps.remove.${entry.id}`}
                      className="pm-launch-remove"
                      aria-label={t('apps.removeAria', { name: entry.name })}
                      onClick={(event) => { event.stopPropagation(); onRequestUninstall(entry.id); }}
                    >
                      {resolveMarketIcon('x', icons, 14)}
                    </Button>
                  </div>
                );
              })}
            </div>
          </KindScroller>
        )}
      </main>
    </div>
  );
}
