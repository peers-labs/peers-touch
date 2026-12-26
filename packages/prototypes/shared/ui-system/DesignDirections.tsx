/**
 * DesignDirections — the Peers Touch desktop-prototype NORTH STAR.
 *
 * One real app window frame (60px icon rail + workbench). Components are
 * built and trained ONE AT A TIME here before promotion into peers-ui:
 * product boundary → six-dimension/state contract → specimen → probe gate
 * → human verdict → token/knowledge. No speculative Peers-unrelated
 * business screens live in the frame.
 *
 * Rail search is the GlobalSearchOverlay invocation (inc 24): an overlay,
 * never a page — ⌘K/⌘F or the rail search button summon a closed-domain
 * command surface; picking a result routes back to the object.
 *
 * Skins are CSS-variable token sets (data-skin); wallpapers are a second
 * independent dimension. Draft values; nothing is promoted until accepted.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ChangeEvent } from 'react';
import {
  Search, MessageCircle, Sparkles, Settings, LayoutGrid,
  Upload, ImageIcon,
  type LucideIcon,
} from 'lucide-react';
import { Avatar, Button, UIProvider, createFeedbackChannel, geometry, northStarVariables } from '@peers-touch/ui';
import { SettingsFeature } from './settings/SettingsFeature';
import { INITIAL_PROVIDERS, modelKey } from './ai-catalog';
import type { SettingsNavigationRequest } from './settings/SettingsFeature';
import { ChatFeature, selectMessagingWindow } from './chat/ChatFeature';
import type { ChatNavigationRequest } from './chat/ChatFeature';
import { AgentFeature } from './agent/AgentFeature';
import { ComputerUsePrototypeScene } from './computer-use/ComputerUsePrototypeScene';
import { ContentReelScene } from './content-reel/ContentReelScene';
import { PluginEventPrototype } from './extensibility/PluginEventPrototype';
import { ToolPermissionScene } from './agent/intervention/ToolPermissionScene';
import { AgentInterventionPrototypeScene } from './agent/intervention/AgentInterventionPrototypeScene';
import { MarketPane } from '../../desktop/features/plugin-market/src/MarketSurface';
import DashboardAppletRuntime from '../../desktop/applets/peers-dashboard/DashboardAppletRuntime';
import { RailPins } from './RailPins';
import type { AgentCommandCatalog, AgentNavigationRequest } from './agent/types';
import { MomentsFeature, type MomentsNavigationRequest } from './moments/MomentsFeature';
import { MOMENT_SEEDS } from './moments/moments-data';
import { GlobalSearchOverlay } from './search/GlobalSearchOverlay';
import type { SearchSurfaceCapture } from '@peers-touch/ui-composite';
import type { GlobalSearchTarget } from './search/GlobalSearchOverlay';
import { admitPresentation, admitReplay, diagnosticPresentation } from './search/search-replay';
import { fixtureUrl, loadNativeReplay, readBoundedBytes } from './search/search-replay-loader';
import { searchReplayDemo } from './search/search-replay-demo';
import { replayIdentity } from './search/search-replay.types';
import { replayReturnFrame } from './search/search-replay-return';
import type { ChatProjectionInput, OpenOutcome, OpenRequest, ReplayInput } from './search/search-replay.types';
import type { SocialProjectionInput } from './search/search-replay-social.types';
import { selectSocialWindow } from './moments/useMomentsReplay';
import { usePluginEntryPref } from './extensibility/plugin-entry-pref';
import { SelfCardPopover } from './SelfCardPopover';
import { makeTranslate, usePrefs } from './prefs';
import './design-directions.css';

type Skin = { id: string; name: string; desc: string };

/**
 * Framework-injected applets for the desktop shell prototype. These ship with
 * the host (not catalog installs); opening one mounts its real bundle through
 * the canonical market run surface (SubBar gantry + edge-to-edge runtime).
 */
const INJECTED_APPLETS = [
  {
    id: 'peers.dashboard',
    name: 'Peers Dashboard',
    version: '0.1.0',
    glyph: 'PD',
    hue: 152,
    tagline: 'Station 运维仪表盘（官方 Lynx bundle 注入）',
  },
] as const;

function renderInjectedApplet(meta: { id: string }) {
  if (meta.id === 'peers.dashboard') {
    return <DashboardAppletRuntime appletId="peers.dashboard" />;
  }
  return null;
}

/* UIProvider injects its own --pt-* tokens inline on the same root; pass this
   bridge via style (which merges after them) so peers-ui components follow the
   active skin both in the frame and in portaled overlays. */
const PT_BRIDGE = {
  '--pt-primary': 'var(--sk-primary)',
  '--pt-onPrimary': 'var(--sk-primary-ink)',
  // Selected segmented chips / select options / pressed toggles paint a soft
  // ink wash of the active skin primary; the library default is cold SaaS
  // grey and clashes with the warm skins. Derive it instead of hardcoding.
  '--pt-primarySubtle': 'color-mix(in srgb, var(--sk-primary) 10%, var(--sk-raised))',
  '--pt-text': 'var(--sk-text)',
  '--pt-text-secondary': 'var(--sk-text-2)',
  '--pt-text-tertiary': 'var(--sk-text-3)',
  '--pt-surface': 'var(--sk-raised)',
  // Raised layers (library .pt-overlay) must frost as glass under the glass
  // skin; other skins leave --sk-glass-surface undefined and fall back to the
  // opaque white library default, so popovers/dialogs never turn translucent
  // there. The fallback must be a literal, never var(--pt-raised): that would
  // be a self-reference cycle and resolve to the guaranteed-invalid value.
  '--pt-raised': 'var(--sk-glass-surface, #ffffff)',
  '--pt-subtle': 'var(--sk-tile)',
  '--pt-focus-ring': 'var(--sk-focus-ring)',
  // Bridge the north-star glass material roles. Non-glass skins leave the
  // --sk-glass-* roles undefined, so each entry falls back to the opaque
  // library default and keeps its prior flat appearance.
  '--pt-glass-blur': 'var(--sk-glass-blur, 0px)',
  '--pt-glass-surface': 'var(--sk-glass-surface, #ffffff)',
  '--pt-glass-surface-modal': 'var(--sk-glass-surface-modal, #ffffff)',
  '--pt-glass-surface-alt': 'var(--sk-glass-surface-alt, var(--pt-subtle))',
  '--pt-glass-tile': 'var(--sk-glass-tile, var(--pt-subtle))',
  '--pt-glass-border': 'var(--sk-glass-border, var(--pt-border))',
  '--pt-glass-top-light': 'var(--sk-glass-top-light, rgba(255,255,255,0))',
  '--pt-glass-shadow': 'var(--sk-glass-shadow, var(--pt-shadow-rest))',
} as CSSProperties;

/** Assembly study keeps the existing token owner, including dark roles. */
export function assemblyTheme(mode: 'light' | 'dark'): CSSProperties {
  const palette = northStarVariables(mode, { material: 'flat' });
  const roles: Record<string, string> = {
    canvas: 'canvas', surface: 'surface', subtle: 'subtle', tile: 'subtle',
    text: 'text', 'text-2': 'secondary', 'text-3': 'muted',
    primary: 'primary', 'primary-ink': 'onPrimary', accent: 'accent', 'on-accent': 'onAccent',
    danger: 'danger', warning: 'warning', success: 'success',
    'rail-bg': 'frame', 'shell-bg': 'frame', 'chat-bg': 'catalog', 'card-bg': 'surface',
    overlay: 'reading', 'card-border': 'border', 'glass-border': 'border',
    'card-shadow': 'shadow-rest', 'focus-ring': 'focus',
  };
  // The canonical palette wins over the legacy skin bridge's white fallbacks.
  // Otherwise portaled dark Dialogs inherit light raised/modal planes.
  return { ...PT_BRIDGE, ...palette,
    ...Object.fromEntries(Object.entries(roles).map(([local, shared]) => [`--sk-${local}`, palette[`--pt-${shared}`]])),
  } as CSSProperties;
}

const SKINS: Skin[] = [
  { id: 'default', name: '当前默认', desc: '现有产品基线，用于对照' },
  { id: 'warm', name: '亲密 · 暖（候选）', desc: '朋友圈式温暖 · 暖米白纸感 · 暖墨 · 柔和强调' },
  {
    id: 'glass',
    name: '松绿 · 北极星',
    desc: '北极星语法 · 中性纸感毛玻璃 · 近黑胶囊 · 松绿只做连接标点 · 大数值，desktop 原型在此上演进',
  },
];

const WALLPAPERS: { id: string; name: string; value: string }[] = [
  { id: 'none', name: '无背景', value: 'none' },
  { id: 'dusk', name: '暮色', value: 'linear-gradient(135deg,#f6d8b8,#e7a98e 45%,#b08bb8)' },
  { id: 'mint', name: '青野', value: 'linear-gradient(135deg,#cdeede,#a7d7cf 50%,#bcd0f2)' },
  { id: 'night', name: '夜航', value: 'radial-gradient(120% 120% at 20% 0%,#3a4a63,#1c2536 70%)' },
];

/** Brand P mark for the Peer (小派) primary rail entry; geometry mirrors the
 *  macOS tray vector and renders in currentColor like the lucide glyphs. */
function PeerRailGlyph({ size = 19 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 36 36" fill="currentColor" fillRule="evenodd" aria-hidden="true">
      <path d="M9 1 H27 C31.418 1 35 4.582 35 9 V27 C35 31.418 31.418 35 27 35 H9 C4.582 35 1 31.418 1 27 V9 C1 4.582 4.582 1 9 1 Z M11 8 H19 C23.418 8 26 10.582 26 15 C26 19.418 23.418 22 19 22 H16 V28 H11 Z M16 12.5 V17.5 H19 C20.657 17.5 21.5 16.657 21.5 15 C21.5 13.343 20.657 12.5 19 12.5 Z" />
    </svg>
  );
}

type RailTab = 'peer' | 'moments' | 'chat' | 'agent' | 'market' | 'settings';
// D21: the storefront entry is NOT a peer-level primary destination. It lives
// in the bottom rail slot previously held by the notification bell and is the
// single entry that opens the active storefront plugin. Governance (visibility
// + default source) lives in Settings → Plugins.
const RAIL_NAV: { icon?: LucideIcon; peer?: boolean; key: RailTab; labelKey: 'nav.peer' | 'tab.chats' | 'nav.moments' | 'nav.agent' }[] = [
  { peer: true, key: 'peer', labelKey: 'nav.peer' },
  { icon: MessageCircle, key: 'chat', labelKey: 'tab.chats' },
  { icon: Sparkles, key: 'moments', labelKey: 'nav.moments' },
];

export function DesignDirections({ assemblyStudy = false }: { assemblyStudy?: boolean }) {
  const [feedbackChannel] = useState(createFeedbackChannel);
  const pluginEntry = usePluginEntryPref();
  const [skinId, setSkinId] = useState('glass');
  const [assemblyMode] = useState<'light' | 'dark'>(() =>
    new URLSearchParams(window.location.search).get('theme') === 'dark' ? 'dark' : 'light');
  // Prototype-only command-surface grammar deep link (?cmdgrammar=...).
  // Independent from the frame skin: the experiment freezes layout and only
  // re-expresses the ⌘K panel line system.
  const [cmdGrammar] = useState<'glass' | 'linear-light' | 'linear-dark'>(() => {
    const requested = new URLSearchParams(window.location.search).get('cmdgrammar');
    return requested === 'linear-light' || requested === 'linear-dark' ? requested : 'glass';
  });
  const [wallpaper, setWallpaper] = useState<string>('none');
  const [wallName, setWallName] = useState<string>('无背景');
  const [railTab, setRailTab] = useState<RailTab>(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('larkReview') === 'open' || params.get('networkReview') === 'open' || params.has('recoveryReview')) return 'settings';

    // Union of two independent deep links: the Agent state route pins the
    // agent tab, while the assembly drawer study pins chat; otherwise moments.
    if (params.get('state') === 'peer') return 'peer';
    if (['agent', 'next-agent'].includes(params.get('state') ?? '')) return 'agent';
    // Standalone review surfaces render inside the agent pane, so pin it.
    if (['computer-use', 'event-bus', 'content-reel', 'tool-permission', 'agent-intervention'].includes(params.get('surface') ?? '')) return 'agent';
    if (assemblyStudy || params.get('drawer') === 'assembly') return 'chat';
    return 'moments';
  });
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchCapture, setSearchCapture] = useState<SearchSurfaceCapture | null>(null);
  const captureRequested = new URLSearchParams(window.location.search).has('searchCapture')
    || new URLSearchParams(window.location.search).has('searchReplay');
  const [loadDiagnostic, setLoadDiagnostic] = useState<string | null>(captureRequested ? 'CAPTURE_LOADING' : null);
  const [searchReplay, setSearchReplay] = useState<ReplayInput | undefined>(() =>
    new URLSearchParams(window.location.search).get('searchDemo') === 'open-return'
      ? admitReplay(JSON.parse(JSON.stringify(searchReplayDemo()))) : undefined);
  const [replayDiagnostic, setReplayDiagnostic] = useState<string | null>(null);
  useEffect(() => {
    const capturePath = new URLSearchParams(window.location.search).get('searchCapture');
    if (!capturePath) return;
    const abort = new AbortController();
    const env = (import.meta as ImportMeta & { env: Record<string, string> }).env;
    const load = async () => {
      const response = await fetch(fixtureUrl(capturePath, env.VITE_PROTOTYPE_WORKTREE_PATH, window.location.origin),
        { signal: abort.signal });
      const capture = diagnosticPresentation(JSON.parse(new TextDecoder().decode(await readBoundedBytes(response, 8 * 1024 * 1024))));
      admitPresentation(capture);
      if (!abort.signal.aborted) { setSearchCapture(capture); setLoadDiagnostic(null); }
    };
    void load().catch(error => { if (!abort.signal.aborted) setLoadDiagnostic(String(error)); });
    return () => abort.abort();
  }, []);
  useEffect(() => {
    const manifestPath = new URLSearchParams(window.location.search).get('searchReplay');
    if (!manifestPath) return;
    const abort = new AbortController();
    const env = (import.meta as ImportMeta & { env: Record<string, string> }).env;
    const root = env.VITE_PROTOTYPE_WORKTREE_PATH;
    const load = async () => {
      const input = await loadNativeReplay(manifestPath, root, window.location.origin, abort.signal);
      if (!abort.signal.aborted) { setSearchReplay(input); setSearchCapture(null); setLoadDiagnostic(null); }
    };
    void load().catch(error => { if (!abort.signal.aborted) setLoadDiagnostic(String(error)); });
    return () => abort.abort();
  }, []);
  const chatProjection = useMemo<ChatProjectionInput | undefined>(() => searchReplay ? {
    ...replayIdentity(searchReplay),
    native: 'identity' in searchReplay,
    objects: searchReplay.objects.filter(object => object.kind === 'messaging'),
  } : undefined, [searchReplay]);
  const socialProjection = useMemo<SocialProjectionInput | undefined>(() =>
    searchReplay && 'identity' in searchReplay ? {
      ...replayIdentity(searchReplay),
      objects: searchReplay.objects.filter(object => object.kind === 'social'),
    } : undefined, [searchReplay]);
  const openId = useRef(0);
  const pendingReplayOpen = useRef<{
    request: OpenRequest; resolve: (outcome: OpenOutcome) => void; deadline: number; anchor?: HTMLElement;
  } | null>(null);
  const [searchReturnRequest, setSearchReturnRequest] = useState<OpenRequest | null>(null);
  const [replayReturnRequest, setReplayReturnRequest] = useState<OpenRequest | null>(null);
  const [cancelledOpenId, setCancelledOpenId] = useState<number | null>(null);
  const settleOpen = useCallback((outcome: OpenOutcome['outcome']) => {
    const pending = pendingReplayOpen.current;
    if (!pending) return;
    window.clearTimeout(pending.deadline);
    pending.resolve({ requestId: pending.request.id, captureId: pending.request.captureId,
      generation: pending.request.generation, frameId: pending.request.frameId,
      destinationKey: pending.request.target.objectKey, outcome });
    if (outcome !== 'accepted') {
      pendingReplayOpen.current = null;
      setCancelledOpenId(pending.request.id);
    }
  }, []);
  const cancelReplayOpen = useCallback((requestId: number) => {
    if (pendingReplayOpen.current?.request.id !== requestId) return;
    settleOpen('cancelled');
    setSearchReturnRequest(current => current?.id === requestId ? null : current);
  }, [settleOpen]);
  const acceptAnchor = useCallback((requestId: number, anchor: HTMLElement) => {
    const pending = pendingReplayOpen.current;
    if (!pending || pending.request.id !== requestId || !anchor.isConnected) return;
    pending.anchor = anchor;
    settleOpen('accepted');
    setSearchReturnRequest(pending.request);
    const started = performance.now();
    const transfer = () => {
      if (pendingReplayOpen.current !== pending) return;
      if (!document.querySelector('.ptc-search-overlay')) {
        anchor.focus({ preventScroll: true });
        if (document.activeElement !== anchor) {
          setReplayDiagnostic('ANCHOR_FOCUS_FAILED'); setSearchOpen(true);
        }
        pendingReplayOpen.current = null;
      } else if (performance.now() - started >= 5000) {
        setReplayDiagnostic('ANCHOR_FOCUS_FAILED'); setSearchOpen(true); pendingReplayOpen.current = null;
      } else window.requestAnimationFrame(transfer);
    };
    window.requestAnimationFrame(transfer);
  }, [settleOpen]);
  const requestReplayOpen = (request: OpenRequest) => new Promise<OpenOutcome>(resolve => {
    setSearchReturnRequest(null);
    setReplayReturnRequest(null);
    if (pendingReplayOpen.current) cancelReplayOpen(pendingReplayOpen.current.request.id);
    pendingReplayOpen.current = { request, resolve,
      deadline: window.setTimeout(() => settleOpen('timed-out'), 5000) };
    const destination = request.target.destination;
    if (destination.kind === 'settings') {
      setSettingsNav({ nonce: request.id, group: destination.group, section: destination.section });
      setRailTab('settings');
    } else if (destination.kind === 'social') {
      const target = request.target;
      if (!('readRequestId' in target) || !('originalRequestId' in target)) { settleOpen('unavailable'); return; }
      const navigation: MomentsNavigationRequest = { nonce: request.id, ...destination,
        captureId: request.captureId, generation: request.generation,
        actorId: request.actorId, activationId: request.activationId, objectKey: target.objectKey,
        originalRequestId: target.originalRequestId, frameId: request.frameId,
        readRequestId: target.readRequestId, rowKey: target.rowKey };
      if (!selectSocialWindow(socialProjection, navigation)) { settleOpen('unavailable'); return; }
      setMomentsNav(navigation); setRailTab('moments');
    } else {
      const target = request.target;
      const navigation: ChatNavigationRequest = { nonce: request.id, ...destination, replay: {
        captureId: request.captureId, generation: request.generation,
        actorId: request.actorId, activationId: request.activationId, objectKey: target.objectKey,
        frameId: request.frameId, rowKey: target.rowKey,
        ...('readRequestId' in target ? { originalRequestId: target.originalRequestId,
          readRequestId: target.readRequestId } : {}),
      } };
      if (!selectMessagingWindow(chatProjection, navigation)) { settleOpen('unavailable'); return; }
      setChatNav(navigation); setRailTab('chat');
    }
  });
  useEffect(() => () => { settleOpen('cancelled'); }, [searchReplay, settleOpen]);
  const returnToSearch = () => {
    if (!searchReplay || !searchReturnRequest) return;
    try {
      replayReturnFrame(searchReplay, searchReturnRequest);
      const pending = pendingReplayOpen.current;
      if (pending?.request.id === searchReturnRequest.id) {
        window.clearTimeout(pending.deadline);
        pendingReplayOpen.current = null;
      }
      setReplayReturnRequest(searchReturnRequest);
      setSearchReturnRequest(null);
      setReplayDiagnostic(null);
      setSearchOpen(true);
    } catch (error) { setReplayDiagnostic(String(error)); }
  };
  const [searchMode, setSearchMode] = useState<'search' | 'commands'>('search');
  const [agentNav, setAgentNav] = useState<AgentNavigationRequest | null>(null);
  const [commandCatalog, setCommandCatalog] = useState<AgentCommandCatalog>({ agents: [], topics: [] });
  const clearReplayNavigation = useCallback(() => {
    const pending = pendingReplayOpen.current;
    if (pending) cancelReplayOpen(pending.request.id);
    setSearchReturnRequest(null);
    setReplayReturnRequest(null);
  }, [cancelReplayOpen]);
  const summonSearch = useCallback((mode: 'search' | 'commands') => {
    if (mode !== searchMode) clearReplayNavigation();
    setSearchMode(mode);
    setSearchOpen(true);
  }, [searchMode, clearReplayNavigation]);
  const [chatNav, setChatNav] = useState<ChatNavigationRequest | null>(null);
  const [newChatSignal, setNewChatSignal] = useState(0);
  const [chatUnread, setChatUnread] = useState(0);
  const [settingsNav, setSettingsNav] = useState<SettingsNavigationRequest | null>(null);
  const openPluginSettings = () => {
    clearReplayNavigation();
    setSettingsNav({
      nonce: Date.now(),
      group: 'advanced',
      section: 'plugins',
      highlightSelector: '[data-extension-add-source]',
    });
    setRailTab('settings');
  };
  // The rail identity tile opens a FLOATING identity card (never a page
  // navigation); its manage action routes into Settings › Account.
  const [selfCardOpen, setSelfCardOpen] = useState(false);
  const openManageAccount = () => {
    clearReplayNavigation();
    setRailTab('settings');
    setSettingsNav({ nonce: Date.now(), group: 'general', section: 'account' });
  };
  // Cross-surface identity navigation: identity cards opened from chat route
  // into the moments profile (or the profile of a specific moment's author).
  const [momentsNav, setMomentsNav] = useState<MomentsNavigationRequest | null>(null);
  const openMomentsProfile = (name: string) => {
    clearReplayNavigation();
    setRailTab('moments');
    setMomentsNav({ nonce: Date.now(), kind: 'profile', name });
  };
  const openMoment = (momentId: string) => {
    const author = MOMENT_SEEDS.find(post => post.id === momentId)?.author;
    if (author) openMomentsProfile(author);
  };
  const prefs = usePrefs();
  const [providers, setProviders] = useState(INITIAL_PROVIDERS);
  const [defaultModel, setDefaultModel] = useState(modelKey('ark', 'doubao-seed-2.1-pro'));
  const aiCatalog = { providers, defaultModel };
  const t = makeTranslate(prefs.locale);
  const [systemTheme, setSystemTheme] = useState<'light' | 'dark'>(() =>
    window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const change = () => setSystemTheme(media.matches ? 'dark' : 'light');
    media.addEventListener('change', change);
    return () => media.removeEventListener('change', change);
  }, []);
  const resolvedTheme = prefs.theme === 'system' ? (assemblyStudy ? assemblyMode : systemTheme) : prefs.theme;

  const isChat = railTab === 'chat';

  const skin = SKINS.find(s => s.id === skinId) ?? SKINS[0];

  const onUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setWallpaper(`center / cover no-repeat url("${String(reader.result)}")`);
      setWallName(file.name.slice(0, 18));
    };
    reader.readAsDataURL(file);
  };

  // Global summon: ⌘K / ⌘F / Ctrl+K. Ignore IME composition keydown.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229) return;
      const mod = event.metaKey || event.ctrlKey;
      if (!mod) return;
      if (event.key === 'k' || event.key === 'K' || event.key === 'f' || event.key === 'F') {
        event.preventDefault();
        const mode = event.shiftKey && event.key.toLowerCase() === 'k' ? 'commands' : 'search';
        if (mode === 'commands' || mode !== searchMode) summonSearch(mode);
        else setSearchOpen(open => !open);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [searchMode, summonSearch]);

  // Desktop parity shortcuts: ⌘/Ctrl+, opens settings; ⌘/Ctrl+N starts a new
  // chat. Ignored while typing in a field (the field owns the chord).
  useEffect(() => {
    const isEditable = (node: EventTarget | null) => {
      if (!(node instanceof HTMLElement)) return false;
      return ['INPUT', 'TEXTAREA', 'SELECT'].includes(node.tagName) || node.isContentEditable;
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229) return;
      if (!(event.metaKey || event.ctrlKey) || isEditable(event.target)) return;
      if (event.key === ',') {
        event.preventDefault();
        clearReplayNavigation();
        setRailTab('settings');
      } else if (event.key === 'n' || event.key === 'N') {
        event.preventDefault();
        clearReplayNavigation();
        setRailTab('chat');
        setNewChatSignal(n => n + 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [clearReplayNavigation]);

  // Route a search result back to its owning object surface.
  const handleSearchNavigate = (target: GlobalSearchTarget) => {
    clearReplayNavigation();
    const nonce = Date.now();
    switch (target.kind) {
      case 'conversation':
        setChatNav({ nonce, kind: 'conversation', conversationId: target.conversationId, messageId: target.messageId });
        setRailTab('chat');
        break;
      case 'person':
        setChatNav({ nonce, kind: 'person', personId: target.personId });
        setRailTab('chat');
        break;
      case 'moment':
        setRailTab('moments');
        break;
      case 'settings':
        setSettingsNav({ nonce, group: target.group, section: target.section });
        setRailTab('settings');
        break;
      case 'action':
        if (target.action === 'new-chat') { setRailTab('chat'); setNewChatSignal(value => value + 1); }
        else if (target.action === 'create-agent') { setRailTab('agent'); setAgentNav({ nonce, kind: 'create' }); }
        else setRailTab('moments');
        break;
      case 'page':
        setRailTab(target.page);
        break;
      case 'agent':
        setRailTab('agent');
        setAgentNav({ nonce, kind: target.topicId ? 'topic' : 'agent', agentId: target.agentId, topicId: target.topicId });
        break;
    }
  };

  const noWallpaper = wallpaper === 'none';
  const shellStyle = {
    '--sk-wallpaper': noWallpaper ? 'none' : wallpaper,
    '--sk-shell-glow': noWallpaper ? 'none' : undefined,
  } as CSSProperties;

  return (
    <div className="sk-page" data-assembly-study={assemblyStudy}>
      <div className="sk-switcher">
        <div className="sk-switcher-label">
          <strong>界面皮肤 · 桌面原型北极星</strong>
          <span>配色 / 材质 · 只作用于窗框内部，外部不变 · 组件逐个训练，元素集随之沉淀</span>
        </div>
        <div className="sk-tabs" role="tablist" aria-label="界面皮肤">
          {SKINS.map(s => (
            <button key={s.id} type="button" role="tab" aria-selected={s.id === skinId}
              className={`sk-tab${s.id === skinId ? ' is-active' : ''}`}
              onClick={() => setSkinId(s.id)}>{s.name}</button>
          ))}
        </div>

        <div className="sk-wall">
          <span className="sk-wall-label"><ImageIcon size={13} /> 自定义背景（QQ 皮肤玩法）</span>
          <div className="sk-wall-presets">
            {WALLPAPERS.map(w => (
              <button key={w.id} type="button"
                className={`sk-wall-chip${wallName === w.name ? ' is-active' : ''}`}
                onClick={() => { setWallpaper(w.value); setWallName(w.name); }}>{w.name}</button>
            ))}
          </div>
          <label className="sk-wall-upload">
            <Upload size={13} /> 上传图片
            <input type="file" accept="image/*" onChange={onUpload} hidden />
          </label>
          <span className="sk-wall-current">{wallName}</span>
        </div>

        <p className="sk-skin-desc">{skin.desc}</p>
      </div>

      <UIProvider feedback={feedbackChannel} theme={resolvedTheme} className={`sk-theme sk-skin-${skinId}`}
        style={searchCapture ? searchCapture.theme : searchReplay && 'identity' in searchReplay
          ? searchReplay.frames[0].presentation.theme
          : assemblyStudy || resolvedTheme === 'dark' ? assemblyTheme(resolvedTheme) : PT_BRIDGE}>
      <div className="sk-shell"
        data-wallpaper={noWallpaper ? 'none' : 'image'} style={shellStyle}>
        <div className="sk-shell-bg" aria-hidden="true">
          <div className="sk-shell-glow" />
          <div className="sk-shell-wall" />
        </div>

        <nav className="sk-rail" aria-label="主导航">
          <SelfCardPopover open={selfCardOpen} onOpenChange={setSelfCardOpen}
            onManageAccount={openManageAccount}>
            {/* The Popover owns open/close (its injected trigger handler);
                no onActivate here or the click toggles twice and re-closes. */}
            <Button actionId="rail.open-self" emphasis="quiet" appearance="identity" className="sk-rail-avatar"
              data-rail-self="true" aria-label="查看我的资料" aria-haspopup="dialog">
              <Avatar name="林" background="#2f6a50" {...geometry.avatar.navigation} />
            </Button>
          </SelfCardPopover>
          <div className="sk-rail-group">
            <button type="button"
              className={`sk-rail-icon${searchOpen ? ' is-active' : ''}`}
              aria-label={t('nav.search')}
              aria-haspopup="dialog"
              aria-expanded={searchOpen}
              data-global-search-trigger
              onClick={() => summonSearch('search')}>
              <Search size={19} strokeWidth={1.7} />
            </button>
            {RAIL_NAV.map(n => {
              const Icon = n.icon;
              return (
                <span key={n.key} className="sk-rail-entry">
                  <button type="button" className={`sk-rail-icon${railTab === n.key ? ' is-active' : ''}${n.peer ? ' sk-rail-peer' : ''}`}
                    aria-label={t(n.labelKey)} aria-current={railTab === n.key ? 'page' : undefined}
                    data-rail-target={n.key}
                    onClick={() => { clearReplayNavigation(); setRailTab(n.key); }}>
                    {n.peer ? <PeerRailGlyph size={19} /> : Icon ? <Icon size={19} strokeWidth={1.7} /> : null}
                  </button>
                  {n.key === 'chat' && chatUnread > 0 && (
                    <span className="sk-rail-badge" data-chat-unread={chatUnread}>
                      {chatUnread > 99 ? '99+' : chatUnread}
                    </span>
                  )}
                </span>
              );
            })}
          </div>
          <div className="sk-rail-middle">
            <RailPins onOpen={() => setRailTab('market')} />
            <span className="sk-rail-spacer" />
          </div>
          <div className="sk-rail-group">
            {pluginEntry.entryVisible && (
              <button type="button"
                className={`sk-rail-icon${railTab === 'market' ? ' is-active' : ''}`}
                data-rail-target="market"
                data-plugin-store-entry="true"
                aria-label={t('nav.apps')}
                aria-current={railTab === 'market' ? 'page' : undefined}
                title={t('nav.apps')}
                onClick={() => { clearReplayNavigation(); setRailTab('market'); }}>
                <LayoutGrid size={19} strokeWidth={1.7} />
              </button>
            )}
            <button type="button"
              className={`sk-rail-icon${railTab === 'settings' ? ' is-active' : ''}`}
              data-rail-target="settings"
              aria-label={t('nav.settings')} aria-current={railTab === 'settings' ? 'page' : undefined}
              onClick={() => { clearReplayNavigation(); setRailTab('settings'); }}>
              <Settings size={19} strokeWidth={1.7} />
            </button>
          </div>
        </nav>

        <main className="sk-feed">
          {/* No article-style page head on any surface: the outer rail names
              the place (aria-current), and each surface owns its own sub-bar
              (scope Segmented / settings tabs). A duplicated big title was
              rejected as a tiled-admin seam; see C22. */}

          {/* All three surfaces stay mounted so cross-surface state (e.g. the
              outer-rail unread badge) stays live; only the active pane shows. */}
          <div className="sk-feed-pane" data-pane-active={isChat ? 'true' : 'false'}>
            <ChatFeature navigation={chatNav} cancelledOpenId={cancelledOpenId}
              newChatSignal={newChatSignal} onUnreadTotal={setChatUnread}
              projection={chatProjection} onAnchorReady={acceptAnchor}
              onSearchReturn={searchReturnRequest && ['conversation', 'thread'].includes(
                searchReturnRequest.target.destination.kind) ? returnToSearch : undefined}
              onOpenMomentsProfile={openMomentsProfile} onOpenMoment={openMoment} />
          </div>
          <div className="sk-feed-pane" data-pane-active={railTab === 'peer' ? 'true' : 'false'}>
            <AgentFeature peerLocked catalog={aiCatalog} />
          </div>
          <div className="sk-feed-pane" data-pane-active={railTab === 'agent' ? 'true' : 'false'}>
            {new URLSearchParams(window.location.search).get('surface') === 'computer-use'
              ? <ComputerUsePrototypeScene />
              : new URLSearchParams(window.location.search).get('surface') === 'content-reel'
                ? <ContentReelScene />
                : new URLSearchParams(window.location.search).get('surface') === 'tool-permission'
                ? <ToolPermissionScene />
                : new URLSearchParams(window.location.search).get('surface') === 'agent-intervention'
                ? <AgentInterventionPrototypeScene />
                : new URLSearchParams(window.location.search).get('surface') === 'event-bus'
                ? <PluginEventPrototype />
                // The legacy standalone Agent surface (roster + rail dual
                // column) is retired: every Agent entry/deep link now opens
                // the same unified Peer rail. `navigation` keeps command-palette
                // create/profile deep links working inside the locked surface.
                : <AgentFeature peerLocked navigation={agentNav} onCommandCatalog={setCommandCatalog} catalog={aiCatalog} />}
          </div>
          <div className="sk-feed-pane" data-pane-active={railTab === 'moments' ? 'true' : 'false'}>
            <MomentsFeature navigation={momentsNav} projection={socialProjection}
              active={railTab === 'moments'} cancelledOpenId={cancelledOpenId} onAnchorReady={acceptAnchor}
              onSearchReturn={searchReturnRequest?.target.destination.kind === 'social' ? returnToSearch : undefined} />
          </div>
          <div className="sk-feed-pane" data-pane-active={railTab === 'market' ? 'true' : 'false'}>
            <MarketPane skinId={skinId} theme={resolvedTheme}
              onOpenAgent={() => setRailTab('agent')} onAddSourceInSettings={openPluginSettings}
              injectedApplets={INJECTED_APPLETS}
              renderAppRuntime={renderInjectedApplet} />
          </div>
          <div className="sk-feed-pane" data-pane-active={railTab === 'settings' ? 'true' : 'false'}>
            <SettingsFeature feedback={feedbackChannel} navigation={settingsNav} cancelledOpenId={cancelledOpenId} onAnchorReady={acceptAnchor}
              onSearchReturn={searchReturnRequest?.target.destination.kind === 'settings' ? returnToSearch : undefined}
              onOpenMarket={() => { clearReplayNavigation(); setRailTab('market'); }}
              onOpenAgentConfig={(agentId, capabilityId) => {
                clearReplayNavigation();
                setRailTab('agent');
                setAgentNav({
                  nonce: Date.now(),
                  kind: 'profile',
                  agentId,
                  profileTab: 'extensions',
                  highlightSelector: capabilityId
                    ? `[data-pt-agent-profile="${agentId}"] [data-pt-extension="${capabilityId}"]`
                    : undefined,
                });
              }}
              catalog={aiCatalog}
              setProviders={setProviders} onDefaultModel={setDefaultModel} onCommand={command => {
              clearReplayNavigation();
              if (command === 'new-chat') { setRailTab('chat'); setNewChatSignal(value => value + 1); }
              else if (command === 'search-messages' || command === 'open-command-menu') {
                summonSearch(command === 'open-command-menu' ? 'commands' : 'search');
              } else if (command === 'create-agent') {
                setRailTab('agent'); setAgentNav({ nonce: Date.now(), kind: 'create' });
              } else {
                const group = command === 'help-federation' || command === 'help-storage' ? 'advanced' : 'general';
                const section = command === 'help-security' ? 'privacy' : command === 'help-general' ? 'appearance'
                  : command === 'help-federation' ? 'network' : command === 'help-storage' ? 'storage' : 'account';
                setSettingsNav({ nonce: Date.now(), group, section });
              }
            }} />
          </div>
        </main>
      </div>

      {(!captureRequested || searchCapture || searchReplay) && <GlobalSearchOverlay
        key={searchMode === 'commands' ? 'commands' : searchReplay
          ? `${replayIdentity(searchReplay).captureId}:${replayIdentity(searchReplay).generation}`
          : searchCapture ? 'static-capture' : 'seed'}
        open={searchOpen}
        mode={searchMode}
        commandCatalog={commandCatalog}
        grammar={cmdGrammar}
        onClose={() => setSearchOpen(false)}
        sample={searchMode === 'search' ? searchCapture?.model : undefined}
        sampleLabels={searchMode === 'search' ? searchCapture?.labels : undefined}
        replay={searchMode === 'search' ? searchReplay : undefined}
        returnRequest={searchMode === 'search' ? replayReturnRequest : undefined}
        nextOpenId={() => ++openId.current}
        onRequestOpen={requestReplayOpen}
        onCancelOpen={cancelReplayOpen}
        onDiagnostic={setReplayDiagnostic}
        onNavigate={handleSearchNavigate} />}
      {searchReplay && !('identity' in searchReplay) && <output data-search-demo-label>原型示例数据</output>}
      {(loadDiagnostic || replayDiagnostic) && <output role="status" data-search-replay-host-diagnostic>{loadDiagnostic || replayDiagnostic}</output>}
      </UIProvider>
    </div>
  );
}
