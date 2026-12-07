/**
 * GlobalSearchOverlay — prototype-side adapter for @peers-touch/ui-composite.
 *
 * This file OWNS:
 *   - Seed index construction (buildIndex from PEOPLE / CONVERSATIONS / MOMENT_SEEDS)
 *   - Query → filtered groups / recents / quickFunctions
 *   - Prototype STRINGS (useT) → composite t() translation bridge
 *   - Legacy sk-search-* class injection via SurfaceHooks (CMP-D03 / data-model.md §2.3)
 *   - data-grammar / data-search-open prototype DOM-契约
 *
 * This file does NOT own:
 *   - Presence lifecycle (mounted/closing) — GlobalSearchSurface handles open/close phase
 *   - Keyboard navigation (ArrowUp/Down/Enter/Escape/IME) — GlobalSearchSurface handles
 *   - Focus management — GlobalSearchSurface handles input focus + roving row focus
 *   - Overlay/panel/input/row DOM rendering — GlobalSearchSurface renders ptc-* tree
 *   - Highlight mark rendering — GlobalSearchSurface renders <mark> against displayedQuery
 *
 * Layout, states and motion come from the shared search.css. The sk-search-*
 * classes retain prototype observation hooks; they do not own presentation.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight, Bell, Bot as BotIcon, Brain, ChevronRight, Clock3, Command as CommandIcon,
  Database, Globe, Hash, Info, Lock, MessageCircle, MonitorSmartphone, Network, Newspaper, Plug,
  Radio, Server, SlidersHorizontal, Sparkles, User, Users, Wrench,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { makeTranslate, useT } from '../prefs';
import type { StringKey } from '../prefs';
import { CONVERSATIONS, PEOPLE, SEED_MESSAGES } from '../chat/chat-data';
import { MOMENT_SEEDS } from '../moments/moments-data';
import type { SettingsGroup, SettingsSectionKey } from '../settings/SettingsFeature';

// Composite package imports — thin adapter boundary (CMP-D01 / CMP-D06)
import { GlobalSearchSurface, searchFixtures } from '@peers-touch/ui-composite';
import type {
  CompositeTranslate, SearchSurfaceModel, SearchSurfaceIntents, SearchRegionKey,
  SurfaceHooks, SearchResultRow as CompositeRow,
} from '@peers-touch/ui-composite';
// Serializable props contract: the prototype mock and the Desktop response data
// both project into this same type, so field/enum/shape drift is caught at compile
// time. Type-only import — erased at build, adds no runtime dependency.
import type { SearchSurfaceData, SearchResultRowData } from '@peers-touch/ui-composite';

import type { AgentCommandCatalog } from '../agent/types';
import './global-search.css';
import type { OpenOutcome, OpenRequest, ReplayInput, RecordedIntent } from './search-replay.types';
import { replayIdentity } from './search-replay.types';
import { sameIntent } from './search-replay';
import { replayReturnFrame } from './search-replay-return';
import { approvedObservationFrame } from './search-replay-common';

// ── Public exports ───────────────────────────────────────────────────────

export type GlobalSearchTarget =
  | { kind: 'conversation'; conversationId: string; messageId?: string }
  | { kind: 'person'; personId: string }
  | { kind: 'moment'; momentId: string }
  | { kind: 'settings'; group: SettingsGroup; section: SettingsSectionKey }
  | { kind: 'action'; action: 'new-chat' | 'new-moment' | 'create-agent' }
  | { kind: 'page'; page: 'chat' | 'agent' | 'moments' | 'settings' }
  | { kind: 'agent'; agentId: string; topicId?: string };

export type CommandGrammar = 'glass' | 'linear-light' | 'linear-dark';
type CommandGroup = 'page' | 'agent' | 'topic' | 'action';
const COMMAND_ORDER: CommandGroup[] = ['page', 'agent', 'topic', 'action'];

// ── Host-owned seed index (never leaks into composite) ────────────────────

type RowKind = CompositeRow['kind'];

const KIND_ORDER: RowKind[] = ['person', 'conversation', 'message', 'moment', 'function'];

const KIND_ICON: Record<RowKind, LucideIcon> = {
  person: Users,
  conversation: Hash,
  message: MessageCircle,
  moment: Sparkles,
  function: Wrench,
  content: Hash, // prototype has no content kind; fallback for type completeness
};

interface HostRow {
  id: string;
  kind: RowKind;
  title: string;
  snippet?: string;
  meta: string;
  target: GlobalSearchTarget;
  icon?: LucideIcon;
  commandGroup?: CommandGroup;
}

/* Settings function index — owned by host; composite receives already-shaped rows. */
const SETTINGS_FUNCTIONS: { titleKey: StringKey; group: SettingsGroup; section: SettingsSectionKey; icon: LucideIcon; keywords: string }[] = [
  { titleKey: 'sec.account', group: 'general', section: 'account', icon: User, keywords: '账号 身份 头像 资料 PTID account profile' },
  { titleKey: 'sec.notifications', group: 'general', section: 'notifications', icon: Bell, keywords: '消息通知 铃声 提醒 免打扰 notifications sound' },
  { titleKey: 'sec.privacy', group: 'general', section: 'privacy', icon: Lock, keywords: '隐私 安全 PIN 在线 已读 恢复 密钥 privacy security' },
  { titleKey: 'sec.appearance', group: 'general', section: 'appearance', icon: SlidersHorizontal, keywords: '外观 语言 主题 密度 消息对齐 appearance language theme' },
  { titleKey: 'group.network', group: 'advanced', section: 'network', icon: Network, keywords: '网络 站点 联邦 连接 路径 network station federation connection route' },
  { titleKey: 'sec.providers', group: 'ai', section: 'providers', icon: Server, keywords: '供应商 模型 API Key providers' },
  { titleKey: 'sec.models', group: 'ai', section: 'models', icon: Brain, keywords: '默认模型 models' },
  { titleKey: 'sec.discover', group: 'ai', section: 'discover', icon: Sparkles, keywords: '发现 技能 智能体 discover agent skill' },
  { titleKey: 'sec.memory', group: 'ai', section: 'memory', icon: Brain, keywords: '记忆 向量 memory embedding' },
  { titleKey: 'sec.skills', group: 'ai', section: 'skills', icon: CommandIcon, keywords: '技能 导入 skills' },
  { titleKey: 'sec.mcp', group: 'ai', section: 'mcp', icon: Plug, keywords: 'MCP 服务器 mcp' },
  { titleKey: 'sec.bots', group: 'channels', section: 'bots', icon: BotIcon, keywords: '机器人 bots' },
  { titleKey: 'sec.lark', group: 'channels', section: 'lark', icon: Radio, keywords: '飞书 lark 通道' },
  { titleKey: 'sec.dataStorage', group: 'advanced', section: 'storage', icon: Database, keywords: '存储 缓存 导出 storage cache' },
  { titleKey: 'sec.files', group: 'advanced', section: 'files', icon: Database, keywords: '文件 上传 有效期 files upload expiry' },
  { titleKey: 'sec.tools', group: 'advanced', section: 'tools', icon: Wrench, keywords: '工具 审批 tools approval' },
  { titleKey: 'sec.logs', group: 'advanced', section: 'logs', icon: Clock3, keywords: '日志 logs 诊断' },
  { titleKey: 'sec.cron', group: 'ai', section: 'cron', icon: Clock3, keywords: '定时任务 scheduled tasks agent 调度' },
  { titleKey: 'sec.commandMenu', group: 'advanced', section: 'command-menu', icon: CommandIcon, keywords: '命令面板 command palette' },
  { titleKey: 'help.title', group: 'advanced', section: 'about', icon: Info, keywords: '帮助 关于 about help 版本' },
];

const RECENT_IDS = ['recent-1', 'recent-2', 'recent-3', 'recent-5'];

function buildIndex(t: (k: StringKey) => string): HostRow[] {
  const rows: HostRow[] = [];
  for (const person of PEOPLE) {
    rows.push({
      id: `person-${person.id}`, kind: 'person',
      title: person.name, snippet: person.bio, meta: person.station ?? '',
      target: { kind: 'person', personId: person.id },
    });
  }
  for (const conv of CONVERSATIONS) {
    rows.push({
      id: `conv-${conv.id}`, kind: 'conversation',
      title: conv.name, snippet: conv.last, meta: conv.lastAt ?? '',
      target: { kind: 'conversation', conversationId: conv.id },
    });
  }
  for (const [convId, messages] of Object.entries(SEED_MESSAGES)) {
    const conv = CONVERSATIONS.find(c => c.id === convId);
    for (const m of messages) {
      if (m.kind === 'service' || !m.text) continue;
      rows.push({
        id: `msg-${convId}-${m.id}`, kind: 'message',
        title: m.text,
        meta: `${m.senderName ?? (m.from === 'me' ? t('common.me') : conv?.name ?? '')}\n${m.at}`,
        target: { kind: 'conversation', conversationId: convId, messageId: m.id },
      });
    }
  }
  for (const moment of MOMENT_SEEDS) {
    rows.push({
      id: `moment-${moment.id}`, kind: 'moment',
      title: moment.text,
      meta: `${moment.author}\n${moment.at} · ${t('nav.moments')}`,
      target: { kind: 'moment', momentId: moment.id },
    });
    for (const comment of moment.comments.flatMap(comment => [comment, ...(comment.replies ?? [])])) {
      rows.push({
        id: `comment-${moment.id}-${comment.id}`, kind: 'moment',
        title: comment.text,
        meta: `${comment.author}\n${comment.at} · ${t('search.tab.social')}`,
        target: { kind: 'moment', momentId: moment.id },
      });
    }
  }
  for (const fn of SETTINGS_FUNCTIONS) {
    rows.push({
      id: `fn-${fn.group}-${fn.section}`, kind: 'function',
      title: t(fn.titleKey),
      meta: `${t(fn.group === 'general' ? 'group.general' : fn.group === 'ai' ? 'group.ai' : fn.group === 'channels' ? 'group.channels' : 'group.advanced')}\n${fn.keywords.split(/\s+/).slice(0, 4).join(' · ')}`,
      target: { kind: 'settings', group: fn.group, section: fn.section }, icon: fn.icon,
    });
  }
  return rows;
}

// ── Container: host HostRow → serializable props / full presentational row ──

/**
 * Pure-data projection: no React nodes, no host navigation target. The result
 * satisfies the composite serializable contract, which is the same type the
 * Desktop adapter projects its store state into — the two hosts share shape.
 */
function toRowData(row: HostRow): SearchResultRowData {
  return {
    rowKey: row.id,
    kind: row.kind,
    title: row.title,
    snippet: row.snippet,
    metaText: row.meta,
  };
}

function kindLabelKey(kind: RowKind | CommandGroup): string {
  switch (kind) {
    case 'page': return 'commands.pages';
    case 'agent': return 'commands.agents';
    case 'topic': return 'commands.topics';
    case 'action': return 'commands.actions';
    case 'person': return 'search.kind.people';
    case 'conversation': return 'search.kind.conversations';
    case 'message': return 'search.kind.messages';
    case 'moment': return 'search.kind.moments';
    case 'function': return 'search.kind.functions';
    default: return 'search.results';
  }
}

function buildCommands(t: (key: StringKey) => string, catalog?: AgentCommandCatalog): HostRow[] {
  const rows: HostRow[] = [
    { id: 'page-chat', kind: 'function', commandGroup: 'page', icon: Globe, title: t('tab.chats'), meta: '', target: { kind: 'page', page: 'chat' } },
    { id: 'page-agent', kind: 'function', commandGroup: 'page', icon: Globe, title: t('nav.agent'), meta: '', target: { kind: 'page', page: 'agent' } },
    { id: 'page-moments', kind: 'function', commandGroup: 'page', icon: Globe, title: t('nav.moments'), meta: '', target: { kind: 'page', page: 'moments' } },
    { id: 'page-settings', kind: 'function', commandGroup: 'page', icon: Globe, title: t('palette.cmd.openSettings.title'), meta: '', target: { kind: 'page', page: 'settings' } },
  ];
  for (const agent of catalog?.agents ?? []) rows.push({
    id: `agent-${agent.id}`, kind: 'function', commandGroup: 'agent', icon: BotIcon, title: agent.name, snippet: agent.description, meta: '',
    target: { kind: 'agent', agentId: agent.id },
  });
  for (const topic of [...(catalog?.topics ?? [])].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 20)) rows.push({
    id: `topic-${topic.id}`, kind: 'function', commandGroup: 'topic', icon: MessageCircle, title: topic.title,
    snippet: catalog?.agents.find(agent => agent.id === topic.agentId)?.name, meta: '',
    target: { kind: 'agent', agentId: topic.agentId, topicId: topic.id },
  });
  rows.push(
    { id: 'action-chat', kind: 'function', commandGroup: 'action', icon: CommandIcon, title: t('palette.cmd.newChat.title'), meta: '', target: { kind: 'action', action: 'new-chat' } },
    { id: 'action-create', kind: 'function', commandGroup: 'action', icon: CommandIcon, title: t('commands.createAgent'), meta: '', target: { kind: 'action', action: 'create-agent' } },
    { id: 'action-settings', kind: 'function', commandGroup: 'action', icon: CommandIcon, title: t('palette.cmd.openSettings.title'), meta: '', target: { kind: 'settings', group: 'general', section: 'account' } },
    { id: 'action-discover', kind: 'function', commandGroup: 'action', icon: CommandIcon, title: t('commands.discover'), meta: '', target: { kind: 'settings', group: 'ai', section: 'discover' } },
  );
  return rows;
}

// ── Component ────────────────────────────────────────────────────────────

export function GlobalSearchOverlay({ open, grammar = 'glass', mode = 'search', commandCatalog,
  onClose, onNavigate, sample, sampleLabels, replay, returnRequest, nextOpenId,
  onRequestOpen, onCancelOpen, onDiagnostic }: {
  open: boolean;
  mode?: 'search' | 'commands';
  commandCatalog?: AgentCommandCatalog;
  /** Prototype-only line-grammar experiment; 'glass' keeps the shipped look. */
  grammar?: CommandGrammar;
  onClose: () => void;
  onNavigate: (target: GlobalSearchTarget) => void;
  /** Prototype-only replay of the exact native captured presentation. */
  sample?: SearchSurfaceData;
  sampleLabels?: Record<string, string>;
  replay?: ReplayInput;
  returnRequest?: OpenRequest | null;
  nextOpenId?: () => number;
  onRequestOpen?: (request: OpenRequest) => Promise<OpenOutcome>;
  onCancelOpen?: (requestId: number) => void;
  onDiagnostic?: (value: string | null) => void;
}) {
  const { locale } = useT();
  // Adapter boundary: CompositeTranslate accepts string keys; prototype's
  // Translate narrows to STRINGS['zh-CN'] literals. The cast is safe because
  // all composite hardcoded keys (search.*) are mirrored in STRINGS.
  const [replayFrameId, setReplayFrameId] = useState(replay?.initialFrameId);
  const replayFrame = useMemo(() => {
    if (!replay) return undefined;
    if (!('identity' in replay)) return replay.frames.find(item => item.id === replayFrameId);
    const frame = replay?.frames.find(item => item.id === replayFrameId);
    return frame ? approvedObservationFrame(replay, frame) : undefined;
  }, [replay, replayFrameId]);
  const t = useMemo<CompositeTranslate>(() => {
    const protoT = makeTranslate(locale);
    return (key, options) => replayFrame?.presentation.labels[key] ?? sampleLabels?.[key]
      ?? protoT((mode === 'commands' && key === 'search.label' ? 'palette.dialogTitle'
        : mode === 'commands' && key === 'search.input.placeholder' ? 'palette.placeholder'
        : key) as StringKey, options as Record<string, string | number> | undefined);
  }, [locale, sampleLabels, replayFrame, mode]);
  const scenario = new URLSearchParams(window.location.search).get('searchScenario');
  const allKindsDemo = new URLSearchParams(window.location.search).get('searchDemo') === 'all-kinds';
  const initialSample: SearchSurfaceData | undefined = sample
    ?? (scenario && Object.hasOwn(searchFixtures, scenario) ? searchFixtures[scenario as keyof typeof searchFixtures] : undefined);
  const [query, setQuery] = useState(replayFrame?.presentation.model.query ?? initialSample?.query ?? '');
  const [sampleStatus, setSampleStatus] = useState(initialSample?.status);
  const [filter, setFilter] = useState((replayFrame?.presentation.model ?? initialSample)?.filters.find(item => item.active)?.id ?? 'all');
  const [sampleSelection, setSampleSelection] = useState((replayFrame?.presentation.model ?? initialSample)?.selectedKey ?? null);
  const [sampleScroll, setSampleScroll] = useState((replayFrame?.presentation.model ?? initialSample)?.scrollTop ?? 0);
  const [diagnostic, setDiagnostic] = useState<string | null>(null);
  useEffect(() => { onDiagnostic?.(diagnostic); }, [diagnostic, onDiagnostic]);
  const [opening, setOpening] = useState(false);
  const pendingOpen = useRef<number | null>(null);
  const transitionGeneration = useRef(0);
  const focusTransferred = useRef(false);
  const liveReplay = useRef({ replay, frameId: replayFrame?.id, frameRevision: replayFrame?.revision });
  liveReplay.current = { replay, frameId: replayFrame?.id, frameRevision: replayFrame?.revision };
  const cancelPendingOpen = () => {
    const requestId = pendingOpen.current;
    pendingOpen.current = null;
    if (requestId !== null) onCancelOpen?.(requestId);
    setOpening(false);
  };
  const cancelOpenRef = useRef(cancelPendingOpen);
  cancelOpenRef.current = cancelPendingOpen;
  useEffect(() => () => { transitionGeneration.current++; cancelOpenRef.current(); }, []);
  useEffect(() => {
    if (open) { focusTransferred.current = false; return; }
    if (!open) { transitionGeneration.current++; cancelPendingOpen(); }
  }, [open]);
  const appliedReturnId = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (!open || !replay || !returnRequest || appliedReturnId.current === returnRequest.id) return;
    try {
      if (liveReplay.current.frameId !== returnRequest.frameId
        || liveReplay.current.frameRevision !== returnRequest.frameRevision)
        throw new Error('STALE_RETURN: Search frame advanced after the accepted Open');
      const { frame, selection, scrollTop } = replayReturnFrame(replay, returnRequest);
      // Invalidate scheduled transitions and Open responses before the returned
      // frame becomes visible. React commits model/labels/targets together.
      transitionGeneration.current++;
      cancelOpenRef.current();
      liveReplay.current = { replay, frameId: frame.id, frameRevision: frame.revision };
      setReplayFrameId(frame.id);
      setQuery(frame.presentation.model.query);
      setFilter(frame.filter);
      setSampleSelection(selection);
      setSampleScroll(scrollTop);
      setDiagnostic(null);
      appliedReturnId.current = returnRequest.id;
    } catch (error) {
      setDiagnostic(String(error));
      onClose();
    }
  }, [open, replay, returnRequest, onClose]);
  const recordedData = replayFrame?.presentation.model ?? sample;
  const applyIntent = (intent: RecordedIntent) => {
    const generation = ++transitionGeneration.current;
    cancelPendingOpen();
    if (!replay || !replayFrame || (intent.kind === 'query' && !intent.admitted)) return;
    const response = replay.transitions.find(item => item.fromFrameId === replayFrame.id
      && item.fromFrameRevision === replayFrame.revision && sameIntent(item.intent, intent));
    if (!response) { setDiagnostic(`UNRECORDED_ACTION: ${intent.kind}`); return; }
    if (response.outcome === 'denied' || response.outcome === 'cancelled') {
      setDiagnostic(`RECORDED_${response.outcome}`); return;
    }
    setDiagnostic(null);
    const frames = response.frameIds.map(id => replay.frames.find(frame => frame.id === id)!);
    const play = (index: number) => {
      if (generation !== transitionGeneration.current || index >= frames.length) return;
      const frame = frames[index];
      const data = frame.presentation.model;
      setReplayFrameId(frame.id);
      setQuery(data.query);
      setFilter(data.filters.find(item => item.active)?.id ?? 'all');
      setSampleSelection(selected => [...data.groups.flatMap(group => group.rows),
        ...(data.recentItems ?? []), ...(data.quickFunctions ?? [])].some(row => row.rowKey === selected)
        ? selected : data.selectedKey ?? null);
      if (data.scrollTop !== undefined) setSampleScroll(data.scrollTop);
      window.requestAnimationFrame(() => play(index + 1));
    };
    play(0);
  };

  // Host owns the seed index; t is consumed during construction only.
  const index = useMemo(() => mode === 'commands' ? buildCommands(t, commandCatalog) : buildIndex(t), [t, mode, commandCatalog]);

  // ── Query → filtered grouped results ─────────────────────────────────────

  const filteredGroups = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q && !allKindsDemo && mode !== 'commands') return [];
    const matched = index.filter(row =>
      `${row.title} ${row.snippet ?? ''} ${row.meta}`.toLowerCase().includes(q)
      && (mode === 'commands' || filter === 'all' || (filter === 'messages' ? row.kind === 'message'
        : filter === 'social' ? row.kind === 'moment' : row.kind === 'function')));
    const kinds = mode === 'commands' ? COMMAND_ORDER
      : allKindsDemo ? ['message', 'function', 'moment'] as RowKind[] : KIND_ORDER;
    return kinds
      .map(kind => ({ kind, items: matched.filter(r => (r.commandGroup ?? r.kind) === kind) }))
      .map(group => ({ ...group, items: mode === 'search' && !q && filter === 'all' && allKindsDemo ? group.items.slice(0, 2) : group.items }))
      .filter(g => g.items.length > 0);
  }, [query, index, filter, allKindsDemo, mode]);

  const recents = useMemo<HostRow[]>(() => {
    const picks: HostRow[] = [];
    for (const id of RECENT_IDS) {
      const row = index.find(r =>
        id === 'recent-1' ? r.id === 'conv-cv-chenyu'
          : id === 'recent-2' ? r.id === 'moment-mo-1'
          : id === 'recent-3' ? r.id === 'person-p-zhouhe'
          : id === 'recent-4' ? r.id === 'person-p-ayan'
          : r.id === 'fn-general-notifications');
      if (row) picks.push(row);
    }
    return picks;
  }, [index]);

  const quickFunctions = useMemo<HostRow[]>(() => [
    { id: 'qf-chat', kind: 'function', title: t('search.qf.newChat'), meta: t('search.actionHint'),
      target: { kind: 'action', action: 'new-chat' }, icon: MessageCircle },
    { id: 'qf-moment', kind: 'function', title: t('search.qf.newMoment'), meta: t('search.actionHint'),
      target: { kind: 'action', action: 'new-moment' }, icon: Sparkles },
    ...index.filter(r => r.kind === 'function').slice(0, 2),
  ], [index, t]);

  // ── Step 1: serializable props (same SearchSurfaceData type as Desktop) ──

  const surfaceData: SearchSurfaceData = useMemo(() => {
    const hasQuery = !!query.trim();
    return {
      query,
      functionsMode: mode === 'commands',
      activateFirstOnSubmit: true,
      status: 'ready',
      isProgressive: false,
      groups: filteredGroups.map(g => ({
        key: g.kind,
        labelKey: kindLabelKey(g.kind),
        rows: g.items.map(toRowData),
      })),
      quickFunctions: mode === 'search' && !hasQuery && !allKindsDemo ? quickFunctions.map(row => ({
        ...toRowData(row), zoneKey: undefined, metaText: row.meta,
      })) : undefined,
      recentItems: mode === 'search' && !hasQuery && !allKindsDemo ? recents.map(row => ({
        ...toRowData(row), zoneKey: undefined, snippet: undefined,
        metaText: row.snippet ?? row.meta, iconId: 'clock-3',
      })) : undefined,
      showEmpty: hasQuery && filteredGroups.length === 0,
      filters: mode === 'commands' ? [] : [
        { id: 'all', labelKey: 'search.tab.all', active: filter === 'all' },
        { id: 'messages', labelKey: 'search.tab.messages', active: filter === 'messages' },
        { id: 'social', labelKey: 'search.tab.social', active: filter === 'social' },
        { id: 'functions', labelKey: 'search.tab.functions', active: filter === 'functions' },
      ],
      pendingSources: [],
      coverage: mode === 'search' ? [
        { zoneKey: 'search.zone.device', detailKey: 'search.coverage.device' },
      ] : [],
      info: mode === 'search' ? {
        title: t('search.range'),
        sections: [{
          title: t('search.zone.device'),
          paragraphs: [t('search.boundary')],
        }],
      } : undefined,
      hasMore: false,
      opening: false,
      groupTitleKey: 'search.results',
    } satisfies SearchSurfaceData;
  }, [query, filteredGroups, quickFunctions, recents, allKindsDemo, filter, mode, t]);

  // ── Step 2: assemble the full model by attaching host-only icon nodes ──

  const contentData = recordedData ?? initialSample ?? surfaceData;
  // Selection and opening change independently of result content. Preserve the
  // group identity so these updates cannot replay an older retained scroll.
  const resolvedRows = useMemo(() => {
    const resolveRow = (data: SearchResultRowData): CompositeRow => {
      const host = [...index, ...quickFunctions].find(r => r.id === data.rowKey);
      const recordedIcons: Record<string, LucideIcon> = {
        hash: Hash, 'message-circle': MessageCircle, newspaper: Newspaper, wrench: Wrench,
        'clock-3': Clock3,
      };
      const Icon = (data.iconId ? recordedIcons[data.iconId] : undefined) ?? host?.icon ?? KIND_ICON[data.kind];
      return {
        ...data,
        meta: data.metaText,
        icon: Icon ? <Icon size={sample ? 15 : 14} /> : undefined,
      };
    };
    return {
      groups: contentData.groups.map(g => ({ ...g, rows: g.rows.map(resolveRow) })),
      quickFunctions: contentData.quickFunctions?.map(resolveRow),
      recentItems: contentData.recentItems?.map(resolveRow),
    };
  }, [contentData, index, quickFunctions, sample]);
  const model: SearchSurfaceModel = useMemo(() => {
    const data = recordedData ? {
      ...recordedData, query, selectedKey: sampleSelection, scrollTop: sampleScroll,
      opening: opening || recordedData.opening,
      draftMatches: query === recordedData.query ? recordedData.draftMatches
        : query.trim() === (recordedData.displayedQuery ?? recordedData.query).trim(),
      filters: recordedData.filters.map(item => ({ ...item, active: item.id === filter })),
    } : initialSample ? {
      ...initialSample,
      query,
      status: sampleStatus ?? initialSample.status,
      isProgressive: sampleStatus === 'loading',
      loadingVisible: sampleStatus === 'loading',
      errorKey: sampleStatus === 'error' ? initialSample.errorKey : null,
      filters: [
        { id: 'all', labelKey: 'search.tab.all', active: filter === 'all' },
        { id: 'messages', labelKey: 'search.tab.messages', active: filter === 'messages' },
        { id: 'social', labelKey: 'search.tab.social', active: filter === 'social' },
        { id: 'functions', labelKey: 'search.tab.functions', active: filter === 'functions' },
      ],
    } : surfaceData;
    return {
      ...data,
      ...resolvedRows,
    };
   }, [surfaceData, resolvedRows, initialSample, recordedData, query, sampleStatus, filter, sampleSelection, sampleScroll, opening]);

  // ── Build composite SearchSurfaceIntents ────────────────────────────────

  const intents: SearchSurfaceIntents = {
    onQueryChange(next, admitted = true) { setQuery(next); applyIntent({ kind: 'query', value: next, admitted }); },
    onSelectionChange: recordedData ? setSampleSelection : undefined,
    onScrollChange: recordedData ? setSampleScroll : undefined,
    onFilterChange(next) {
      if (replay) applyIntent({ kind: 'filter', filterId: next });
      else if (sample) setDiagnostic('UNRECORDED_ACTION: filter');
      else setFilter(next);
    },
    onSubmit() { if (replay) applyIntent({ kind: 'submit' }); else if (sample) setDiagnostic('UNRECORDED_ACTION: submit'); else setSampleStatus('ready'); },
    onRetry() { if (replay) applyIntent({ kind: 'retry' }); else if (sample) setDiagnostic('UNRECORDED_ACTION: retry'); else setSampleStatus('ready'); },
    onRefresh: recordedData ? () => replay ? applyIntent({ kind: 'refresh' }) : setDiagnostic('UNRECORDED_ACTION: refresh') : undefined,
    onMore() {
      if (replayFrame?.continuation) applyIntent({ kind: 'more', continuation: replayFrame.continuation });
      else if (recordedData) setDiagnostic('UNRECORDED_ACTION: more');
    },
    onCopyRow: recordedData ? rowKey => {
      const row = recordedData.groups.flatMap(group => group.rows).find(row => row.rowKey === rowKey);
      if (row?.copyable && row.copyText) void navigator.clipboard?.writeText(row.copyText);
    } : undefined,
    onOpenRow(rowKey) {
      if (replay && replayFrame) {
        if (pendingOpen.current !== null) { setDiagnostic('DUPLICATE_OPEN'); return; }
        const target = replayFrame.targets.find(target => target.rowKey === rowKey);
        const refusal = replayFrame.refusals?.find(item => item.rowKey === rowKey);
        if (!target && refusal) { setDiagnostic(`ORIGINAL_OPEN_${refusal.outcome}`); return; }
        if (!target || !nextOpenId || !onRequestOpen) { setDiagnostic(`MISSING_TARGET: ${rowKey}`); return; }
        const identity = replayIdentity(replay);
        if ('opens' in replay && target.binding !== 'prototype.settings') {
          const receipt = replay.opens.find(item => item.frameId === replayFrame.id && item.rowKey === rowKey
            && 'originalRequestId' in target && item.originalRequestId === target.originalRequestId
            && item.readRequestId === ('readRequestId' in target ? target.readRequestId : undefined));
          if (!receipt || receipt.outcome !== 'accepted') {
            setDiagnostic(receipt ? `ORIGINAL_OPEN_${receipt.outcome}` : 'UNRECORDED_ACTION: open'); return;
          }
        }
        const id = nextOpenId();
        const revision = transitionGeneration.current;
        pendingOpen.current = id;
        setOpening(true);
        setSampleSelection(rowKey);
        setDiagnostic(null);
        void onRequestOpen({ id, ...identity, frameId: replayFrame.id, frameRevision: replayFrame.revision,
          target, saved: { query, filterId: filter, functionsMode: !!model.functionsMode,
            selectedKey: rowKey, scrollTop: sampleScroll, frameId: replayFrame.id } }).then(outcome => {
          if (pendingOpen.current !== id || outcome.requestId !== id
            || outcome.captureId !== identity.captureId || outcome.generation !== identity.generation
            || outcome.frameId !== liveReplay.current.frameId || liveReplay.current.replay !== replay
            || liveReplay.current.frameRevision !== replayFrame.revision
            || revision !== transitionGeneration.current) return;
          pendingOpen.current = null;
          setOpening(false);
          if (outcome.outcome === 'accepted') { focusTransferred.current = true; onClose(); }
          else setDiagnostic(`OPEN_${outcome.outcome}`);
        }).catch(error => {
          if (pendingOpen.current !== id) return;
          pendingOpen.current = null; setOpening(false); setDiagnostic(String(error));
        });
        return;
      }
      if (sample) { setDiagnostic(`MISSING_INTERACTION_CAPTURE: ${rowKey}`); return; }
      // Resolve host-level GlobalSearchTarget from composite rowKey.
      const row = index.find(r => r.id === rowKey)
        ?? recents.find(r => r.id === rowKey)
        ?? quickFunctions.find(r => r.id === rowKey);
      if (row) {
        onNavigate(row.target);
        onClose();
      }
    },
    onClose() {
      transitionGeneration.current++; cancelPendingOpen();
      focusTransferred.current = false; onClose();
    },
  };

  // ── SurfaceHooks: inject prototype sk-search-* classes + data attrs ────

  const hooks = useMemo<SurfaceHooks<SearchRegionKey>>(() => ({
    classNames: {
      overlay: 'sk-search-overlay',
      scrim: 'sk-search-scrim',
      panel: 'sk-search-panel',
      field: 'sk-search-input-row',
      input: 'sk-search-input',
      body: 'sk-search-body',
      close: 'sk-search-close',
      group: 'sk-search-group',
      row: 'sk-search-row',
      rowIcon: 'sk-search-row-icon',
      rowTitle: 'sk-search-row-title',
      rowSnippet: 'sk-search-row-meta',
      rowOpen: 'sk-search-row-open',
      rowZone: 'sk-search-row-tag',
      empty: 'sk-search-empty',
      footer: 'sk-search-footer',
      infoButton: 'sk-search-info',
      hit: 'sk-search-hit',
      boundary: 'sk-search-boundary',
      emptyBoundary: 'sk-search-boundary-inline',
    },
    dataAttributes: {
      overlay: { 'data-grammar': grammar, 'data-search-open': 'true',
        'data-command-palette': mode === 'commands' ? 'true' : undefined },
      input: { 'data-global-search': 'true' },
    },
  }), [grammar, mode]);

  return (
    <GlobalSearchSurface
      open={open}
      model={model}
      intents={intents}
      t={t}
      hooks={hooks}
      shouldRestoreFocus={() => !focusTransferred.current}
    />
  );
}
