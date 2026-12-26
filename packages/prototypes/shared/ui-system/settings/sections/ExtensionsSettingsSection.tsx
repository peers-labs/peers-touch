/**
 * Extensions settings for the North Star desktop prototype.
 *
 * The information architecture mirrors the production Advanced → Extensions
 * surface: rail entry switch first, then plugin sources, installed store,
 * default store, and the grouped installed-extension inventory. All controls
 * compose @peers-touch/ui; this file only owns prototype sample data and
 * settings-specific composition.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AppWindow,
  Blocks,
  Bot,
  ChevronLeft,
  ChevronRight,
  Plug,
  Plus,
  Search,
  Sparkles,
  Store,
  Trash2,
  Users,
  X,
  type LucideIcon,
} from 'lucide-react';
import {
  Alert,
  Avatar,
  Button,
  Field,
  ListRow,
  ListSection,
  Popover,
  Select,
  Switch,
  Tag,
  TextField,
} from '@peers-touch/ui';
import {
  PROTOTYPE_MARKET_SOURCES_CHANGED,
  addPrototypeCustomSource,
  loadPrototypeCustomSources,
  removePrototypeCustomSource,
} from '../../../../desktop/features/plugin-market/src/MarketSurface';
import { DEFAULT_SOURCES, type MarketSource } from '../../../../desktop/features/plugin-market/src/catalog';
import { usePrefs } from '../../prefs';
import { pluginEntryPref, usePluginEntryPref } from '../../extensibility/plugin-entry-pref';
import '../settings.css';

const PAGE_SIZE = 5;

type Locale = 'zh-CN' | 'en';
type ExtensionKind = 'storefront' | 'applet' | 'agent' | 'skill' | 'mcp';
type ExtensionState = 'enabled' | 'disabled' | 'installed';

interface UsageConsumer {
  agentId: string;
  agentName: string;
  /** Binding surface this capability occupies in the agent profile. */
  binding: 'agent' | 'skill' | 'mcp';
}

interface ExtensionRecord {
  id: string;
  name: string;
  version: string;
  kind: Exclude<ExtensionKind, 'storefront'>;
  state: ExtensionState;
  /**
   * A storefront is an app with the market capability, not a separate user
   * facing category. It stays inside the App group and only carries a marker.
   */
  market?: boolean;
  usedBy?: readonly UsageConsumer[];
}

const EXTENSION_RECORDS: ExtensionRecord[] = [
  { id: 'peers.storefront', name: 'Peers Plugin Store', version: '0.4.0', kind: 'applet', state: 'enabled', market: true },
  { id: 'peers.dashboard', name: 'Dashboard 控制台', version: '0.1.0', kind: 'applet', state: 'enabled' },
  { id: 'peers.hello', name: 'Hello', version: '0.1.0', kind: 'applet', state: 'enabled' },
  { id: 'peers.note', name: 'Note 笔记', version: '0.1.0', kind: 'applet', state: 'enabled' },
  { id: 'peers.atelier', name: 'Atelier 工作台', version: '0.4.0', kind: 'applet', state: 'enabled' },
  { id: 'peers.web-search', name: '网页搜索', version: '0.2.1', kind: 'applet', state: 'enabled' },
  { id: 'peers.files', name: '文件柜', version: '0.3.2', kind: 'applet', state: 'disabled' },
  { id: 'peers.calendar', name: '日程', version: '0.2.0', kind: 'applet', state: 'installed' },
  { id: 'peers.translate', name: '翻译', version: '0.1.7', kind: 'applet', state: 'enabled' },
  { id: 'community.pomodoro', name: '番茄钟', version: '1.3.0', kind: 'applet', state: 'enabled' },
  { id: 'research.copilot', name: 'Research Copilot', version: '0.3.1', kind: 'agent', state: 'enabled' },
  { id: 'browser.automation', name: 'Browser Automation', version: '0.2.4', kind: 'agent', state: 'disabled' },
  { id: 'knowledge.curator', name: 'Knowledge Curator', version: '0.1.9', kind: 'agent', state: 'enabled' },
  { id: 'skill.meeting-notes', name: 'Meeting Notes', version: '1.0.2', kind: 'skill', state: 'enabled' },
  { id: 'skill.code-review', name: 'Code Review', version: '0.8.4', kind: 'skill', state: 'enabled' },
  { id: 'skill.translation', name: 'Translation Pack', version: '2.1.0', kind: 'skill', state: 'installed' },
  { id: 'mcp.filesystem', name: 'Filesystem MCP', version: '0.5.1', kind: 'mcp', state: 'enabled' },
  { id: 'mcp.browser', name: 'Browser MCP', version: '0.4.7', kind: 'mcp', state: 'disabled' },
];

const GROUP_ORDER: Exclude<ExtensionKind, 'storefront'>[] = ['applet', 'agent', 'skill', 'mcp'];

// Deterministic prototype usage graph: one capability can be bound to many
// agents. Agent ids match the seed agents in agent/agent-data.ts and the
// capability ids match their profile bindings, so a jump lands on a row that
// really exists. Only enabled skill/MCP capabilities are modeled here; the
// separate "Agent 插件" type has no per-agent binding group in the profile yet.
const AGENT_USAGE: Record<string, readonly UsageConsumer[]> = {
  'skill.meeting-notes': [
    { agentId: 'agent-assistant', agentName: '小派', binding: 'skill' },
    { agentId: 'agent-archivist', agentName: 'archivist', binding: 'skill' },
  ],
  'skill.code-review': [
    { agentId: 'agent-reviewer', agentName: 'review-bot', binding: 'skill' },
    { agentId: 'agent-dogfood', agentName: 'workspace-runner', binding: 'skill' },
  ],
  'mcp.filesystem': [
    { agentId: 'agent-dogfood', agentName: 'workspace-runner', binding: 'mcp' },
    { agentId: 'agent-archivist', agentName: 'archivist', binding: 'mcp' },
    { agentId: 'agent-reviewer', agentName: 'review-bot', binding: 'mcp' },
  ],
};

const GROUP_ICONS: Record<ExtensionKind, LucideIcon> = {
  storefront: Store,
  applet: AppWindow,
  agent: Bot,
  skill: Sparkles,
  mcp: Plug,
};

const COPY = {
  'zh-CN': {
    entrySectionTitle: '扩展入口',
    entrySectionSubtitle: '控制左侧导航中的插件/商店入口。',
    entryTitle: '打开插件入口',
    entryDesc: '关闭后，下方插件源、商店和已安装扩展仅保留可见结构但不可操作。',
    disabledHint: '先打开插件入口，才能管理 Plugin sources、Installed Store 和已安装扩展。',
    sourcesTitle: 'Plugin sources',
    sourcesSubtitle: '管理官方、社区和本地插件源；新增源与插件商店复用同一套原型数据。',
    addSource: '添加插件源',
    addSourceSubmit: '添加源',
    sourceName: '源名称',
    sourceNamePlaceholder: '例如：我的团队源',
    sourceLocator: 'Git 仓库地址',
    sourceLocatorPlaceholder: 'https://github.com/owner/plugins',
    sourceInvalid: '请输入合法的 http(s) 源地址，例如 https://github.com/owner/plugins',
    removeSource: '移除',
    cancelSource: '取消',
    official: '官方',
    community: '社区',
    custom: '自定义',
    trusted: '可信',
    installedStoreTitle: 'Installed Store',
    installedStoreSubtitle: '已安装的商店插件；它是左侧插件入口打开的目标。',
    openStore: '打开商店',
    marketBadge: '商店',
    defaultStoreTitle: '默认插件商店',
    defaultStoreDesc: '存在多个商店时，左侧入口默认打开这里选择的商店。',
    defaultStoreRowLabel: '启动插件入口时',
    installedTitle: '已安装扩展',
    installedSubtitle: '原型示例数据；按扩展类型分组，组内超过 5 项时分页。',
    enabled: '已启用',
    disabled: '已停用',
    installed: '已安装',
    groupLabels: {
      storefront: '商店',
      applet: '应用',
      agent: 'Agent 插件',
      skill: '技能包',
      mcp: 'MCP 服务',
    } as Record<ExtensionKind, string>,
    previous: '上一页',
    next: '下一页',
    usedByTitle: '正在使用的 Agent',
    usedByHint: '选择 Agent，跳转到它的扩展配置',
    usedByCount: '{count} 个 Agent',
    bindingLabels: { agent: 'Agent 插件', skill: '技能', mcp: 'MCP' } as Record<UsageConsumer['binding'], string>,
    configure: '配置',
    searchPlaceholder: '搜索已安装扩展',
    searchLabel: '搜索已安装扩展',
    searchExpand: '搜索扩展',
    noResults: '没有匹配的扩展',
  },
  en: {
    entrySectionTitle: 'Extension entry',
    entrySectionSubtitle: 'Control the plugin/store entry in the left rail.',
    entryTitle: 'Open plugin entry',
    entryDesc: 'When off, plugin sources, stores, and installed extensions remain visible but are not operable.',
    disabledHint: 'Open the plugin entry to manage Plugin sources, Installed Store, and installed extensions.',
    sourcesTitle: 'Plugin sources',
    sourcesSubtitle: 'Manage official, community, and local sources; source and market views share one prototype store.',
    addSource: 'Add plugin source',
    addSourceSubmit: 'Add source',
    sourceName: 'Source name',
    sourceNamePlaceholder: 'e.g. Team sources',
    sourceLocator: 'Git repository URL',
    sourceLocatorPlaceholder: 'https://github.com/owner/plugins',
    sourceInvalid: 'Enter a valid http(s) source URL, e.g. https://github.com/owner/plugins',
    removeSource: 'Remove',
    cancelSource: 'Cancel',
    official: 'Official',
    community: 'Community',
    custom: 'Custom',
    trusted: 'Trusted',
    installedStoreTitle: 'Installed Store',
    installedStoreSubtitle: 'The installed store plugin opened by the left-rail plugin entry.',
    openStore: 'Open store',
    marketBadge: 'Store',
    defaultStoreTitle: 'Default plugin store',
    defaultStoreDesc: 'When multiple stores exist, the left-rail entry opens this store by default.',
    defaultStoreRowLabel: 'When opening the plugin entry',
    installedTitle: 'Installed extensions',
    installedSubtitle: 'Prototype sample data grouped by extension type. Groups paginate after five items.',
    enabled: 'Enabled',
    disabled: 'Disabled',
    installed: 'Installed',
    groupLabels: {
      storefront: 'Stores',
      applet: 'Applets',
      agent: 'Agent plugins',
      skill: 'Skill packs',
      mcp: 'MCP services',
    } as Record<ExtensionKind, string>,
    previous: 'Previous',
    next: 'Next',
    usedByTitle: 'Agents using this',
    usedByHint: 'Choose an agent to open its extension settings',
    usedByCount: '{count} agents',
    bindingLabels: { agent: 'Agent plugin', skill: 'Skill', mcp: 'MCP' } as Record<UsageConsumer['binding'], string>,
    configure: 'Configure',
    searchPlaceholder: 'Search installed extensions',
    searchLabel: 'Search installed extensions',
    searchExpand: 'Search extensions',
    noResults: 'No matching extensions',
  },
} as const;

function SourceMark({ source }: { source: MarketSource }) {
  return (
    <Avatar
      size={30}
      radius={8}
      name={source.logo.label}
      aria-label={source.name}
      style={{
        color: '#fff',
        background: `linear-gradient(135deg, hsl(${source.logo.hue} 38% 44%), hsl(${source.logo.hue} 32% 31%))`,
      }}
    />
  );
}

function stateTone(state: ExtensionState): 'success' | 'warning' | 'neutral' {
  if (state === 'enabled') return 'success';
  if (state === 'disabled') return 'warning';
  return 'neutral';
}

function UsageStateTag({ record, copy, onOpenAgentConfig }: {
  record: ExtensionRecord;
  copy: typeof COPY[Locale];
  onOpenAgentConfig?: (agentId: string, capabilityId?: string) => void;
}) {
  const consumers = record.usedBy ?? [];
  const [open, setOpen] = useState(false);
  const closeTimer = useRef<number | null>(null);
  const cancelClose = () => {
    if (closeTimer.current !== null) window.clearTimeout(closeTimer.current);
    closeTimer.current = null;
  };
  const scheduleClose = () => {
    cancelClose();
    closeTimer.current = window.setTimeout(() => setOpen(false), 140);
  };
  if (consumers.length === 0) {
    return (
      <Tag tone={stateTone(record.state)} data-extension-state={record.state}>
        {copy[record.state]}
      </Tag>
    );
  }

  const countLabel = copy.usedByCount.replace('{count}', String(consumers.length));

  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      placement="left"
      density="compact"
      label={copy.usedByTitle}
      content={(
        <div
          className="sk-usage-card"
          data-usage-card={record.id}
          onMouseEnter={cancelClose}
          onMouseLeave={scheduleClose}
          onFocusCapture={cancelClose}
          onBlurCapture={scheduleClose}
        >
          <div className="sk-usage-card-head">
            <span className="sk-usage-card-title">{copy.usedByTitle}</span>
            <span className="sk-usage-card-count">{countLabel}</span>
          </div>
          <p className="sk-usage-card-hint">{copy.usedByHint}</p>
          {consumers.map((agent) => (
            <button
              key={agent.agentId}
              type="button"
              className="sk-usage-agent"
              data-usage-agent={agent.agentId}
              onClick={() => {
                setOpen(false);
                onOpenAgentConfig?.(agent.agentId, record.id);
              }}
            >
              <span className="sk-usage-agent-avatar" aria-hidden="true">{agent.agentName.slice(0, 1).toUpperCase()}</span>
              <span className="sk-usage-agent-meta">
                <span className="sk-usage-agent-name">{agent.agentName}</span>
                <span className="sk-usage-agent-binding">{copy.bindingLabels[agent.binding]} · {copy.configure}</span>
              </span>
              <ChevronRight size={14} strokeWidth={2} className="sk-usage-agent-chevron" />
            </button>
          ))}
        </div>
      )}
    >
      <button
        type="button"
        className="pt-tag sk-usage-tag"
        data-tone={stateTone(record.state)}
        data-extension-state={record.state}
        data-usage-trigger={record.id}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`${copy[record.state]} · ${countLabel}`}
        onMouseEnter={() => { cancelClose(); setOpen(true); }}
        onMouseLeave={scheduleClose}
        onFocus={() => setOpen(true)}
        onBlur={scheduleClose}
      >
        {copy[record.state]}
        <span className="sk-usage-tag-count"><Users size={11} strokeWidth={2} />{consumers.length}</span>
      </button>
    </Popover>
  );
}

function ExtensionSearch({ query, onQueryChange, copy }: {
  query: string;
  onQueryChange: (value: string) => void;
  copy: typeof COPY[Locale];
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [compact, setCompact] = useState(false);
  const [open, setOpen] = useState(false);

  // Collapse to the icon tile only when the heading row cannot keep the field
  // usable; measured from the real heading container so it follows width.
  useLayoutEffect(() => {
    const host = rootRef.current?.closest('.pt-list-heading') ?? rootRef.current?.parentElement;
    if (!host) return;
    const compute = () => setCompact(host.clientWidth < 620);
    compute();
    const observer = new ResizeObserver(compute);
    observer.observe(host);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  const expanded = !compact || open || query.length > 0;

  if (!expanded) {
    return (
      <div className="sk-ext-search sk-ext-search--collapsed" ref={rootRef}>
        <Button
          actionId="extensions.search.expand"
          emphasis="secondary"
          density="compact"
          className="sk-ext-search-icon"
          aria-label={copy.searchExpand}
          title={copy.searchExpand}
          leading={<Search size={15} />}
          onActivate={() => setOpen(true)}
        />
      </div>
    );
  }

  return (
    <div className="sk-ext-search" ref={rootRef} data-compact={compact ? 'true' : 'false'}>
      <TextField
        ref={inputRef}
        className="sk-ext-search-field"
        appearance="search"
        density="compact"
        leading={<Search size={14} />}
        value={query}
        aria-label={copy.searchLabel}
        placeholder={copy.searchPlaceholder}
        clearable
        onClear={() => onQueryChange('')}
        onValueChange={onQueryChange}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            onQueryChange('');
            setOpen(false);
          }
        }}
        onBlur={() => { if (!query) setOpen(false); }}
      />
    </div>
  );
}

function ExtensionGroup({ kind, records, copy, query, onOpenAgentConfig, onOpenMarket }: {
  kind: Exclude<ExtensionKind, 'storefront'>;
  records: ExtensionRecord[];
  copy: typeof COPY[Locale];
  query: string;
  onOpenAgentConfig?: (agentId: string, capabilityId?: string) => void;
  onOpenMarket?: () => void;
}) {
  const [page, setPage] = useState(1);
  const rowsRef = useRef<HTMLDivElement>(null);
  const [rowHeight, setRowHeight] = useState(0);
  const pageCount = Math.max(1, Math.ceil(records.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount);
  const visibleRecords = records.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);
  const enabledCount = records.filter((record) => record.state === 'enabled').length;
  const GroupIcon = GROUP_ICONS[kind];
  const hasPaging = records.length > PAGE_SIZE;

  // A new query restarts pagination so a stale page can never hide results.
  useEffect(() => { setPage(1); }, [query]);

  // Reserve a full page of rows even on the short last page, so flipping pages
  // never changes this group's height and siblings below stay put.
  useLayoutEffect(() => {
    const node = rowsRef.current;
    if (!node || !hasPaging) return;
    const measure = () => {
      const rows = node.querySelectorAll<HTMLElement>('.pt-list-row');
      if (rows.length === 0) return;
      const tallest = Math.max(...Array.from(rows).map(row => row.getBoundingClientRect().height));
      setRowHeight(tallest);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasPaging, visibleRecords.length]);

  const stableMinHeight = hasPaging && rowHeight > 0 ? Math.round(PAGE_SIZE * rowHeight) : undefined;

  return (
    <div className="sk-ext-group" data-extension-group={kind}>
      <div className="sk-ext-group-head">
        <span className="sk-ext-group-title">
          <GroupIcon size={14} strokeWidth={1.8} />
          {copy.groupLabels[kind]}
        </span>
        <span className="sk-ext-group-head-actions">
          <span className="sk-ext-group-summary">
            <Tag>{records.length}</Tag>
            <Tag tone="success">{enabledCount} {copy.enabled}</Tag>
          </span>
          {pageCount > 1 && (
            <span className="sk-ext-group-pager" data-extension-pager={kind}>
              <Button
                actionId={`extensions.group-prev.${kind}`}
                emphasis="quiet"
                density="compact"
                className="sk-ext-pager-btn"
                aria-label={copy.previous}
                leading={<ChevronLeft size={14} strokeWidth={2} />}
                availability={safePage <= 1 ? { kind: 'disabled', reason: 'First page' } : undefined}
                onActivate={() => setPage(safePage - 1)}
              />
              <span className="sk-ext-group-page" aria-live="polite">{safePage}/{pageCount}</span>
              <Button
                actionId={`extensions.group-next.${kind}`}
                emphasis="quiet"
                density="compact"
                className="sk-ext-pager-btn"
                aria-label={copy.next}
                leading={<ChevronRight size={14} strokeWidth={2} />}
                availability={safePage >= pageCount ? { kind: 'disabled', reason: 'Last page' } : undefined}
                onActivate={() => setPage(safePage + 1)}
              />
            </span>
          )}
        </span>
      </div>
      <div className="sk-ext-rows" ref={rowsRef} style={stableMinHeight ? { minHeight: stableMinHeight } : undefined}>
        {visibleRecords.map((record) => {
          const TypeIcon = record.market ? Store : GROUP_ICONS[record.kind];
          return (
            <ListRow
              key={record.id}
              icon={<TypeIcon size={16} strokeWidth={1.8} />}
              label={record.name}
              description={`${record.id} · v${record.version}`}
              control={(
                <span className="sk-inline-actions">
                  {record.market && (
                    <>
                      <Tag tone="neutral" data-extension-market={record.id}>{copy.marketBadge}</Tag>
                      <Button
                        actionId={`extensions.open-store.${record.id}`}
                        emphasis="secondary"
                        density="compact"
                        label={copy.openStore}
                        data-extension-open-store={record.id}
                        onActivate={() => onOpenMarket?.()}
                      />
                    </>
                  )}
                  <UsageStateTag record={record} copy={copy} onOpenAgentConfig={onOpenAgentConfig} />
                </span>
              )}
              data-extension-record={record.id}
              data-extension-market-row={record.market ? 'true' : undefined}
            />
          );
        })}
      </div>
    </div>
  );
}

export function ExtensionsSettingsSection({ onOpenMarket, onOpenAgentConfig }: {
  onOpenMarket?: () => void;
  onOpenAgentConfig?: (agentId: string, capabilityId?: string) => void;
}) {
  const locale = usePrefs().locale === 'en' ? 'en' : 'zh-CN';
  const copy = COPY[locale];
  const entry = usePluginEntryPref();
  const [formOpen, setFormOpen] = useState(false);
  const [sourceName, setSourceName] = useState('');
  const [sourceLocator, setSourceLocator] = useState('');
  const [sourceError, setSourceError] = useState('');
  const [customSources, setCustomSources] = useState<MarketSource[]>(loadPrototypeCustomSources);
  const [extensionQuery, setExtensionQuery] = useState('');

  useEffect(() => {
    const refreshSources = () => setCustomSources(loadPrototypeCustomSources());
    window.addEventListener(PROTOTYPE_MARKET_SOURCES_CHANGED, refreshSources);
    window.addEventListener('storage', refreshSources);
    return () => {
      window.removeEventListener(PROTOTYPE_MARKET_SOURCES_CHANGED, refreshSources);
      window.removeEventListener('storage', refreshSources);
    };
  }, []);

  const sources = useMemo(() => [...DEFAULT_SOURCES, ...customSources], [customSources]);
  const groupedRecords = useMemo(() => {
    const groups = new Map<ExtensionKind, ExtensionRecord[]>();
    for (const kind of GROUP_ORDER) groups.set(kind, []);
    for (const record of EXTENSION_RECORDS) {
      groups.get(record.kind)?.push({ ...record, usedBy: AGENT_USAGE[record.id] });
    }
    return GROUP_ORDER.map((kind) => ({ kind, records: groups.get(kind) ?? [] }));
  }, []);

  const filteredGroups = useMemo(() => {
    const term = extensionQuery.trim().toLowerCase();
    if (!term) return groupedRecords;
    return groupedRecords
      .map((group) => ({
        ...group,
        records: group.records.filter((record) => [
          record.name,
          record.id,
          record.version,
          copy.groupLabels[group.kind],
        ].some(value => value.toLowerCase().includes(term))),
      }))
      .filter(group => group.records.length > 0);
  }, [groupedRecords, extensionQuery, copy]);

  const hasExtensionResults = filteredGroups.length > 0;

  const sourceKindLabel = (source: MarketSource) => {
    if (source.kind === 'official') return copy.official;
    if (source.kind === 'community') return copy.community;
    return copy.custom;
  };

  const submitSource = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    try {
      addPrototypeCustomSource(sourceName, sourceLocator.trim());
      setCustomSources(loadPrototypeCustomSources());
      setSourceName('');
      setSourceLocator('');
      setSourceError('');
      setFormOpen(false);
    } catch {
      setSourceError(copy.sourceInvalid);
    }
  };

  // The header toggle doubles as cancel while the form is open: discard the
  // draft so reopening starts clean instead of resurrecting an invalid value.
  const toggleSourceForm = () => {
    if (formOpen) {
      setSourceName('');
      setSourceLocator('');
      setSourceError('');
    }
    setFormOpen(open => !open);
  };

  return (
    <div className="sk-extensions" data-settings-extensions="true">
      <ListSection
        inset
        icon={<Blocks size={14} strokeWidth={1.8} />}
        title={copy.entrySectionTitle}
        description={copy.entrySectionSubtitle}
      >
        <ListRow
          label={copy.entryTitle}
          description={copy.entryDesc}
          control={(
            <Switch
              checked={entry.entryVisible}
              aria-label={copy.entryTitle}
              data-plugin-entry-toggle="true"
              onCheckedChange={(checked) => pluginEntryPref.setEntryVisible(checked)}
            />
          )}
        />
        <ListRow
          label={copy.defaultStoreTitle}
          description={copy.defaultStoreDesc}
          control={(
            <Select<string>
              appearance="ghost"
              aria-label={copy.defaultStoreTitle}
              value={entry.defaultStorefront}
              data-extension-default-store="true"
              onValueChange={(value) => pluginEntryPref.setDefaultStorefront(
                (Array.isArray(value) ? value[0] : value) ?? 'peers.storefront',
              )}
              options={[
                { value: 'peers.storefront', label: 'Peers Plugin Store' },
                { value: 'community.market', label: 'Community Market' },
              ]}
            />
          )}
        />
      </ListSection>

      {!entry.entryVisible && (
        <Alert tone="info" title={copy.disabledHint} data-extension-disabled-hint="true" />
      )}

      <fieldset className="sk-extensions-gated" disabled={!entry.entryVisible} data-extension-gated="true">
        <ListSection
          inset
          icon={<Store size={14} strokeWidth={1.8} />}
          title={copy.sourcesTitle}
          description={copy.sourcesSubtitle}
          actions={(
            <Button
              actionId="extensions.toggle-add-source"
              emphasis={formOpen ? 'quiet' : 'secondary'}
              density="compact"
              leading={formOpen ? <X size={14} /> : <Plus size={14} />}
              label={formOpen ? copy.cancelSource : copy.addSource}
              aria-expanded={formOpen}
              data-extension-add-source="true"
              data-extension-form-open={formOpen ? 'true' : 'false'}
              onActivate={toggleSourceForm}
            />
          )}
        >
          {sources.map((source) => (
            <ListRow
              key={source.id}
              icon={<SourceMark source={source} />}
              label={source.name}
              description={`${sourceKindLabel(source)} · ${source.url}`}
              control={(
                <span className="sk-inline-actions">
                  {source.trusted && <Tag tone="success">{copy.trusted}</Tag>}
                  {source.kind === 'custom' && (
                    <Button
                      actionId={`extensions.remove-source.${source.id}`}
                      emphasis="quiet"
                      tone="danger"
                      density="compact"
                      leading={<Trash2 size={13} />}
                      label={copy.removeSource}
                      data-extension-remove-source={source.id}
                      onActivate={() => setCustomSources(removePrototypeCustomSource(source.id))}
                    />
                  )}
                </span>
              )}
              data-extension-source-row={source.id}
            />
          ))}
          {formOpen && (
            <form className="sk-ext-source-form" data-extension-source-form="true" onSubmit={submitSource}>
              <Field label={copy.sourceName}>
                <TextField
                  data-extension-source-name="true"
                  value={sourceName}
                  placeholder={copy.sourceNamePlaceholder}
                  onValueChange={setSourceName}
                />
              </Field>
              <Field label={copy.sourceLocator} required>
                <TextField
                  data-extension-source-locator="true"
                  value={sourceLocator}
                  placeholder={copy.sourceLocatorPlaceholder}
                  aria-invalid={Boolean(sourceError)}
                  onValueChange={(value) => {
                    setSourceLocator(value);
                    if (sourceError) setSourceError('');
                  }}
                />
              </Field>
              {sourceError && <Alert tone="danger" data-extension-source-error="true">{sourceError}</Alert>}
              <div className="sk-ext-source-form-actions">
                <Button
                  actionId="extensions.submit-source"
                  behavior="submit"
                  emphasis="primary"
                  density="normal"
                  leading={<Plus size={15} />}
                  label={copy.addSourceSubmit}
                  data-extension-source-submit="true"
                />
              </div>
            </form>
          )}
        </ListSection>

        <ListSection
          inset
          title={copy.installedTitle}
          description={copy.installedSubtitle}
          headingAction={<ExtensionSearch query={extensionQuery} onQueryChange={setExtensionQuery} copy={copy} />}
        >
          {hasExtensionResults ? filteredGroups.map((group) => (
            <ExtensionGroup
              key={group.kind}
              kind={group.kind}
              records={group.records}
              copy={copy}
              query={extensionQuery}
              onOpenAgentConfig={onOpenAgentConfig}
              onOpenMarket={onOpenMarket}
            />
          )) : (
            <div className="sk-ext-empty" data-extension-empty="true">{copy.noResults}</div>
          )}
        </ListSection>
      </fieldset>
    </div>
  );
}
