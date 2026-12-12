import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import {
  ArrowLeft,
  ArrowLeftRight,
  BadgeCheck,
  Bot,
  Check,
  ExternalLink,
  LayoutGrid,
  PackageOpen,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  Link2,
} from 'lucide-react';
import {
  Button,
  Dialog,
  Menu,
  Popover,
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
function KindScroller({ children }: { children: ReactNode }) {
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
    <div ref={ref} className="pm-kind-scroll" style={{ WebkitMaskImage: mask, maskImage: mask }}
      onScroll={update} aria-label="插件类型，可横向滚动">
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
      {/* Adaptive single-row sub-bar. Never wraps: the kind strip scrolls with
          edge fades, search collapses to an icon when narrow, and the icon
          actions are fixed 36px rounded-square tiles. */}
      <div ref={barRef} className="pm-subbar">
        <div className="pm-zone-start">
          {/* Back to the installed-apps launcher (Apps home). */}
          {onBack && (
            <Button actionId="market.back-apps" emphasis="secondary"
              className="pt-icon-button pm-tile-icon pm-back-tile"
              aria-label="返回我的应用" title="返回我的应用" onActivate={onBack}>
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
        </div>

        <div className="pm-zone-end">
          <ResponsiveSearch compact={compactSearch} query={query} onQueryChange={setQuery} />

          {/* Source switch: name-only menu + hover detail, right-aligned. */}
          <SourceSwitchMenu sources={sources} activeId={activeSource.id} onSelect={setActiveSourceId} />

          {/* Add source: canonical 36px rounded-square header icon tile. */}
          <Button actionId="market.source.add" emphasis="secondary"
            className="pt-icon-button pm-tile-icon"
            aria-label="新增源" title="新增源" onActivate={() => setAddOpen(true)}>
            <Plus size={18} />
          </Button>
        </div>
      </div>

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

/**
 * First-level "Apps" entry: the installed-app launcher. It only opens/removes
 * applets; discovery and install live in the market reached via 添加应用.
 * Agent bundles are consumed inside Agent, so they are routed there and are
 * never mixed into the app grid.
 */
function AppsHome({ installed, onOpen, onUninstall, onBrowse, onOpenAgent }: {
  installed: InstalledMap;
  onOpen: (id: string) => void;
  onUninstall: (id: string) => void;
  onBrowse: () => void;
  onOpenAgent?: () => void;
}) {
  const { apps, agents } = useMemo(() => resolveInstalled(installed), [installed]);
  return (
    <div className="pm-root pm-apps-root">
      <header className="pm-apps-bar">
        <div className="pm-apps-id">
          <span className="pm-apps-id-icon"><LayoutGrid size={17} strokeWidth={2} /></span>
          <div className="pm-apps-id-text">
            <div className="pm-apps-title">我的插件</div>
            <div className="pm-apps-sub">{apps.length} 个已安装插件</div>
          </div>
        </div>
        <Button actionId="apps.add" emphasis="primary"
          className="pt-icon-button pm-add-icon"
          aria-label="添加插件" title="添加插件" onActivate={onBrowse}>
          <Plus size={19} />
        </Button>
      </header>

      <main className="pm-body pm-apps-body">
        {apps.length === 0 ? (
          <div className="pm-state pm-apps-empty">
            <div className="pm-state-icon"><PackageOpen size={26} /></div>
            <div className="pm-state-title">还没有安装插件</div>
            <div className="pm-state-desc">
              从插件市场添加插件，安装后会出现在这里，可直接打开使用。
            </div>
            <Button actionId="apps.browse-empty" emphasis="primary" leading={<Plus size={15} />} onActivate={onBrowse}>
              浏览插件市场
            </Button>
          </div>
        ) : (
          <div className="pm-grid">
            {apps.map((entry) => {
              const model = installedCardModel(entry, installed[entry.id]?.version ?? '0.0.0');
              return (
                <article className="pm-card pm-app-card" key={entry.id}>
                  <div className="pm-card-head">
                    <IconMark plugin={{ mark: model.mark } as MarketPlugin} />
                    <div className="pm-id-wrap">
                      <div className="pm-name-row">
                        <span className="pm-name">{model.name}</span>
                        {model.official && (
                          <span className="pm-official" title="官方源认证">
                            <BadgeCheck size={16} />
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                  <p className="pm-tagline">{model.tagline}</p>
                  <div className="pm-card-foot">
                    <Button
                      actionId={`apps.remove.${entry.id}`}
                      emphasis="quiet"
                      tone="danger"
                      density="compact"
                      className="pm-icon-action"
                      aria-label={`移除 ${model.name}`}
                      title="移除"
                      leading={<Trash2 size={15} />}
                      onActivate={() => onUninstall(entry.id)}
                    />
                    <Button
                      actionId={`apps.open.${entry.id}`}
                      emphasis="primary"
                      density="compact"
                      leading={<ExternalLink size={14} />}
                      onActivate={() => onOpen(entry.id)}
                    >
                      打开
                    </Button>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {onOpenAgent && (
          <section className="pm-agent-route" aria-label="Agent 插件入口">
            <span className="pm-agent-route-icon"><Bot size={19} /></span>
            <div className="pm-agent-route-text">
              <div className="pm-agent-route-title">Agent 插件在 Agent 中使用</div>
              <div className="pm-agent-route-desc">
                {agents.length > 0
                  ? `已安装 ${agents.length} 个技能 / MCP / 知识包，前往 Agent 装配与调用。`
                  : '技能、MCP、知识包等能力不会在这个入口直接运行，统一在 Agent 里装配使用。'}
              </div>
            </div>
            <Button actionId="apps.go-agent" emphasis="secondary" density="compact"
              leading={<Bot size={14} />} onActivate={onOpenAgent}>
              前往 Agent
            </Button>
          </section>
        )}
      </main>
    </div>
  );
}

/** Minimal opened-app surface for the flow loop (real applet runs in Lynx). */
export function MarketAppSurface({ id, onBack }: { id: string; onBack: () => void }) {
  const meta = APP_META[id] ?? { name: id, version: '0.0.0' };
  const [count, setCount] = useStateCount(id);
  return (
    <div style={{ height: '100%', overflow: 'auto', background: '#f7f8f7' }}>
      <div
        style={{
          maxWidth: 720,
          margin: '0 auto',
          padding: '40px 32px 64px',
          display: 'flex',
          flexDirection: 'column',
          gap: 18,
        }}
      >
        <Button
          actionId="market.app.back"
          emphasis="secondary"
          className="pt-icon-button pm-tile-icon"
          aria-label="返回"
          title="返回"
          onActivate={onBack}
        >
          <ArrowLeft size={18} />
        </Button>
        <div
          style={{
            background: '#fdfefd',
            border: '1px solid #e6e8e6',
            borderRadius: 16,
            padding: 28,
            boxShadow: '0 1px 2px rgba(20,22,21,.04), 0 2px 8px rgba(20,22,21,.05)',
          }}
        >
          <div style={{ fontSize: 13, color: '#8a9099' }}>{id} · v{meta.version}</div>
          <div style={{ fontSize: 24, fontWeight: 700, marginTop: 6 }}>{meta.name}</div>
          <p style={{ color: '#5c636b', fontSize: 14, lineHeight: 1.7, margin: '12px 0 22px' }}>
            这是注入闭环里的应用运行占位。真实落地后此处由 Lynx 运行时加载对应 applet
            bundle；这里用一个计数与本地存储证明「安装 → 打开 → 交互 → 持久化」链路成立。
          </p>
          <Button actionId="market.app.count" emphasis="primary" onActivate={() => setCount((c) => c + 1)}>
            点我计数：{count}
          </Button>
        </div>
      </div>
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
  const { installed, install, uninstall } = useInstalledPlugins();
  const [view, setView] = useState<'apps' | 'market'>('apps');
  const [appId, setAppId] = useState<string | null>(null);
  const [overlayContainer] = useState<HTMLElement | null>(
    () => (typeof document === 'undefined' ? null : document.body),
  );
  const { probeRef, bridge } = useHostThemeBridge(skinId, theme);

  const provider = (children: ReactNode) => (
    <div ref={probeRef} style={{ display: 'contents' }}>
      <UIProvider theme={theme} style={bridge} overlayContainer={overlayContainer}>
        {children}
      </UIProvider>
    </div>
  );

  if (appId) {
    return provider(<MarketAppSurface id={appId} onBack={() => setAppId(null)} />);
  }
  if (view === 'market') {
    return provider(
      <MarketHostInner
        installed={installed}
        onInstall={install}
        onUninstall={uninstall}
        onBack={() => setView('apps')}
        onOpenApp={setAppId}
      />,
    );
  }
  return provider(
    <AppsHome
      installed={installed}
      onOpen={setAppId}
      onUninstall={uninstall}
      onBrowse={() => setView('market')}
      onOpenAgent={onOpenAgent}
    />,
  );
}
