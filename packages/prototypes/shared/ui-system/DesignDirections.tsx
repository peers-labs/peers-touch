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
import { useEffect, useState, type CSSProperties, type ChangeEvent } from 'react';
import {
  Search, MessageCircle, Sparkles, Settings, Bot,
  Upload, ImageIcon,
  type LucideIcon,
} from 'lucide-react';
import { Avatar, Button, UIProvider, geometry, northStarVariables } from '@peers-touch/ui';
import { SettingsFeature } from './settings/SettingsFeature';
import { INITIAL_PROVIDERS, modelKey } from './ai-catalog';
import type { SettingsNavigationRequest } from './settings/SettingsFeature';
import { ChatFeature } from './chat/ChatFeature';
import type { ChatNavigationRequest } from './chat/ChatFeature';
import { AgentFeature } from './agent/AgentFeature';
import type { AgentCommandCatalog, AgentNavigationRequest } from './agent/types';
import { MomentsFeature, type MomentsNavigationRequest } from './moments/MomentsFeature';
import { MOMENT_SEEDS } from './moments/moments-data';
import { GlobalSearchOverlay } from './search/GlobalSearchOverlay';
import type { GlobalSearchTarget } from './search/GlobalSearchOverlay';
import { NotificationBell } from './notifications/NotificationBell';
import { SelfCardPopover } from './SelfCardPopover';
import { makeTranslate, usePrefs } from './prefs';
import './design-directions.css';

type Skin = { id: string; name: string; desc: string };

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

type RailTab = 'moments' | 'chat' | 'agent' | 'settings';
const RAIL_NAV: { icon: LucideIcon; key: RailTab; labelKey: 'tab.chats' | 'nav.moments' | 'nav.agent' }[] = [
  { icon: MessageCircle, key: 'chat', labelKey: 'tab.chats' },
  { icon: Bot, key: 'agent', labelKey: 'nav.agent' },
  { icon: Sparkles, key: 'moments', labelKey: 'nav.moments' },
];

export function DesignDirections({ assemblyStudy = false }: { assemblyStudy?: boolean }) {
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
    // Union of two independent deep links: the Agent state route pins the
    // agent tab, while the assembly drawer study pins chat; otherwise moments.
    if (['agent', 'next-agent'].includes(params.get('state') ?? '')) return 'agent';
    if (assemblyStudy || params.get('drawer') === 'assembly') return 'chat';
    return 'moments';
  });
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchMode, setSearchMode] = useState<'search' | 'commands'>('search');
  const [agentNav, setAgentNav] = useState<AgentNavigationRequest | null>(null);
  const [commandCatalog, setCommandCatalog] = useState<AgentCommandCatalog>({ agents: [], topics: [] });
  const [chatNav, setChatNav] = useState<ChatNavigationRequest | null>(null);
  const [newChatSignal, setNewChatSignal] = useState(0);
  const [chatUnread, setChatUnread] = useState(0);
  const [settingsNav, setSettingsNav] = useState<SettingsNavigationRequest | null>(null);
  // The rail identity tile opens a FLOATING identity card (never a page
  // navigation); its manage action routes into Settings › Account.
  const [selfCardOpen, setSelfCardOpen] = useState(false);
  const openManageAccount = () => {
    setRailTab('settings');
    setSettingsNav({ nonce: Date.now(), group: 'general', section: 'account' });
  };
  // Cross-surface identity navigation: identity cards opened from chat route
  // into the moments profile (or the profile of a specific moment's author).
  const [momentsNav, setMomentsNav] = useState<MomentsNavigationRequest | null>(null);
  const openMomentsProfile = (name: string) => {
    setRailTab('moments');
    setMomentsNav({ nonce: Date.now(), kind: 'profile', name });
  };
  const openMoment = (momentId: string) => {
    const author = MOMENT_SEEDS.find(post => post.id === momentId)?.author;
    if (author) openMomentsProfile(author);
  };
  const prefs = usePrefs();
  const [providers, setProviders] = useState(INITIAL_PROVIDERS);
  const [defaultModel, setDefaultModel] = useState(modelKey('openai', 'gpt-5.4'));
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
        setSearchMode(event.shiftKey && event.key.toLowerCase() === 'k' ? 'commands' : 'search');
        setSearchOpen(open => !open);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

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
        setRailTab('settings');
      } else if (event.key === 'n' || event.key === 'N') {
        event.preventDefault();
        setRailTab('chat');
        setNewChatSignal(n => n + 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Route a search result back to its owning object surface.
  const handleSearchNavigate = (target: GlobalSearchTarget) => {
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

      <UIProvider theme={resolvedTheme} className={`sk-theme sk-skin-${skinId}`}
        style={assemblyStudy || resolvedTheme === 'dark' ? assemblyTheme(resolvedTheme) : PT_BRIDGE}>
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
              onClick={() => { setSearchMode('search'); setSearchOpen(true); }}>
              <Search size={19} strokeWidth={1.7} />
            </button>
            {RAIL_NAV.map(n => {
              const Icon = n.icon;
              return (
                <span key={n.key} className="sk-rail-entry">
                  <button type="button" className={`sk-rail-icon${railTab === n.key ? ' is-active' : ''}`}
                    aria-label={t(n.labelKey)} aria-current={railTab === n.key ? 'page' : undefined}
                    data-rail-target={n.key}
                    onClick={() => setRailTab(n.key)}>
                    <Icon size={19} strokeWidth={1.7} />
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
          <span className="sk-rail-spacer" />
          <div className="sk-rail-group">
            <NotificationBell />
            <button type="button"
              className={`sk-rail-icon${railTab === 'settings' ? ' is-active' : ''}`}
              data-rail-target="settings"
              aria-label={t('nav.settings')} aria-current={railTab === 'settings' ? 'page' : undefined}
              onClick={() => setRailTab('settings')}>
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
            <ChatFeature navigation={chatNav} newChatSignal={newChatSignal} onUnreadTotal={setChatUnread}
              onOpenMomentsProfile={openMomentsProfile} onOpenMoment={openMoment} />
          </div>
          <div className="sk-feed-pane" data-pane-active={railTab === 'agent' ? 'true' : 'false'}>
            <AgentFeature navigation={agentNav} onCommandCatalog={setCommandCatalog} catalog={aiCatalog} />
          </div>
          <div className="sk-feed-pane" data-pane-active={railTab === 'moments' ? 'true' : 'false'}>
            <MomentsFeature navigation={momentsNav} />
          </div>
          <div className="sk-feed-pane" data-pane-active={railTab === 'settings' ? 'true' : 'false'}>
            <SettingsFeature navigation={settingsNav} catalog={aiCatalog}
              setProviders={setProviders} onDefaultModel={setDefaultModel} onCommand={command => {
              if (command === 'new-chat') { setRailTab('chat'); setNewChatSignal(value => value + 1); }
              else if (command === 'search-messages' || command === 'open-command-menu') {
                setSearchMode(command === 'open-command-menu' ? 'commands' : 'search'); setSearchOpen(true);
              } else if (command === 'create-agent') {
                setRailTab('agent'); setAgentNav({ nonce: Date.now(), kind: 'create' });
              } else {
                const group = command === 'help-federation' ? 'network' : command === 'help-storage' ? 'advanced' : 'general';
                const section = command === 'help-security' ? 'privacy' : command === 'help-general' ? 'appearance'
                  : command === 'help-federation' ? 'federation' : command === 'help-storage' ? 'storage' : 'account';
                setSettingsNav({ nonce: Date.now(), group, section });
              }
            }} />
          </div>
        </main>
      </div>

      <GlobalSearchOverlay
        open={searchOpen}
        mode={searchMode}
        commandCatalog={commandCatalog}
        grammar={cmdGrammar}
        onClose={() => setSearchOpen(false)}
        onNavigate={handleSearchNavigate} />
      </UIProvider>
    </div>
  );
}
