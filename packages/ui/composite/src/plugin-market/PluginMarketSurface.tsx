/**
 * PluginMarketSurface — the single shared implementation of the plugin market
 * composite (apps launcher + catalog store + app runtime placeholder).
 *
 * Promotion contract:
 *  - pure presentation + UI-transient state only (view, query, kind, menus,
 *    dialogs, drag/press, inner fullscreen, install animation);
 *  - all business data arrives via `model`; all side effects leave via
 *    `intents`;
 *  - no seed/catalog/storage/store/runtime/icon-library imports.
 *
 * The prototype adapter (MarketPane) and future Desktop host assemble the
 * model/intents and inject translated copy.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Button, Menu, Popover, SubBar, Tooltip } from '@peers-touch/ui';
import './plugin-market.css';
import { MarketBrandMark, MarketKindTabs, KindScroller, ResponsiveSearch } from './market-parts';
import { MarketStore } from './market-store';
import { AppsHome } from './market-apps-home';
import { AppRunView, resolveAppMeta } from './market-app-run';
import { AddSourceDialog, UninstallDialog, type UninstallTarget } from './market-dialogs';
import { resolveMarketIcon } from './market-icons';
import type { CompositeTranslate } from '../i18n';
import type {
  MarketIconName,
  MarketPluginRow,
  MarketSourceOption,
  PluginMarketModel,
  PluginMarketSurfaceProps,
  PluginMarketView,
} from './plugin-market.types';

const SOURCE_MENU_WIDTH = 232;

/** About quick card opened to the LEFT of the logo; head top-aligns. */
function AboutCard({ source, model, t, icons }: {
  source: MarketSourceOption;
  model: PluginMarketModel;
  t: CompositeTranslate;
  icons?: Partial<Record<MarketIconName, React.ReactNode>>;
}) {
  return (
    <div className="pm-about-card">
      <div className="pm-about-card-head">
        <MarketBrandMark mark={source.logo} size={38} />
        <div style={{ minWidth: 0 }}>
          <div className="pm-about-card-name">{model.spec.name}</div>
          <div className="pm-about-card-ver">
            v{model.spec.version} · {model.spec.author}
          </div>
        </div>
      </div>
      <p className="pm-about-card-tag">{model.spec.tagline}</p>
      <div className="pm-about-card-source">
        <span className="pm-about-card-srcname">{source.name}</span>
      </div>
      <div className="pm-about-card-url">{source.url}</div>
      <div className="pm-about-card-proxy">
        {resolveMarketIcon('shield', icons, 14)}
        {t('market.about.proxy')}
      </div>
    </div>
  );
}

/** Hover detail card for a name-only source menu row. */
function SourceHoverCard({ source, t, icons }: {
  source: MarketSourceOption;
  t: CompositeTranslate;
  icons?: Partial<Record<MarketIconName, React.ReactNode>>;
}) {
  return (
    <div className="pm-source-tip-card">
      <div className="pm-source-tip-head">
        <MarketBrandMark mark={source.logo} size={28} />
        <span className="pm-source-tip-name">{source.name}</span>
      </div>
      <div className="pm-source-tip-url">{source.url}</div>
      <div className="pm-source-tip-proxy">
        {resolveMarketIcon('shield', icons, 12)}
        {t('market.about.proxy')}
      </div>
    </div>
  );
}

/** Name-only menu row with a hover detail card anchored to the menu rect. */
function SourceMenuLabel({ source, active, t, icons }: {
  source: MarketSourceOption;
  active: boolean;
  t: CompositeTranslate;
  icons?: Partial<Record<MarketIconName, React.ReactNode>>;
}) {
  const [point, setPoint] = useState<{ x: number; y: number } | undefined>(undefined);
  const [arrowOffset, setArrowOffset] = useState(30);
  return (
    <span className="pm-source-menu-label">
      <Tooltip
        placement="left"
        gap={8}
        anchorPoint={point}
        contentClassName="pm-source-tip"
        arrow
        arrowOffset={arrowOffset}
        label={<SourceHoverCard source={source} t={t} icons={icons} />}
        onPointerEnter={(event) => {
          const trigger = event.currentTarget as HTMLElement;
          const menu = trigger.closest('.pm-source-menu') as HTMLElement | null;
          const row = trigger.closest('.pt-menu-item') as HTMLElement | null;
          const rect = menu?.getBoundingClientRect();
          const rowRect = row?.getBoundingClientRect();
          if (rect) {
            setPoint({ x: rect.left, y: rect.top });
            if (rowRect) {
              setArrowOffset(rowRect.top + rowRect.height / 2 - rect.top);
            }
          }
        }}
      >
        <span className="pm-source-menu-name">{source.name}</span>
      </Tooltip>
      {active && <span className="pm-source-menu-check">{resolveMarketIcon('check', icons, 16)}</span>}
    </span>
  );
}

/** Source switch menu with name-only rows + hover detail card. */
function SourceSwitchMenu({
  sources,
  activeId,
  onSelect,
  onAddSource,
  t,
  icons,
}: {
  sources: MarketSourceOption[];
  activeId: string;
  onSelect: (id: string) => void;
  onAddSource?: () => void;
  t: CompositeTranslate;
  icons?: Partial<Record<MarketIconName, React.ReactNode>>;
}) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [anchorPoint, setAnchorPoint] = useState<{ x: number; y: number } | undefined>(undefined);

  const pinAnchor = () => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) setAnchorPoint({ x: rect.right - SOURCE_MENU_WIDTH, y: rect.bottom });
  };

  return (
    <Menu
      label={t('market.source.switch')}
      placement="bottom"
      className="pm-source-menu"
      anchorPoint={anchorPoint}
      actions={[
        ...sources.map((s) => ({
          id: s.id,
          leading: <MarketBrandMark mark={s.logo} size={28} />,
          label: <SourceMenuLabel source={s} active={s.id === activeId} t={t} icons={icons} />,
          onActivate: () => onSelect(s.id),
        })),
        ...(onAddSource ? [{
          id: '__add_plugin_source__',
          leading: resolveMarketIcon('plus', icons, 17),
          label: <span className="pm-source-add-label" data-market-add-source-menu="true">{t('market.source.addMenu')}</span>,
          onActivate: onAddSource,
        }] : []),
      ]}
    >
      <Button
        ref={triggerRef}
        actionId="market.source.switch"
        emphasis="secondary"
        className="pt-icon-button pm-tile-icon"
        aria-label={t('market.source.switch')}
        title={t('market.source.switch')}
        onPointerDown={pinAnchor}
      >
        {resolveMarketIcon('arrow-left-right', icons, 18)}
      </Button>
    </Menu>
  );
}

export function PluginMarketSurface({ model, intents, t, initialView = 'apps', icons, nativeChrome = false, renderAppRuntime }: PluginMarketSurfaceProps) {
  const [view, setView] = useState<PluginMarketView>(initialView);
  const [activeAppId, setActiveAppId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<'applet' | 'agent'>('applet');
  const [activeSourceId, setActiveSourceId] = useState<string>(model.defaultSourceId);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [sourceDialogOpen, setSourceDialogOpen] = useState(false);
  const [uninstallTarget, setUninstallTarget] = useState<UninstallTarget | null>(null);
  const [deleteData, setDeleteData] = useState(false);

  // Adaptive header: collapse search to an icon when the bar cannot keep the
  // kind strip usable. Measured from the real bar width.
  const barRef = useRef<HTMLDivElement>(null);
  const [compactSearch, setCompactSearch] = useState(false);
  useLayoutEffect(() => {
    // The measured bar only exists in the market view; re-run whenever the
    // visible branch changes so the ref is attached before measuring.
    if (view !== 'market' || activeAppId) return;
    const el = barRef.current;
    if (!el) return;
    const compute = () => setCompactSearch(el.clientWidth < 740);
    compute();
    const ro = new ResizeObserver(compute);
    ro.observe(el);
    return () => ro.disconnect();
  }, [view, activeAppId]);

  // External open requests (primary-rail pin click) drive the app view.
  const openNonce = model.openRequest?.nonce;
  useEffect(() => {
    if (model.openRequest?.id) setActiveAppId(model.openRequest.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openNonce]);

  const sources = model.sources;
  const activeSource = sources.find((s) => s.id === activeSourceId) ?? sources[0];

  // Host-authoritative selection echo (newly added source, Settings change).
  useEffect(() => {
    if (model.activeSourceId && model.activeSourceId !== activeSourceId) {
      setActiveSourceId(model.activeSourceId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model.activeSourceId]);

  const launcherCards = useMemo(
    () => [...model.launcher.applets, ...model.launcher.agents],
    [model.launcher.applets, model.launcher.agents],
  );

  const requestUninstall = useCallback((id: string) => {
    const plugin: MarketPluginRow | undefined = model.catalog.plugins.find((p) => p.id === id);
    const card = launcherCards.find((c) => c.id === id);
    const name = plugin?.name ?? card?.name ?? id;
    const isAgent = (plugin?.category ?? card?.category) === 'agent';
    setDeleteData(false);
    setUninstallTarget({ id, name, isAgent });
  }, [model.catalog.plugins, launcherCards]);

  const confirmUninstall = useCallback(() => {
    if (!uninstallTarget) return;
    intents.onUninstall?.(uninstallTarget.id, { deleteData });
    setUninstallTarget(null);
  }, [uninstallTarget, deleteData, intents]);

  const openApp = useCallback((id: string) => {
    setActiveAppId(id);
    intents.onOpenApp?.(id);
  }, [intents]);

  const closeApp = useCallback(() => {
    setActiveAppId(null);
    intents.onCloseApp?.();
  }, [intents]);

  const selectSource = useCallback((id: string) => {
    setActiveSourceId(id);
    intents.onSourceChange?.(id);
  }, [intents]);

  const handleAddSourceMenu = useCallback(() => {
    if (intents.onAddSourceInSettings) intents.onAddSourceInSettings();
    else setSourceDialogOpen(true);
  }, [intents]);

  const submitAddSource = useCallback((name: string, url: string) => {
    if (!intents.onAddSource) return { ok: false as const };
    return intents.onAddSource(name, url);
  }, [intents]);

  // ── App runtime view ────────────────────────────────────────────────────
  if (activeAppId) {
    const meta = resolveAppMeta(
      activeAppId,
      model.installed[activeAppId]?.version,
      model.catalog.plugins,
      launcherCards,
    );
    return (
      <>
        <AppRunView
          meta={meta}
          runtime={model.appRuntime?.[activeAppId]}
          t={t}
          icons={icons}
          onBack={closeApp}
          onIncrementCount={(id) => intents.onIncrementAppCount?.(id)}
          onTogglePin={(pin) => intents.onTogglePin?.(pin)}
          onSystemFullscreenChange={(active) => intents.onSystemFullscreenChange?.(active)}
          runtimeContent={renderAppRuntime?.(meta)}
        />
        <UninstallDialog
          target={uninstallTarget}
          deleteData={deleteData}
          onDeleteDataChange={setDeleteData}
          t={t}
          onCancel={() => setUninstallTarget(null)}
          onConfirm={confirmUninstall}
        />
      </>
    );
  }

  // ── Apps home ───────────────────────────────────────────────────────────
  if (view === 'apps') {
    return (
      <>
        <AppsHome
          applets={model.launcher.applets}
          agents={model.launcher.agents}
          installed={model.installed}
          t={t}
          icons={icons}
          onOpen={openApp}
          onOpenAgentHome={intents.onOpenAgentHome}
          onBrowse={() => { setView('market'); intents.onBrowseMarket?.(); }}
          onRequestUninstall={requestUninstall}
          onReorder={(kind, activeId, overId) => intents.onReorderLauncher?.(kind, activeId, overId)}
          nativeChrome={nativeChrome}
        />
        <UninstallDialog
          target={uninstallTarget}
          deleteData={deleteData}
          onDeleteDataChange={setDeleteData}
          t={t}
          onCancel={() => setUninstallTarget(null)}
          onConfirm={confirmUninstall}
        />
      </>
    );
  }

  // ── Market store view ───────────────────────────────────────────────────
  return (
    <div className="pm-host-shell">
      <SubBar ref={barRef} className="pm-subbar" containerName="pm-subbar"
        data-tauri-drag-region={nativeChrome ? 'deep' : undefined}
        leading={
          <>
            <Button actionId="market.back-apps" emphasis="secondary"
              className="pt-icon-button pm-tile-icon pm-back-tile"
              aria-label={t('market.backApps')} title={t('market.backApps')}
              onActivate={() => { setView('apps'); intents.onBackToApps?.(); }}>
              {resolveMarketIcon('arrow-left', icons, 18)}
            </Button>

            <Popover
              open={aboutOpen}
              onOpenChange={setAboutOpen}
              placement="bottom"
              gap={8}
              className="pm-about-pop"
              label={t('market.about.label')}
              content={<AboutCard source={activeSource} model={model} t={t} icons={icons} />}
            >
              <Button actionId="market.about" emphasis="quiet" className="pm-logo-btn pm-subbar-brand"
                aria-label={t('market.about.label')} title={t('market.about.title', { name: model.spec.name })}>
                <MarketBrandMark mark={activeSource.logo} size={32} />
              </Button>
            </Popover>

            <KindScroller ariaLabel={t('market.kind.aria')}>
              <MarketKindTabs value={kind} onChange={setKind} className="pm-kind-track" t={t} />
            </KindScroller>
          </>
        }
        trailing={
          <>
            <ResponsiveSearch
              compact={compactSearch}
              query={query}
              onQueryChange={setQuery}
              placeholder={model.spec.searchPlaceholder}
              t={t}
              icons={icons}
            />
            <SourceSwitchMenu
              sources={sources}
              activeId={activeSource.id}
              onSelect={selectSource}
              onAddSource={handleAddSourceMenu}
              t={t}
              icons={icons}
            />
          </>
        }
      />

      <div className="pm-host-content">
        <MarketStore
          status={model.catalog.status}
          plugins={model.catalog.plugins}
          query={query}
          kind={kind}
          onKindChange={setKind}
          onQueryChange={setQuery}
          showCatalogBar={model.showCatalogBar}
          installed={model.installed}
          t={t}
          icons={icons}
          onRetry={() => intents.onRetryCatalog?.()}
          onInstall={(plugin) => intents.onInstall?.(plugin)}
          onRequestUninstall={requestUninstall}
          onOpen={openApp}
        />
      </div>

      {sourceDialogOpen && (
        <AddSourceDialog
          t={t}
          icons={icons}
          onDismiss={() => setSourceDialogOpen(false)}
          onSubmit={submitAddSource}
        />
      )}

      <UninstallDialog
        target={uninstallTarget}
        deleteData={deleteData}
        onDeleteDataChange={setDeleteData}
        t={t}
        onCancel={() => setUninstallTarget(null)}
        onConfirm={confirmUninstall}
      />
    </div>
  );
}

export type { PluginMarketSurfaceProps };
