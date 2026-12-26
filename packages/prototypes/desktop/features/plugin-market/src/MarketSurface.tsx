import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { UIProvider } from '@peers-touch/ui';
import '@peers-touch/ui/styles.css';
import {
  PluginMarketSurface,
  AddSourceDialog,
  AppRunView,
  createPluginMarketTranslate,
  type PluginMarketModel,
  type PluginMarketIntents,
  type MarketPluginRow,
  type MarketSourceOption,
  type PluginMarketCopyKey,
} from '@peers-touch/ui-composite';
import {
  DEFAULT_SOURCES,
  catalogForSource,
  customSourceLogo,
  findPluginById,
  type MarketSource,
} from './catalog';
import { MARKET_SPEC } from './spec';
import type { InstalledMap, MarketPlugin } from './bridge';
import {
  subscribeOpenRailPin,
  toggleRailPin,
  useRailPins,
} from './railPins';

// Desktop Shell host adapter for the plugin market.
//
// This file is the PROTOTYPE ASSEMBLY LAYER for the promoted composite
// `PluginMarketSurface`: it owns seed catalogs, localStorage persistence, the
// mock Host Proxy fetch, the rail-pin store and the skin/theme bridge, and
// maps them into the composite view-model + intents. All DOM/presentation now
// lives in @peers-touch/ui-composite/plugin-market; this file must not
// duplicate market markup or styles.

const HOST_STORAGE_KEY = 'pt.prototype.shell.market-installed';
const SOURCES_STORAGE_KEY = 'pt.prototype.shell.market-sources';
const ACTIVE_SOURCE_KEY = 'pt.prototype.shell.market-active-source';
export const PROTOTYPE_MARKET_SOURCES_CHANGED = 'pt:prototype-market-sources-changed';
const SOURCES_CHANGED = PROTOTYPE_MARKET_SOURCES_CHANGED;

function loadInstalled(): InstalledMap {
  try {
    return JSON.parse(localStorage.getItem(HOST_STORAGE_KEY) ?? '{}') as InstalledMap;
  } catch {
    return {};
  }
}

export function loadPrototypeCustomSources(): MarketSource[] {
  try {
    const raw = JSON.parse(localStorage.getItem(SOURCES_STORAGE_KEY) ?? '[]') as MarketSource[];
    return Array.isArray(raw) ? raw.filter((s) => s && s.id && s.url && s.logo) : [];
  } catch {
    return [];
  }
}

export function removePrototypeCustomSource(id: string): MarketSource[] {
  const next = loadPrototypeCustomSources().filter((source) => source.id !== id);
  try {
    localStorage.setItem(SOURCES_STORAGE_KEY, JSON.stringify(next));
    window.dispatchEvent(new Event(PROTOTYPE_MARKET_SOURCES_CHANGED));
  } catch {
    // Storage unavailable: the in-memory list still updates for this session.
  }
  return next;
}

export function addPrototypeCustomSource(name: string, rawUrl: string): MarketSource {
  const url = new URL(rawUrl);
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Unsupported source protocol');
  const normalizedUrl = url.toString().replace(/\/+$/, '');
  const id = `custom-${url.hostname.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-${Date.now().toString(36)}`;
  const source: MarketSource = {
    id,
    name: name.trim() || url.hostname,
    url: normalizedUrl,
    kind: 'custom',
    trusted: false,
    logo: customSourceLogo(name || url.hostname),
  };
  try {
    localStorage.setItem(SOURCES_STORAGE_KEY, JSON.stringify([...loadPrototypeCustomSources(), source]));
    localStorage.setItem(ACTIVE_SOURCE_KEY, id);
    window.dispatchEvent(new Event(PROTOTYPE_MARKET_SOURCES_CHANGED));
  } catch {
    // Storage unavailable: callers still receive the in-memory source.
  }
  return source;
}

const APP_META: Record<string, { name: string; version: string }> = {
  'peers.hello': { name: 'Hello', version: '0.1.0' },
  'peers.note': { name: 'Note 笔记', version: '0.1.0' },
  'peers.web-search': { name: '网页搜索', version: '0.2.1' },
  'peers.files': { name: '文件柜', version: '0.3.2' },
  'peers.calendar': { name: '日程', version: '0.2.0' },
  'peers.translate': { name: '翻译', version: '0.1.7' },
  'community.pomodoro': { name: '番茄钟', version: '1.3.0' },
  'community.remote-cli': { name: 'Remote CLI', version: '0.1.3' },
};

/**
 * Prototype Chinese copy — the confirmed strings of the promoted surface.
 * The composite itself only ships English fallbacks; hosts own their locale.
 */
const MARKET_ZH_COPY: Partial<Record<PluginMarketCopyKey, string>> = {
  'market.backApps': '返回插件',
  'market.about.label': '关于插件市场',
  'market.about.title': '关于{name}',
  'market.about.proxy': '网络经 Host Proxy · 安装由 Host 执行',
  'market.source.switch': '切换插件源',
  'market.source.addMenu': '新增插件源',
  'market.source.addTitle': '新增插件源',
  'market.source.addDesc': '添加符合规范的 Git 源，目录经 Host Proxy 拉取并校验。',
  'market.source.addNameLabel': '源名称（可选）',
  'market.source.addNamePlaceholder': '例如：我的团队源',
  'market.source.addUrlLabel': 'Git 仓库地址',
  'market.source.addUrlPlaceholder': 'https://github.com/owner/plugins',
  'market.source.addInvalid': '请输入合法的 http(s) 源地址，例如 https://github.com/owner/plugins',
  'market.source.addNote':
    '原型仅校验地址并返回示例目录；真实实现由 Host 的 plugin_sources 经代理拉取并校验 apps/ 目录与产物完整性。',
  'market.source.addCancel': '取消',
  'market.source.addConfirm': '添加',
  'market.search.expand': '搜索插件',
  'market.search.aria': '搜索插件',
  'market.kind.aria': '插件类型，可横向滚动',
  'market.kind.tabsAria': '插件类型',
  'market.kind.applet': '应用',
  'market.kind.agent': 'Agent 插件',
  'market.kind.soon': '即将',
  'apps.kindAria': '已安装插件类型',
  'apps.scopeApplet': '应用',
  'apps.scopeAgent': 'Agent',
  'apps.add': '添加插件',
  'apps.addAria': '添加插件',
  'apps.emptyAppletTitle': '还没有安装应用插件',
  'apps.emptyAppletDesc': '从插件市场添加应用，安装后会以图标出现在这里，点击即可打开使用。',
  'apps.emptyAgentTitle': '还没有安装 Agent 插件',
  'apps.emptyAgentDesc': '技能、MCP、知识包与工作区等 Agent 能力，从插件市场的 Agent 分类植入后在这里查看。',
  'apps.browseMarket': '浏览插件市场',
  'apps.browseAgent': '浏览 Agent 插件',
  'apps.launchScrollAria': '已安装插件，可横向滚动；长按图标可拖动排序',
  'apps.openAria': '打开 {name}',
  'apps.agentAria': '前往 Agent 装配 {name}',
  'apps.removeAria': '卸载 {name}',
  'apps.officialTitle': '官方源认证',
  'apps.installedFallbackTagline': '已安装插件',
  'apps.uninstall.title': '卸载「{name}」？',
  'apps.uninstall.fallbackTitle': '卸载插件',
  'apps.uninstall.cancel': '取消',
  'apps.uninstall.confirm': '确认卸载',
  'apps.uninstall.desc': '{target}将从「我的插件」移除，卸载后需要重新安装才能使用。',
  'apps.uninstall.kindApp': '该应用插件',
  'apps.uninstall.kindAgent': '该 Agent 插件',
  'apps.uninstall.dataAria': '卸载后是否保留数据',
  'apps.uninstall.keepTitle': '保留本地数据',
  'apps.uninstall.keepDesc': '配置、计数等保留，重新安装后可恢复。',
  'apps.uninstall.deleteTitle': '同时删除数据',
  'apps.uninstall.deleteDesc': '清除该插件的全部本地数据，删除后不可恢复。',
  'market.retry': '重试',
  'market.errorTitle': '无法通过代理加载插件源',
  'market.errorDesc': 'Host Proxy 暂时不可达或源被拒绝。请检查网络与源授权后重试；市场不会直连源地址。',
  'market.loadingAria': '正在通过代理加载目录',
  'market.emptyTitle': '没有匹配的插件',
  'market.emptyAppletDesc': '换个关键词，或清空搜索查看全部应用。',
  'market.emptyAgentDesc': '换个关键词，或清空搜索查看全部 Agent 插件。',
  'market.clearSearch': '清空搜索',
  'market.countApplet': '{count} 个应用',
  'market.countAgent': '{count} 个 Agent 插件',
  'market.countInstalledApplet': ' · 已安装 {installed}',
  'market.countInstalledAgent': ' · 已植入 {installed}',
  'market.officialTitle': '官方源认证',
  'market.compAria': 'Agent 插件组成',
  'market.comp.skill': '技能',
  'market.comp.mcp': 'MCP',
  'market.comp.knowledge': '知识',
  'market.comp.workspace': '配置',
  'market.installedAgent': '已植入',
  'market.open': '打开',
  'market.install': '安装',
  'market.implant': '植入',
  'market.installing': '正在安装',
  'market.implanting': '正在植入',
  'market.uninstallAria': '卸载 {name}',
  'market.removeAria': '移除 {name}',
  'market.infoAria': '查看 {name} 的摘要与技术信息',
  'market.infoTitle': '摘要与技术信息',
  'market.detail.composition': '插件组成',
  'market.detail.requirements': '系统要求',
  'market.detail.steps': '安装过程',
  'market.detail.network': '网络',
  'market.detail.security': '安全与权限',
  'market.net.required': '需要联网',
  'market.net.offline': '可离线',
  'market.confirm.installTitle': '安装 {name}',
  'market.confirm.implantTitle': '植入 {name}',
  'market.confirm.cancel': '取消',
  'market.confirm.acceptInstall': '确认安装',
  'market.confirm.acceptImplant': '确认植入',
  'market.confirm.componentsTitle': '将注册以下组件：',
  'market.confirm.permissionsAgent': '该 Agent 插件将获得以下能力：',
  'market.confirm.permissionsApp': '该应用将获得以下能力：',
  'market.confirm.note':
    '原型使用模拟数据与安装/植入过程；落地后此处由 Host Gateway 按 manifest 实际授权，MCP / 网络 / 脚本等高风险组件会逐项确认。',
  'market.toast.installed': '已安装 {name}',
  'market.toast.implanted': '已植入 {name}',
  'market.toast.installFailed': '{verb}失败，请重试',
  'apprun.back': '返回插件',
  'apprun.fullscreenEnter': '桌面内全屏（保留一级菜单）',
  'apprun.fullscreenExit': '退出桌面内全屏',
  'apprun.fullscreenAria': '桌面内全屏（保留一级菜单）',
  'apprun.pin': 'Pin 到一级菜单栏',
  'apprun.unpin': '取消固定到一级菜单栏',
  'apprun.pinAria': 'Pin 到一级菜单栏',
  'apprun.innerExitAria': '退出内全屏',
  'apprun.systemFsEnter': '进入系统全屏',
  'apprun.systemFsExit': '退出系统全屏',
  'apprun.close': '关闭',
  'apprun.title': '应用运行占位',
  'apprun.desc':
    '真实落地后此处由 Lynx 运行时加载对应 applet bundle；这里用一个计数与本地存储证明「安装 → 打开 → 交互 → 持久化」链路成立。',
  'apprun.count': '点我计数：{count}',
  'apprun.foot': '{id}',
};

const marketT = createPluginMarketTranslate(MARKET_ZH_COPY);

// Fallback brand action color for the standalone harness (no host skin).
const PINE = '#2f6a50';

function mixColor(color: string, percent: number, target: string): string {
  return `color-mix(in srgb, ${color} ${percent}%, ${target})`;
}

/**
 * Theme bridge: reads the host skin's RESOLVED tokens from a probe inside the
 * `.sk-theme` subtree and forwards concrete --pt-* values to the UIProvider
 * overlay host. Unchanged from the promoted prototype.
 */
function useHostThemeBridge(skinId?: string, theme?: 'light' | 'dark') {
  const probeRef = useRef<HTMLDivElement | null>(null);
  const [bridge, setBridge] = useState<CSSProperties>({ height: '100%' });

  useLayoutEffect(() => {
    const el = probeRef.current;
    if (!el) return;
    const cs = getComputedStyle(el);
    const get = (name: string) => cs.getPropertyValue(name).trim();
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
      '--pt-borderStrong': mixColor(accent, 45, 'transparent'),
      '--pt-focus-ring': get('--sk-focus-ring') || mixColor(accent, 34, 'transparent'),
      '--pt-focus': accent,
      '--pt-danger': danger,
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

/** Single source of truth for installed plugins, persisted to localStorage. */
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

/** Split installed ids into direct-launch applets vs Agent bundles. */
function resolveInstalled(installed: InstalledMap, sources: readonly MarketSource[]): {
  apps: ResolvedInstalled[];
  agents: ResolvedInstalled[];
} {
  const entries: ResolvedInstalled[] = Object.keys(installed).map((id) => ({
    id,
    plugin: findPluginById(id, sources),
  }));
  return {
    apps: entries.filter((entry) => (entry.plugin?.category ?? 'applet') === 'applet'),
    agents: entries.filter((entry) => entry.plugin?.category === 'agent'),
  };
}

/** Display model for an installed launcher card, tolerant of catalog drift. */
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
    tagline: MARKET_ZH_COPY['apps.installedFallbackTagline'] ?? '已安装插件',
    mark: { label: (name.trim().charAt(0) || 'A').toUpperCase(), hue: 152 },
    official: false,
    version: meta?.version ?? version,
  };
}

type InstalledKindTab = 'applet' | 'agent';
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

/** Remove every prototype data key owned by one plugin. */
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

/** Enumerate persisted demo counters for all market apps. */
function loadAppCounts(): Record<string, number> {
  const counts: Record<string, number> = {};
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith('pt.prototype.market-app.') || !key.endsWith('.count')) continue;
      const id = key.slice('pt.prototype.market-app.'.length, -'.count'.length);
      const value = Number(localStorage.getItem(key));
      if (Number.isFinite(value)) counts[id] = value;
    }
  } catch {
    /* ignore */
  }
  return counts;
}

function useAppCounts() {
  const [counts, setCounts] = useState<Record<string, number>>(loadAppCounts);
  const increment = useCallback((id: string) => {
    const key = `pt.prototype.market-app.${id}.count`;
    setCounts((prev) => {
      const next = (prev[id] ?? 0) + 1;
      try { localStorage.setItem(key, String(next)); } catch { /* ignore */ }
      return { ...prev, [id]: next };
    });
  }, []);
  return { counts, increment };
}

/**
 * Assemble the full composite model + intents from prototype seed/storage.
 * This is the only place the prototype touches catalog/storage/rail state.
 */
function usePrototypeMarketAdapter(onOpenAgent?: () => void, onAddSourceInSettings?: () => void) {
  const { installed, install, uninstall } = useInstalledPlugins();
  const { counts, increment: incrementCount } = useAppCounts();
  const railPins = useRailPins();

  const [customSources, setCustomSources] = useState<MarketSource[]>(loadPrototypeCustomSources);
  const [activeSourceId, setActiveSourceId] = useState<string>(
    () => localStorage.getItem(ACTIVE_SOURCE_KEY) || DEFAULT_SOURCES[0].id,
  );
  const [catalogSourceId, setCatalogSourceId] = useState(activeSourceId);
  const [catalogStatus, setCatalogStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [catalogPlugins, setCatalogPlugins] = useState<MarketPlugin[]>([]);
  const [loadTick, setLoadTick] = useState(0);
  const [orderMap, setOrderMap] = useState<LauncherOrderMap>(loadLauncherOrder);
  const [openRequest, setOpenRequest] = useState<{ id: string; nonce: number } | null>(null);

  useEffect(() => {
    const refreshSources = () => {
      setCustomSources(loadPrototypeCustomSources());
      const nextId = localStorage.getItem(ACTIVE_SOURCE_KEY) || DEFAULT_SOURCES[0].id;
      setActiveSourceId(nextId);
      setCatalogSourceId(nextId);
    };
    window.addEventListener(SOURCES_CHANGED, refreshSources);
    return () => window.removeEventListener(SOURCES_CHANGED, refreshSources);
  }, []);

  useEffect(() => {
    try { localStorage.setItem(ACTIVE_SOURCE_KEY, activeSourceId); } catch { /* ignore */ }
  }, [activeSourceId]);

  useEffect(() => {
    try { localStorage.setItem(LAUNCHER_ORDER_KEY, JSON.stringify(orderMap)); } catch { /* ignore */ }
  }, [orderMap]);

  // A pinned rail icon asks the mounted pane to open that app directly.
  useEffect(() => subscribeOpenRailPin((id) => setOpenRequest({ id, nonce: Date.now() })), []);

  const sources = useMemo<MarketSourceOption[]>(
    () => [...DEFAULT_SOURCES, ...customSources],
    [customSources],
  );

  // Effective source for catalog fetch (falls back when a custom source was
  // removed from Settings while the pane is mounted).
  const effectiveSourceId = sources.some((s) => s.id === catalogSourceId)
    ? catalogSourceId
    : sources[0]?.id ?? DEFAULT_SOURCES[0].id;

  // Mock Host Proxy catalog fetch (320ms latency preserved from the bridge).
  useEffect(() => {
    let cancelled = false;
    setCatalogStatus('loading');
    const timer = window.setTimeout(() => {
      try {
        const data = catalogForSource(effectiveSourceId);
        if (!cancelled) {
          setCatalogPlugins(data);
          setCatalogStatus('ready');
        }
      } catch {
        if (!cancelled) setCatalogStatus('error');
      }
    }, 320);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [effectiveSourceId, loadTick]);

  // Resolve + order installed launcher cards per kind.
  const launcher = useMemo(() => {
    const allSources = [...DEFAULT_SOURCES, ...customSources];
    const { apps, agents } = resolveInstalled(installed, allSources);
    const build = (entries: ResolvedInstalled[], kind: InstalledKindTab) => {
      const byId = new Map(entries.map((entry) => [entry.id, entry]));
      const saved = orderMap[kind] ?? [];
      const ordered: ResolvedInstalled[] = [];
      const seen = new Set<string>();
      for (const id of saved) {
        const entry = byId.get(id);
        if (entry && !seen.has(id)) { ordered.push(entry); seen.add(id); }
      }
      for (const entry of entries) {
        if (!seen.has(entry.id)) ordered.push(entry);
      }
      return ordered.map((entry) => {
        const version = installed[entry.id]?.version ?? APP_META[entry.id]?.version ?? '0.0.0';
        return { ...installedCardModel(entry, version), category: entry.plugin?.category ?? ('applet' as const) };
      });
    };
    return { applets: build(apps, 'applet'), agents: build(agents, 'agent') };
  }, [installed, customSources, orderMap]);

  const pinnedIds = useMemo(() => new Set(railPins.map((p) => p.id)), [railPins]);
  const appRuntime = useMemo<PluginMarketModel['appRuntime']>(() => {
    const ids = new Set<string>([
      ...Object.keys(installed),
      ...Object.keys(counts),
      ...railPins.map((p) => p.id),
    ]);
    const map: NonNullable<PluginMarketModel['appRuntime']> = {};
    ids.forEach((id) => {
      map[id] = { count: counts[id] ?? 0, pinned: pinnedIds.has(id) };
    });
    return map;
  }, [installed, counts, railPins, pinnedIds]);

  const model: PluginMarketModel = useMemo(() => ({
    spec: {
      name: MARKET_SPEC.name,
      version: MARKET_SPEC.version,
      author: MARKET_SPEC.author,
      tagline: MARKET_SPEC.tagline,
      searchPlaceholder: MARKET_SPEC.searchPlaceholder,
    },
    sources,
    defaultSourceId: localStorage.getItem(ACTIVE_SOURCE_KEY) || DEFAULT_SOURCES[0].id,
    activeSourceId,
    catalog: { status: catalogStatus, plugins: catalogPlugins as MarketPluginRow[] },
    installed,
    launcher,
    appRuntime,
    openRequest,
  }), [sources, activeSourceId, catalogStatus, catalogPlugins, installed, launcher, appRuntime, openRequest]);

  const intents: PluginMarketIntents = useMemo(() => ({
    onOpenAgentHome: onOpenAgent,
    onSourceChange: (id) => {
      setActiveSourceId(id);
      setCatalogSourceId(id);
    },
    onRetryCatalog: () => setLoadTick((tick) => tick + 1),
    onInstall: (plugin) => install(plugin as MarketPlugin),
    onUninstall: (id, { deleteData: removeData }) => {
      uninstall(id);
      if (removeData) clearPluginData(id);
    },
    onAddSource: (name, rawUrl) => {
      try {
        const source = addPrototypeCustomSource(name, rawUrl);
        return { ok: true as const, source: source as MarketSourceOption };
      } catch {
        return { ok: false as const };
      }
    },
    onAddSourceInSettings,
    onReorderLauncher: (kind, activeId, overId) => {
      setOrderMap((prev) => {
        const base = prev[kind] && prev[kind]!.length
          ? prev[kind]!
          : [...launcher[kind === 'applet' ? 'applets' : 'agents'].map((entry) => entry.id)];
        const from = base.indexOf(activeId);
        const to = base.indexOf(overId);
        if (from < 0 || to < 0) return prev;
        const next = [...base];
        const [moved] = next.splice(from, 1);
        next.splice(to, 0, moved);
        return { ...prev, [kind]: next };
      });
    },
    onIncrementAppCount: incrementCount,
    onTogglePin: (pin) => toggleRailPin(pin),
  }), [onOpenAgent, onAddSourceInSettings, install, uninstall, incrementCount, launcher]);

  return { model, intents, t: marketT };
}

/** Source creation dialog mounted by the prototype's existing plugin settings. */
export function PluginSourceAddDialog({ onDismiss }: { onDismiss: () => void }) {
  return (
    <AddSourceDialog
      t={marketT}
      onDismiss={onDismiss}
      onSubmit={(name, url) => {
        try {
          addPrototypeCustomSource(name, url);
          return { ok: true as const };
        } catch {
          return { ok: false as const };
        }
      }}
    />
  );
}

/**
 * Opened applet runtime surface compat export. Canonical entry is MarketPane;
 * retained for module/tooling compatibility.
 */
export function MarketAppSurface({ id, installed, onBack }: {
  id: string;
  installed: InstalledMap;
  onBack: () => void;
}) {
  const { counts, increment } = useAppCounts();
  const railPins = useRailPins();
  const pinned = railPins.some((p) => p.id === id);
  const sources = [...DEFAULT_SOURCES, ...loadPrototypeCustomSources()];
  const plugin = findPluginById(id, sources);
  const version = installed[id]?.version ?? APP_META[id]?.version ?? '0.0.0';
  const card = installedCardModel({ id, plugin }, version);
  return (
    <UIProvider>
      <AppRunView
        meta={{ id, name: card.name, version: card.version, mark: card.mark, category: (plugin?.category ?? 'applet') as 'applet' | 'agent' }}
        runtime={{ count: counts[id] ?? 0, pinned }}
        t={marketT}
        onBack={onBack}
        onIncrementCount={increment}
        onTogglePin={(pin) => toggleRailPin(pin)}
        onSystemFullscreenChange={(active) => {
          // Prototype demo of the system-fullscreen tier via the Browser
          // Fullscreen API. The Desktop host overrides this with Tauri.
          try {
            if (active) void document.documentElement.requestFullscreen?.();
            else if (document.fullscreenElement) void document.exitFullscreen?.();
          } catch {
            // Fullscreen unavailable (embedded preview); the local tier still works.
          }
        }}
      />
    </UIProvider>
  );
}

/**
 * Framework-provided applet that ships with the prototype host (rather than
 * being installed from a catalog). It appears in the AppsHome launcher and,
 * when opened, the host renders its real runtime via `renderAppRuntime`.
 */
export interface InjectedAppletSeed {
  id: string;
  name: string;
  version: string;
  tagline?: string;
  /** One-letter glyph when no brand mark is supplied. */
  glyph?: string;
  hue?: number;
}

export type AppRuntimeRenderer = (meta: {
  id: string;
  name: string;
  version: string;
}) => ReactNode;

/**
 * Root pane for the North Star desktop host "应用" rail entry.
 *
 * Compatibility signature kept identical to the promoted prototype:
 * skinId/theme drive the token bridge; onOpenAgent routes Agent tiles to the
 * host Agent surface; onAddSourceInSettings delegates source creation to
 * Settings when supplied.
 */
export function MarketPane({
  skinId,
  theme = 'light',
  onOpenAgent,
  onAddSourceInSettings,
  injectedApplets = [],
  renderAppRuntime,
}: {
  skinId?: string;
  theme?: 'light' | 'dark';
  onOpenAgent?: () => void;
  onAddSourceInSettings?: () => void;
  injectedApplets?: InjectedAppletSeed[];
  renderAppRuntime?: AppRuntimeRenderer;
}) {
  const { model, intents, t } = usePrototypeMarketAdapter(onOpenAgent, onAddSourceInSettings);
  const { probeRef, bridge } = useHostThemeBridge(skinId, theme);
  const [overlayContainer] = useState<HTMLElement | null>(
    () => (typeof document === 'undefined' ? null : document.body),
  );

  // Merge host-injected applets into the launcher without touching the
  // persisted install state or catalog model.
  const mergedModel = useMemo(() => {
    if (injectedApplets.length === 0) return model;
    const existing = new Set(model.launcher.applets.map((card) => card.id));
    const cards = injectedApplets
      .filter((seed) => !existing.has(seed.id))
      .map((seed) => ({
        id: seed.id,
        name: seed.name,
        tagline: seed.tagline ?? MARKET_ZH_COPY['apps.installedFallbackTagline'] ?? '已安装插件',
        mark: { label: seed.glyph ?? (seed.name.trim().charAt(0).toUpperCase() || 'A'), hue: seed.hue ?? 152 },
        official: true,
        version: seed.version,
        category: 'applet' as const,
      }));
    if (cards.length === 0) return model;
    return {
      ...model,
      launcher: {
        ...model.launcher,
        applets: [...cards, ...model.launcher.applets],
      },
    };
  }, [model, injectedApplets]);

  const provider = (children: ReactNode) => (
    <div ref={probeRef} style={{ display: 'contents' }}>
      <UIProvider theme={theme} style={bridge} overlayContainer={overlayContainer}>
        {children}
      </UIProvider>
    </div>
  );

  return provider(
    <PluginMarketSurface
      model={mergedModel}
      intents={intents}
      t={t}
      renderAppRuntime={renderAppRuntime}
    />,
  );
}

/**
 * Legacy market-host inner compatibility export. The composite owns the
 * chrome/content split now; this keeps the historical named export available
 * as a market-view adapter for tooling that still references it.
 */
export function MarketHostInner(props: {
  onBack?: () => void;
  onOpenApp?: (id: string) => void;
  installed?: InstalledMap;
  onInstall?: (plugin: MarketPlugin) => void;
  onUninstall?: (id: string) => void;
  onAddSourceInSettings?: () => void;
}) {
  const { model, intents, t } = usePrototypeMarketAdapter();
  const adaptedIntents: PluginMarketIntents = {
    ...intents,
    onBackToApps: props.onBack,
    onOpenApp: props.onOpenApp,
    onInstall: props.onInstall ? ((plugin: MarketPluginRow) => props.onInstall?.(plugin as MarketPlugin)) : intents.onInstall,
    onUninstall: props.onUninstall ? ((id: string) => props.onUninstall?.(id)) : intents.onUninstall,
    onAddSourceInSettings: props.onAddSourceInSettings ?? intents.onAddSourceInSettings,
  };
  const adaptedModel: PluginMarketModel = props.installed ? { ...model, installed: props.installed } : model;
  return <PluginMarketSurface model={adaptedModel} intents={adaptedIntents} t={t} initialView="market" />;
}
