import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import {
  ArrowLeft,
  ArrowLeftRight,
  BadgeCheck,
  Bot,
  Check,
  Link2,
  Maximize2,
  Minimize2,
  PackageOpen,
  Pin,
  PinOff,
  Plus,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  Button,
  Dialog,
  Menu,
  Popover,
  Radio,
  Segmented,
  SubBar,
  TextField,
  Tooltip,
  UIProvider,
} from '@peers-touch/ui';
import '@peers-touch/ui/styles.css';
import { PluginMarket, KindTabs, IconMark } from './Market';
import {
  DEFAULT_SOURCES,
  catalogForSource,
  customSourceLogo,
  findPluginById,
  type KindTabId,
  type MarketSource,
} from './catalog';
import { MARKET_SPEC } from './spec';
import type { InstalledMap, MarketBridge, MarketPlugin } from './bridge';
import { subscribeOpenRailPin, toggleRailPin, useIsRailPinned } from './railPins';

// Desktop Shell host for the plugin market.
//
// Peers owns the FIXED interface chrome and renders it with @peers-touch/ui
// native primitives: icon-only back, brand logo (click -> left About card),
// search slot, source switch icon (click -> animated option popover) and the
// add-source Dialog. The market implementer supplies MARKET_SPEC copy/element
// specs and the catalogue surface; the chrome is read after install.

const HOST_STORAGE_KEY = 'pt.prototype.shell.market-installed';
const SOURCES_STORAGE_KEY = 'pt.prototype.shell.market-sources';
const ACTIVE_SOURCE_KEY = 'pt.prototype.shell.market-active-source';

function loadInstalled(): InstalledMap {
  try {
    return JSON.parse(localStorage.getItem(HOST_STORAGE_KEY) ?? '{}') as InstalledMap;
  } catch {
    return {};
  }
}

function loadCustomSources(): MarketSource[] {
  try {
    const raw = JSON.parse(localStorage.getItem(SOURCES_STORAGE_KEY) ?? '[]') as MarketSource[];
    return Array.isArray(raw) ? raw.filter((s) => s && s.id && s.url && s.logo) : [];
  } catch {
    return [];
  }
}

const APP_META: Record<string, { name: string; version: string }> = {
  'peers.hello': { name: 'Hello', version: '0.1.0' },
  'peers.note': { name: 'Note 笔记', version: '0.1.0' },
  'peers.atelier': { name: 'Atelier 工作台', version: '0.4.0' },
  'peers.web-search': { name: '网页搜索', version: '0.2.1' },
  'peers.files': { name: '文件柜', version: '0.3.2' },
  'peers.calendar': { name: '日程', version: '0.2.0' },
  'peers.translate': { name: '翻译', version: '0.1.7' },
  'community.pomodoro': { name: '番茄钟', version: '1.3.0' },
  'community.remote-cli': { name: 'Remote CLI', version: '0.1.3' },
};

function BrandMark({ source, size = 38 }: { source: MarketSource; size?: number }) {
  const { label, hue } = source.logo;
  return (
    <span
      aria-hidden
      className="pm-brand-mark"
      style={{
        width: size,
        height: size,
        borderRadius: size / 3.4,
        fontSize: size * 0.42,
        fontWeight: 700,
        color: '#fff',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: `linear-gradient(135deg, hsl(${hue} 38% 44%), hsl(${hue} 32% 31%))`,
        flex: '0 0 auto',
      }}
    >
      {label}
    </span>
  );
}

/** About quick card, opened to the LEFT of the logo; head top-aligns with logo. */
function AboutCard({ source }: { source: MarketSource }) {
  return (
    <div className="pm-about-card">
      <div className="pm-about-card-head">
        <BrandMark source={source} size={38} />
        <div style={{ minWidth: 0 }}>
          <div className="pm-about-card-name">{MARKET_SPEC.name}</div>
          <div className="pm-about-card-ver">
            v{MARKET_SPEC.version} · {MARKET_SPEC.author}
          </div>
        </div>
      </div>
      <p className="pm-about-card-tag">{MARKET_SPEC.tagline}</p>
      <div className="pm-about-card-source">
        <span className="pm-about-card-srcname">{source.name}</span>
      </div>
      <div className="pm-about-card-url">{source.url}</div>
      <div className="pm-about-card-proxy">
        <ShieldCheck size={14} />
        网络经 Host Proxy · 安装由 Host 执行
      </div>
    </div>
  );
}

/** Hover detail card for a name-only source menu row. */
function SourceHoverCard({ source }: { source: MarketSource }) {
  return (
    <div className="pm-source-tip-card">
      <div className="pm-source-tip-head">
        <BrandMark source={source} size={28} />
        <span className="pm-source-tip-name">{source.name}</span>
      </div>
      <div className="pm-source-tip-url">{source.url}</div>
      <div className="pm-source-tip-proxy">
        <ShieldCheck size={12} />
        网络经 Host Proxy · 安装由 Host 执行
      </div>
    </div>
  );
}

const SOURCE_MENU_WIDTH = 232;

/**
 * Name-only menu row with a hover detail card. The card is a symmetric
 * master–detail companion to the whole menu panel: it shares the menu's TOP
 * edge and sits exactly 8px to its left (anchored to the menu rectangle, not
 * the inner name span), so the derivative never hangs below or drifts from
 * its owner.
 */
function SourceMenuLabel({ source, active }: { source: MarketSource; active: boolean }) {
  const [point, setPoint] = useState<{ x: number; y: number } | undefined>(undefined);
  // Caret center offset from the panel's outer top edge, tracked to the live
  // hovered row so the primitive arrow always points at its owner row.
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
        label={<SourceHoverCard source={source} />}
        onPointerEnter={(event) => {
          const trigger = event.currentTarget as HTMLElement;
          const menu = trigger.closest('.pm-source-menu') as HTMLElement | null;
          const row = trigger.closest('.pt-menu-item') as HTMLElement | null;
          const rect = menu?.getBoundingClientRect();
          const rowRect = row?.getBoundingClientRect();
          if (rect) {
            // Shared top edge + outer left edge of the owner panel.
            setPoint({ x: rect.left, y: rect.top });
            if (rowRect) {
              setArrowOffset(rowRect.top + rowRect.height / 2 - rect.top);
            }
          }
        }}
      >
        <span className="pm-source-menu-name">{source.name}</span>
      </Tooltip>
      {active && <Check size={16} className="pm-source-menu-check" />}
    </span>
  );
}

/**
 * Source switch menu. Name-only rows with a hover detail card; the menu's
 * right edge is pinned to the trigger's right edge via anchorPoint (the peers
 * placement engine only supports left/bottom anchoring, so we supply the
 * computed top-left point).
 */
function SourceSwitchMenu({ sources, activeId, onSelect }: {
  sources: MarketSource[];
  activeId: string;
  onSelect: (id: string) => void;
}) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [anchorPoint, setAnchorPoint] = useState<{ x: number; y: number } | undefined>(undefined);

  const pinAnchor = () => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) setAnchorPoint({ x: rect.right - SOURCE_MENU_WIDTH, y: rect.bottom });
  };

  return (
    <Menu
      label="切换插件源"
      placement="bottom"
      className="pm-source-menu"
      anchorPoint={anchorPoint}
      actions={sources.map((s) => ({
        id: s.id,
        leading: <BrandMark source={s} size={28} />,
        label: <SourceMenuLabel source={s} active={s.id === activeId} />,
        onActivate: () => onSelect(s.id),
      }))}
    >
      <Button ref={triggerRef} actionId="market.source.switch" emphasis="secondary"
        className="pt-icon-button pm-tile-icon"
        aria-label="切换插件源" title="切换插件源" onPointerDown={pinAnchor}>
        <ArrowLeftRight size={18} />
      </Button>
    </Menu>
  );
}

/**
 * Horizontally scrollable kind strip with edge fade masks. The strip never
 * wraps; fades appear only on edges that hide overflow content, so the user
 * sees both the affordance and the scroll position.
 */
function KindScroller({ children, className = 'pm-kind-scroll', ariaLabel = '插件类型，可横向滚动' }: {
  children: ReactNode;
  className?: string;
  ariaLabel?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ start: true, end: true, scrollable: false });

  const update = () => {
    const el = ref.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    setEdges({
      start: el.scrollLeft <= 2,
      end: el.scrollLeft >= max - 2,
      scrollable: max > 2,
    });
  };

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    update();
    el.addEventListener('scroll', update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => {
      el.removeEventListener('scroll', update);
      ro.disconnect();
    };
  }, [children]);

  const fade = 22;
  const mask = !edges.scrollable || (edges.start && edges.end)
    ? undefined
    : edges.start
      ? `linear-gradient(to right, #000 0, #000 calc(100% - ${fade}px), transparent 100%)`
      : edges.end
        ? `linear-gradient(to right, transparent 0, #000 ${fade}px, #000 100%)`
        : `linear-gradient(to right, transparent 0, #000 ${fade}px, #000 calc(100% - ${fade}px), transparent 100%)`;

  return (
    <div ref={ref} className={className} style={{ WebkitMaskImage: mask, maskImage: mask }}
      onScroll={update} aria-label={ariaLabel}>
      {children}
    </div>
  );
}

/**
 * Search slot that collapses to a 36px rounded-square icon when the header is
 * too narrow. Clicking the icon expands an in-place field (the kind strip
 * absorbs the shrink and keeps scrolling); blur/Escape collapses it again.
 */
function ResponsiveSearch({ compact, query, onQueryChange }: {
  compact: boolean;
  query: string;
  onQueryChange: (q: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const expanded = !compact || open || query.length > 0;

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  if (!expanded) {
    return (
      <Button actionId="market.search.expand" emphasis="secondary"
        className="pt-icon-button pm-tile-icon"
        aria-label="搜索插件" title="搜索插件" onActivate={() => setOpen(true)}>
        <Search size={17} />
      </Button>
    );
  }

  return (
    <label className="pm-search-wrap" data-compact={compact ? 'true' : 'false'}>
      <TextField
        ref={inputRef}
        className="pm-search-field"
        appearance="search"
        leading={<Search size={15} />}
        value={query}
        onValueChange={onQueryChange}
        placeholder={MARKET_SPEC.searchPlaceholder}
        aria-label="搜索插件"
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            onQueryChange('');
            setOpen(false);
          }
        }}
        onBlur={() => { if (!query) setOpen(false); }}
      />
    </label>
  );
}

function MarketHostInner({ onBack, onOpenApp, installed, onInstall, onUninstall }: {
  onBack?: () => void;
  onOpenApp: (id: string) => void;
  installed: InstalledMap;
  onInstall: (plugin: MarketPlugin) => void;
  onUninstall: (id: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState<KindTabId>('applet');
  const [customSources, setCustomSources] = useState<MarketSource[]>(loadCustomSources);
  const [activeSourceId, setActiveSourceId] = useState<string>(
    () => localStorage.getItem(ACTIVE_SOURCE_KEY) || DEFAULT_SOURCES[0].id,
  );
  const [aboutOpen, setAboutOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newUrl, setNewUrl] = useState('');
  const [addError, setAddError] = useState('');

  // Adaptive header: collapse search to an icon when the row cannot keep the
  // kind strip usable. Measured from the real bar width (no hard-coded page).
  const barRef = useRef<HTMLDivElement>(null);
  const [compactSearch, setCompactSearch] = useState(false);
  useLayoutEffect(() => {
    const el = barRef.current;
    if (!el) return;
    const compute = () => {
      // 32 (bar padding) + 36 back + 36 brand + 36 source + 36 add + ~66 gaps +
      // 220 expanded search + 176 minimum kind visibility.
      setCompactSearch(el.clientWidth < 740);
    };
    compute();
    const ro = new ResizeObserver(compute);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const sources = useMemo(() => [...DEFAULT_SOURCES, ...customSources], [customSources]);
  const activeSource = sources.find((s) => s.id === activeSourceId) ?? sources[0];

  useEffect(() => {
    localStorage.setItem(SOURCES_STORAGE_KEY, JSON.stringify(customSources));
  }, [customSources]);
  useEffect(() => {
    localStorage.setItem(ACTIVE_SOURCE_KEY, activeSourceId);
  }, [activeSourceId]);

  const bridge: MarketBridge = {
    sourceName: activeSource.name,
    installed,
    fetchSourceCatalog: async (sourceId: string) => {
      // Mock Host Proxy; production -> sdk.network.request market-source.
      await new Promise((r) => setTimeout(r, 320));
      return catalogForSource(sourceId);
    },
    install: async (plugin: MarketPlugin) => {
      onInstall(plugin);
    },
    uninstall(id: string) {
      onUninstall(id);
    },
    open(id: string) {
      onOpenApp(id);
    },
  };

  const submitAddSource = () => {
    const url = newUrl.trim();
    let parsed: URL;
    try {
      parsed = new URL(url);
      if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('bad protocol');
    } catch {
      setAddError('请输入合法的 http(s) 源地址，例如 https://github.com/owner/plugins');
      return;
    }
    const id = `custom-${parsed.hostname.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-${Date.now().toString(36)}`;
    const source: MarketSource = {
      id,
      name: newName.trim() || parsed.hostname,
      url: url.replace(/\/+$/, ''),
      kind: 'custom',
      trusted: false,
      logo: customSourceLogo(newName.trim() || parsed.hostname),
    };
    setCustomSources((prev) => [...prev, source]);
    setActiveSourceId(id);
    setAddOpen(false);
    setNewName('');
    setNewUrl('');
    setAddError('');
  };

  return (
    <div className="pm-host-shell">
      {/* Adaptive single-row sub-bar sharing the canonical SubBar geometry.
          Never wraps: the kind strip scrolls with edge fades, search collapses
          to an icon when narrow, and the icon actions are fixed 36px tiles. */}
      <SubBar ref={barRef} className="pm-subbar" containerName="pm-subbar"
        leading={
          <>
            {/* Back to the installed-plugins launcher (Apps home). */}
            {onBack && (
              <Button actionId="market.back-apps" emphasis="secondary"
                className="pt-icon-button pm-tile-icon pm-back-tile"
                aria-label="返回插件" title="返回插件" onActivate={onBack}>
                <ArrowLeft size={18} />
              </Button>
            )}
            {/* Source identity / About. */}
            <Popover
              open={aboutOpen}
              onOpenChange={setAboutOpen}
              placement="bottom"
              gap={8}
              className="pm-about-pop"
              label="关于插件市场"
              content={<AboutCard source={activeSource} />}
            >
              <Button actionId="market.about" emphasis="quiet" className="pm-logo-btn pm-subbar-brand"
                aria-label="关于插件市场" title={`关于${MARKET_SPEC.name}`}>
                <BrandMark source={activeSource} size={32} />
              </Button>
            </Popover>

            {/* Kind scope: own scroll + fade algorithm, never wraps. */}
            <KindScroller>
              <KindTabs value={tab} onChange={setTab} className="pm-kind-track" />
            </KindScroller>
          </>
        }
        trailing={
          <>
            <ResponsiveSearch compact={compactSearch} query={query} onQueryChange={setQuery} />

            {/* Source switch: name-only menu + hover detail, right-aligned. */}
            <SourceSwitchMenu sources={sources} activeId={activeSource.id} onSelect={setActiveSourceId} />

            {/* Add source: canonical 36px rounded-square header icon tile. */}
            <Button actionId="market.source.add" emphasis="secondary"
              className="pt-icon-button pm-tile-icon"
              aria-label="新增源" title="新增源" onActivate={() => setAddOpen(true)}>
              <Plus size={18} />
            </Button>
          </>
        }
      />

      <div className="pm-host-content">
        <PluginMarket bridge={bridge} sourceId={activeSource.id} query={query} onQueryChange={setQuery}
          tab={tab} onTabChange={setTab} showTabBar={false} />
      </div>

      <Dialog
        open={addOpen}
        width={520}
        title="新增插件源"
        onDismiss={() => setAddOpen(false)}
        footer={
          <>
            <Button actionId="market.source.add.cancel" emphasis="secondary" onActivate={() => setAddOpen(false)}>
              取消
            </Button>
            <Button actionId="market.source.add.confirm" emphasis="primary" leading={<Plus size={15} />}
              onActivate={submitAddSource}>
              添加并切换
            </Button>
          </>
        }
      >
        <div className="pm-add-head">
          <span className="pm-add-icon">
            <Link2 size={20} />
          </span>
          <div>
            <div className="pm-add-desc">添加符合规范的 Git 源，目录经 Host Proxy 拉取并校验。</div>
          </div>
        </div>
        <div className="pm-field">
          <label htmlFor="pm-src-name">源名称（可选）</label>
          <TextField
            id="pm-src-name"
            value={newName}
            onValueChange={setNewName}
            placeholder="例如：我的团队源"
          />
        </div>
        <div className="pm-field">
          <label htmlFor="pm-src-url">Git 仓库地址</label>
          <TextField
            id="pm-src-url"
            value={newUrl}
            onValueChange={(v) => {
              setNewUrl(v);
              setAddError('');
            }}
            placeholder="https://github.com/owner/plugins"
            onEnter={submitAddSource}
            aria-invalid={addError ? true : undefined}
          />
          {addError && <div className="pm-field-error" role="alert">{addError}</div>}
        </div>
        <p className="pm-modal-note">
          原型仅校验地址并返回示例目录；真实实现由 Host 的 plugin_sources 经代理拉取并校验
          apps/ 目录与产物完整性。
        </p>
      </Dialog>
    </div>
  );
}

// Fallback brand action color for the standalone harness (no host skin).
const PINE = '#2f6a50';

function mixColor(color: string, percent: number, target: string): string {
  return `color-mix(in srgb, ${color} ${percent}%, ${target})`;
}

/**
 * Theme bridge: the market must never be a visual island when the host switches
 * skin/theme. It reads the host skin's RESOLVED tokens from a probe inside the
 * `.sk-theme` subtree (single source of truth = design-directions.css skins) and
 * returns concrete values. Concrete values are required because overlays portal
 * to document.body and no longer inherit the skin class; the UIProvider forwards
 * every `--*` custom property to that body overlay host. Re-runs on skin/theme
 * change (the host passes these as props).
 */
function useHostThemeBridge(skinId?: string, theme?: 'light' | 'dark') {
  const probeRef = useRef<HTMLDivElement | null>(null);
  const [bridge, setBridge] = useState<CSSProperties>({ height: '100%' });

  useLayoutEffect(() => {
    const el = probeRef.current;
    if (!el) return;
    const cs = getComputedStyle(el);
    const get = (name: string) => cs.getPropertyValue(name).trim();
    // Brand action follows the skin accent — the same role the rail active tile
    // uses (pine in 松绿·北极星, terracotta in 亲密·暖, amber in 当前默认).
    const accent = get('--sk-accent') || get('--pt-accent') || PINE;
    const onAccent = get('--sk-on-accent') || '#ffffff';
    const text = get('--sk-text') || '#171a1c';
    const text2 = get('--sk-text-2') || '#5d6368';
    const text3 = get('--sk-text-3') || '#8a9096';
    const raised = get('--sk-overlay') || get('--sk-raised') || get('--pt-raised') || '#ffffff';
    const surface = get('--sk-surface') || get('--pt-surface') || raised;
    const canvas = get('--sk-canvas') || get('--pt-canvas') || '#f4f5f4';
    const subtle = get('--sk-subtle') || get('--pt-subtle') || '#f6f7f6';
    const tile = get('--sk-tile') || subtle;
    const border = get('--sk-card-border') || get('--sk-glass-border') || get('--pt-border') || 'rgba(22,26,24,.10)';
    const danger = get('--sk-danger') || '#c0392f';
    const warning = get('--sk-warning') || '#9a6a2f';
    const shadow = get('--sk-card-shadow') || '0 1px 2px rgba(20,22,21,.05), 0 2px 8px -2px rgba(20,22,21,.06)';

    setBridge({
      height: '100%',
      // peers-ui primary action = skin accent so every CTA tracks the theme.
      '--pt-primary': accent,
      '--pt-primaryHover': mixColor(accent, 88, '#000000'),
      '--pt-onPrimary': onAccent,
      '--pt-primarySubtle': mixColor(accent, 12, raised),
      '--pt-text': text,
      '--pt-text-secondary': text2,
      '--pt-text-tertiary': text3,
      '--pt-surface': surface,
      '--pt-raised': raised,
      '--pt-subtle': subtle,
      '--pt-border': border,
      // Brand-tinted strong border for 36px icon tiles; hover solidifies to primary.
      '--pt-borderStrong': mixColor(accent, 45, 'transparent'),
      '--pt-focus-ring': get('--sk-focus-ring') || mixColor(accent, 34, 'transparent'),
      '--pt-focus': accent,
      '--pt-danger': danger,
      // Market semantic aliases consumed by market.css.
      '--pine': accent,
      '--pine-wash': mixColor(accent, 12, raised),
      '--ink': text,
      '--ink-soft': text2,
      '--text-secondary': text2,
      '--text-muted': text3,
      '--hairline': border,
      '--hairline-strong': mixColor(text, 22, 'transparent'),
      '--pt-frame': tile,
      '--pt-catalog': canvas,
      '--pt-reading': raised,
      '--danger': danger,
      '--danger-wash': mixColor(danger, 10, raised),
      '--warning': warning,
      '--warning-wash': mixColor(warning, 12, raised),
      '--shadow-rest': shadow,
    } as CSSProperties);
  }, [skinId, theme]);

  return { probeRef, bridge };
}

/** Single source of truth for installed plugins, shared by the Apps launcher
 *  and the market so install/uninstall stay symmetric and persisted. */
function useInstalledPlugins() {
  const [installed, setInstalled] = useState<InstalledMap>(loadInstalled);
  useEffect(() => {
    try {
      localStorage.setItem(HOST_STORAGE_KEY, JSON.stringify(installed));
    } catch {
      /* storage unavailable; session state still works */
    }
  }, [installed]);
  const install = useCallback((plugin: MarketPlugin) => {
    setInstalled((prev) => ({
      ...prev,
      [plugin.id]: { version: plugin.version, installedAt: Date.now() },
    }));
  }, []);
  const uninstall = useCallback((id: string) => {
    setInstalled((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }, []);
  return { installed, install, uninstall };
}

interface ResolvedInstalled {
  id: string;
  plugin?: MarketPlugin;
}

/** Split installed ids into direct-launch applets vs Agent bundles using the
 *  same catalogue resolver the market uses (single data rule). */
function resolveInstalled(installed: InstalledMap): { apps: ResolvedInstalled[]; agents: ResolvedInstalled[] } {
  const sources = [...DEFAULT_SOURCES, ...loadCustomSources()];
  const entries: ResolvedInstalled[] = Object.keys(installed).map((id) => ({
    id,
    plugin: findPluginById(id, sources),
  }));
  return {
    apps: entries.filter((entry) => (entry.plugin?.category ?? 'applet') === 'applet'),
    agents: entries.filter((entry) => entry.plugin?.category === 'agent'),
  };
}

/** Display model for an installed launcher card, tolerant of catalogue drift. */
function installedCardModel(entry: ResolvedInstalled, version: string) {
  const { plugin, id } = entry;
  if (plugin) {
    return { id, name: plugin.name, tagline: plugin.tagline, mark: plugin.mark, official: plugin.official, version };
  }
  const meta = APP_META[id];
  const name = meta?.name ?? id;
  return {
    id,
    name,
    tagline: '已安装插件',
    mark: { label: (name.trim().charAt(0) || 'A').toUpperCase(), hue: 152 },
    official: false,
    version: meta?.version ?? version,
  };
}

type InstalledKindTab = 'applet' | 'agent';

/** Remove every prototype data key owned by one plugin (count demo + future
 *  per-app keys). The installed-record map entry is removed separately. */
function clearPluginData(id: string) {
  const prefix = `pt.prototype.market-app.${id}`;
  try {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key && (key === prefix || key.startsWith(`${prefix}.`))) keys.push(key);
    }
    keys.forEach((key) => localStorage.removeItem(key));
  } catch {
    /* storage unavailable — uninstall still proceeds */
  }
}

/** Persisted launcher order per kind (long-press drag reorder). */
const LAUNCHER_ORDER_KEY = 'pt.prototype.launcher.order.v1';
type LauncherOrderMap = Partial<Record<InstalledKindTab, string[]>>;
function loadLauncherOrder(): LauncherOrderMap {
  try {
    const parsed = JSON.parse(localStorage.getItem(LAUNCHER_ORDER_KEY) ?? '{}');
    return parsed && typeof parsed === 'object' ? parsed as LauncherOrderMap : {};
  } catch {
    return {};
  }
}

/** Fixed-cell label: one line, tail fades when it overflows; the full name is
 *  revealed by a themed tooltip on hover/focus. The trigger span stays mounted
 *  across the faded state so the ResizeObserver keeps observing one node. */
function LaunchName({ name }: { name: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [faded, setFaded] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setFaded(el.scrollWidth > el.clientWidth + 1);
    update();
    const frame = requestAnimationFrame(update);
    const observer = new ResizeObserver(update);
    observer.observe(el);
    let cancelled = false;
    document.fonts?.ready.then(() => { if (!cancelled) update(); }).catch(() => undefined);
    return () => { cancelled = true; cancelAnimationFrame(frame); observer.disconnect(); };
  }, [name]);

  return (
    <Tooltip label={name} placement="bottom" className="pm-launch-name-tip">
      <span ref={ref} className={`pm-launch-name${faded ? ' is-faded' : ''}`}>{name}</span>
    </Tooltip>
  );
}

/**
 * First-level "插件" entry: a single-row desktop launcher for every installed
 * plugin. The 应用 / Agent scope Segmented mirrors the social 动态/圈友
 * grammar. Tiles carry only logo + one-line title; the row never wraps and
 * overflows into a scrollable, edge-faded strip. Clicking a tile performs the
 * type's primary action directly (applet -> open; agent -> Agent assembly);
 * removal is a hover/focus-revealed corner control, so no detail dialog pops
 * per click.
 */
function AppsHome({ installed, onOpen, onUninstall, onBrowse, onOpenAgent }: {
  installed: InstalledMap;
  onOpen: (id: string) => void;
  onUninstall: (id: string) => void;
  onBrowse: () => void;
  onOpenAgent?: () => void;
}) {
  const { apps, agents } = useMemo(() => resolveInstalled(installed), [installed]);
  const [kindTab, setKindTab] = useState<InstalledKindTab>('applet');
  const sourceList = kindTab === 'applet' ? apps : agents;

  // Persisted per-kind order; newly installed plugins append, uninstalled ids
  // are pruned by the derivation below.
  const [orderMap, setOrderMap] = useState<LauncherOrderMap>(loadLauncherOrder);
  useEffect(() => {
    try { localStorage.setItem(LAUNCHER_ORDER_KEY, JSON.stringify(orderMap)); } catch { /* ignore */ }
  }, [orderMap]);

  const orderedList = useMemo(() => {
    const saved = orderMap[kindTab] ?? [];
    const byId = new Map(sourceList.map((entry) => [entry.id, entry]));
    const ordered: ResolvedInstalled[] = [];
    const seen = new Set<string>();
    for (const id of saved) {
      const entry = byId.get(id);
      if (entry && !seen.has(id)) { ordered.push(entry); seen.add(id); }
    }
    for (const entry of sourceList) {
      if (!seen.has(entry.id)) ordered.push(entry);
    }
    return ordered;
  }, [sourceList, orderMap, kindTab]);

  const orderedIdsRef = useRef<string[]>(orderedList.map((e) => e.id));
  orderedIdsRef.current = orderedList.map((e) => e.id);
  const trackRef = useRef<HTMLDivElement>(null);

  // Long-press drag state.
  const LONG_PRESS_MS = 420;
  const MOVE_CANCEL_PX = 10;
  const pressTimer = useRef<number | null>(null);
  const pressOrigin = useRef<{ x: number; y: number } | null>(null);
  const pressId = useRef<string | null>(null);
  const dragIdRef = useRef<string | null>(null);
  const suppressClickRef = useRef(false);
  const [dragId, setDragId] = useState<string | null>(null);

  const clearPressTimer = () => {
    if (pressTimer.current !== null) { window.clearTimeout(pressTimer.current); pressTimer.current = null; }
  };

  const reorderTo = useCallback((overId: string) => {
    const id = dragIdRef.current;
    if (!id || id === overId) return;
    setOrderMap((prev) => {
      const base = prev[kindTab] && prev[kindTab]!.length ? prev[kindTab]! : orderedIdsRef.current;
      const from = base.indexOf(id);
      const to = base.indexOf(overId);
      if (from < 0 || to < 0) return prev;
      const next = [...base];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return { ...prev, [kindTab]: next };
    });
  }, [kindTab]);

  const handlePointerMove = useCallback((event: PointerEvent) => {
    if (dragIdRef.current) {
      const el = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('.pm-launch-tile[data-id]');
      const overId = el?.dataset.id;
      if (overId) reorderTo(overId);
      return;
    }
    const origin = pressOrigin.current;
    if (origin && Math.hypot(event.clientX - origin.x, event.clientY - origin.y) > MOVE_CANCEL_PX) {
      clearPressTimer();
      pressOrigin.current = null;
    }
  }, [reorderTo]);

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

  const activate = (entry: ResolvedInstalled) => {
    if (suppressClickRef.current) { suppressClickRef.current = false; return; }
    if (entry.plugin?.category === 'agent') onOpenAgent?.();
    else onOpen(entry.id);
  };

  return (
    <div className="pm-root pm-apps-root">
      <SubBar className="pm-apps-bar"
        leading={
          <Segmented<InstalledKindTab>
            density="compact"
            aria-label="已安装插件类型"
            value={kindTab}
            onValueChange={(value) => { if (value) setKindTab(value); }}
            className="pm-apps-kind"
            options={[
              {
                value: 'applet',
                label: (
                  <span className="pm-kind-label">应用<span className="pm-kind-count">{apps.length}</span></span>
                ),
              },
              {
                value: 'agent',
                label: (
                  <span className="pm-kind-label">Agent<span className="pm-kind-count">{agents.length}</span></span>
                ),
              },
            ]}
          />
        }
        trailing={
          <Button actionId="apps.add" emphasis="secondary"
            className="pt-icon-button pm-tile-icon"
            aria-label="添加插件" title="添加插件" onActivate={onBrowse}>
            <Plus size={18} />
          </Button>
        }
      />

      <main className="pm-body pm-apps-body">
        {sourceList.length === 0 ? (
          kindTab === 'applet' ? (
            <div className="pm-state pm-apps-empty">
              <div className="pm-state-icon"><PackageOpen size={26} /></div>
              <div className="pm-state-title">还没有安装应用插件</div>
              <div className="pm-state-desc">
                从插件市场添加应用，安装后会以图标出现在这里，点击即可打开使用。
              </div>
              <Button actionId="apps.browse-empty" emphasis="primary" leading={<Plus size={15} />} onActivate={onBrowse}>
                浏览插件市场
              </Button>
            </div>
          ) : (
            <div className="pm-state pm-apps-empty">
              <div className="pm-state-icon"><Bot size={26} /></div>
              <div className="pm-state-title">还没有安装 Agent 插件</div>
              <div className="pm-state-desc">
                技能、MCP、知识包与工作区等 Agent 能力，从插件市场的 Agent 分类植入后在这里查看。
              </div>
              <Button actionId="apps.browse-agent-empty" emphasis="primary" leading={<Plus size={15} />} onActivate={onBrowse}>
                浏览 Agent 插件
              </Button>
            </div>
          )
        ) : (
          <KindScroller className="pm-launch-scroll" ariaLabel="已安装插件，可横向滚动；长按图标可拖动排序">
            <div className="pm-launch-track" ref={trackRef}>
              {orderedList.map((entry) => {
                const model = installedCardModel(entry, installed[entry.id]?.version ?? '0.0.0');
                const isAgent = entry.plugin?.category === 'agent';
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
                      aria-label={isAgent ? `前往 Agent 装配 ${model.name}` : `打开 ${model.name}`}
                      aria-grabbed={isDragging || undefined}
                      onPointerDown={(event) => onTilePointerDown(event, entry.id)}
                      onClick={() => activate(entry)}
                    >
                      <span className="pm-launch-mark">
                        <IconMark plugin={{ mark: model.mark } as MarketPlugin} size={52} />
                        {model.official && (
                          <span className="pm-launch-badge" title="官方源认证"><BadgeCheck size={13} /></span>
                        )}
                      </span>
                      <LaunchName name={model.name} />
                    </Button>
                    <Button
                      actionId={`apps.remove.${entry.id}`}
                      className="pm-launch-remove"
                      aria-label={`卸载 ${model.name}`}
                      onClick={(event) => { event.stopPropagation(); onUninstall(entry.id); }}
                    >
                      <X size={14} />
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

/**
 * Opened applet runtime surface. It follows the same container contract as the
 * market/launcher panes: a canonical SubBar (back + app identity) over a
 * scrollable token-themed body. The real build mounts the Lynx bundle in the
 * content region; this placeholder keeps the install -> open -> interact ->
 * persist loop observable.
 */
export function MarketAppSurface({ id, installed, onBack }: {
  id: string;
  installed: InstalledMap;
  onBack: () => void;
}) {
  const [count, setCount] = useStateCount(id);
  const [innerFs, setInnerFs] = useState(false);
  const pinned = useIsRailPinned(id);
  const model = useMemo(() => {
    const sources = [...DEFAULT_SOURCES, ...loadCustomSources()];
    const plugin = findPluginById(id, sources);
    const version = installed[id]?.version ?? APP_META[id]?.version ?? '0.0.0';
    return { ...installedCardModel({ id, plugin }, version), category: plugin?.category ?? 'applet' };
  }, [id, installed]);

  // A different app starts in normal layout.
  useEffect(() => { setInnerFs(false); }, [id]);

  // Escape exits inner fullscreen; the primary rail stays mounted throughout.
  useEffect(() => {
    if (!innerFs) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setInnerFs(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [innerFs]);

  const onTogglePin = () => {
    toggleRailPin({ id, name: model.name, label: model.mark.label, hue: model.mark.hue, category: model.category });
  };

  return (
    <div className={`pm-host-shell pm-apprun-shell${innerFs ? ' is-inner-fs' : ''}`}>
      <SubBar className="pm-subbar pm-apprun-bar"
        leading={
          <>
            <Button
              actionId="market.app.back"
              emphasis="secondary"
              className="pt-icon-button pm-tile-icon"
              aria-label="返回插件"
              title="返回插件"
              onActivate={onBack}
            >
              <ArrowLeft size={18} />
            </Button>
            <IconMark plugin={{ mark: model.mark } as MarketPlugin} size={32} />
            <div className="pm-apprun-id">
              <span className="pm-apprun-name">{model.name}</span>
              <span className="pm-apprun-meta">v{model.version}</span>
            </div>
          </>
        }
        trailing={
          <>
            <Tooltip label={innerFs ? '退出桌面内全屏' : '桌面内全屏（保留一级菜单）'} placement="bottom">
              <Button
                actionId="market.app.inner-fullscreen"
                emphasis="secondary"
                className="pt-icon-button pm-tile-icon"
                aria-label="桌面内全屏（保留一级菜单）"
                aria-pressed={innerFs}
                onActivate={() => setInnerFs((v) => !v)}
              >
                {innerFs ? <Minimize2 size={18} /> : <Maximize2 size={18} />}
              </Button>
            </Tooltip>
            <Tooltip label={pinned ? '取消固定到一级菜单栏' : 'Pin 到一级菜单栏'} placement="bottom">
              <Button
                actionId="market.app.pin"
                emphasis={pinned ? 'primary' : 'secondary'}
                className="pt-icon-button pm-tile-icon"
                aria-label={pinned ? '取消固定到一级菜单栏' : 'Pin 到一级菜单栏'}
                aria-pressed={pinned}
                onActivate={onTogglePin}
              >
                {pinned ? <PinOff size={18} /> : <Pin size={18} />}
              </Button>
            </Tooltip>
          </>
        }
      />

      <div className="pm-host-content pm-apprun-content">
        <div className="pm-apprun-stage">
          <div className="pm-apprun-runtime">
            <div className="pm-apprun-runtime-mark">
              <IconMark plugin={{ mark: model.mark } as MarketPlugin} size={56} />
            </div>
            <div className="pm-apprun-runtime-title">应用运行占位</div>
            <p className="pm-apprun-desc">
              真实落地后此处由 Lynx 运行时加载对应 applet bundle；这里用一个计数与本地存储证明
              「安装 → 打开 → 交互 → 持久化」链路成立。
            </p>
            <Button actionId="market.app.count" emphasis="primary" onActivate={() => setCount((c) => c + 1)}>
              点我计数：{count}
            </Button>
          </div>
          <div className="pm-apprun-foot">{id}</div>
        </div>
      </div>

      {innerFs && (
        <Tooltip label="退出内全屏（Esc）" placement="bottom" className="pm-apprun-fs-exit">
          <Button
            actionId="market.app.inner-fs-exit"
            emphasis="secondary"
            className="pt-icon-button pm-tile-icon"
            aria-label="退出内全屏"
            onClick={() => setInnerFs(false)}
          >
            <Minimize2 size={18} />
          </Button>
        </Tooltip>
      )}
    </div>
  );
}

function useStateCount(id: string): [number, (updater: (c: number) => number) => void] {
  const key = `pt.prototype.market-app.${id}.count`;
  const [count, setCount] = useState<number>(() => {
    try {
      return Number(localStorage.getItem(key)) || 0;
    } catch {
      return 0;
    }
  });
  const update = (updater: (c: number) => number) => {
    setCount((c) => {
      const next = updater(c);
      try {
        localStorage.setItem(key, String(next));
      } catch {
        /* ignore */
      }
      return next;
    });
  };
  return [count, update];
}

/**
 * Root pane for the North Star desktop host "应用" rail entry. It separates
 * two responsibilities with one shared installed-state source:
 *   - apps home  : the installed-app launcher (open / remove applets);
 *   - market     : discovery + install, opened via 添加应用 and back here.
 * Agent bundles are not launched here; the Apps home routes to Agent.
 */
export function MarketPane({ skinId, theme = 'light', onOpenAgent }: {
  skinId?: string;
  theme?: 'light' | 'dark';
  onOpenAgent?: () => void;
}) {
  const { installed, install, uninstall: removeInstalled } = useInstalledPlugins();
  const [view, setView] = useState<'apps' | 'market'>('apps');
  const [appId, setAppId] = useState<string | null>(null);
  const [uninstallTarget, setUninstallTarget] = useState<{ id: string; name: string; isAgent: boolean } | null>(null);
  const [deleteData, setDeleteData] = useState(false);
  const [overlayContainer] = useState<HTMLElement | null>(
    () => (typeof document === 'undefined' ? null : document.body),
  );
  const { probeRef, bridge } = useHostThemeBridge(skinId, theme);

  // A pinned rail icon asks the mounted pane to open that app directly.
  useEffect(() => subscribeOpenRailPin((id) => setAppId(id)), []);

  // The launcher × and the market uninstall action both ask for confirmation
  // here: removing the installed record is an uninstall, not a panel-only hide.
  const requestUninstall = useCallback((id: string) => {
    const sources = [...DEFAULT_SOURCES, ...loadCustomSources()];
    const plugin = findPluginById(id, sources);
    const version = installed[id]?.version ?? APP_META[id]?.version ?? '0.0.0';
    const model = installedCardModel({ id, plugin }, version);
    setDeleteData(false);
    setUninstallTarget({ id, name: model.name, isAgent: plugin?.category === 'agent' });
  }, [installed]);

  const confirmUninstall = useCallback(() => {
    if (!uninstallTarget) return;
    removeInstalled(uninstallTarget.id);
    if (deleteData) clearPluginData(uninstallTarget.id);
    setUninstallTarget(null);
  }, [uninstallTarget, deleteData, removeInstalled]);

  const provider = (children: ReactNode) => (
    <div ref={probeRef} style={{ display: 'contents' }}>
      <UIProvider theme={theme} style={bridge} overlayContainer={overlayContainer}>
        {children}
      </UIProvider>
    </div>
  );

  const uninstallDialog = (
    <Dialog
      open={uninstallTarget !== null}
      width={440}
      title={uninstallTarget ? `卸载「${uninstallTarget.name}」？` : '卸载插件'}
      onDismiss={() => setUninstallTarget(null)}
      footer={
        <>
          <Button actionId="apps.uninstall.cancel" emphasis="secondary" onActivate={() => setUninstallTarget(null)}>取消</Button>
          <Button actionId="apps.uninstall.confirm" emphasis="primary" tone="danger" onActivate={confirmUninstall}>确认卸载</Button>
        </>
      }
    >
      <div className="pm-uninstall">
        <p className="pm-uninstall-desc">
          {uninstallTarget?.isAgent ? '该 Agent 插件' : '该应用插件'}
          将从「我的插件」移除，卸载后需要重新安装才能使用。
        </p>
        <div className="pm-uninstall-data" role="radiogroup" aria-label="卸载后是否保留数据">
          <Radio
            name="pm-uninstall-data"
            checked={!deleteData}
            onChange={() => setDeleteData(false)}
            label={<span><b>保留本地数据</b><small>配置、计数等保留，重新安装后可恢复。</small></span>}
          />
          <Radio
            name="pm-uninstall-data"
            checked={deleteData}
            onChange={() => setDeleteData(true)}
            label={<span><b>同时删除数据</b><small>清除该插件的全部本地数据，删除后不可恢复。</small></span>}
          />
        </div>
      </div>
    </Dialog>
  );

  if (appId) {
    return provider(<MarketAppSurface id={appId} installed={installed} onBack={() => setAppId(null)} />);
  }
  if (view === 'market') {
    return provider(
      <>
        <MarketHostInner
          installed={installed}
          onInstall={install}
          onUninstall={requestUninstall}
          onBack={() => setView('apps')}
          onOpenApp={setAppId}
        />
        {uninstallDialog}
      </>,
    );
  }
  return provider(
    <>
      <AppsHome
        installed={installed}
        onOpen={setAppId}
        onUninstall={requestUninstall}
        onBrowse={() => setView('market')}
        onOpenAgent={onOpenAgent}
      />
      {uninstallDialog}
    </>,
  );
}
