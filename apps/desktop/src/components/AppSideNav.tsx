import { useCallback, useEffect, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge, Button, IconButton, geometry } from '@peers-touch/ui';
import { WindowDragRegion } from './shell/WindowDragRegion';
import { UserProfilePopover, useUserAvatar } from './UserProfilePopover';
import { UserSquareAvatar } from './common/UserSquareAvatar';
import { useAgentStore } from '../store/agent';
import { useChatStore } from '../store/chat';
import { useNavigationBadgeStore } from '../store/navigationBadges';
import { openAgentChatSession } from '../utils/openAgentChatSession';
import type { Page, Navigation } from '../types/navigation';
import { markInteractionStarted } from '../kernel/frontendRuntimeProfiler';
import { getDesktopHostPolicy } from '../kernel/hostPolicy';
import { useSearchStore } from '../store/search';
import { searchActions } from '../runtimes/searchRuntime';
import { usePluginEntryStore } from '../store/pluginEntry';
import { OFFICIAL_STOREFRONT_PLUGIN_ID } from './settings/PluginSourcesSection';
import { PLUGIN_MARKET_ROUTE } from './plugin-market/pluginMarketProjection';
import { RailPins } from './shell/RailPins';

interface AppSideNavProps {
  page: Page;
  navigation: Navigation;
}

function PrimaryNavAnchor({ pageId, children }: { readonly pageId: string; readonly children: ReactNode }) {
  return (
    <span data-pt-primary-nav={pageId} style={{ display: 'contents' }}>
      {children}
    </span>
  );
}

/**
 * 小派 brand mark — the monochrome P template used by the macOS status item.
 * Geometry is source-locked to `src-tauri/icons/tray-icon-macos.svg` (the
 * cut-out P in a rounded tile). Rendered with currentColor so it inherits the
 * rail tile's inactive/active color; do not hand-derive the path.
 */
function PeerMark({ size = 20 }: { readonly size?: number }) {
  return (
    <svg
      data-pt-peer-mark
      width={size}
      height={size}
      viewBox="0 0 36 36"
      fill="currentColor"
      fillRule="evenodd"
      aria-hidden="true"
      focusable="false"
      style={{ display: 'block' }}
    >
      <path d="M9 1 H27 C31.418278 1 35 4.581722 35 9 V27 C35 31.418278 31.418278 35 27 35 H9 C4.581722 35 1 31.418278 1 27 V9 C1 4.581722 4.581722 1 9 1 Z M11 8 H19 C23.418278 8 26 10.581722 26 15 C26 19.418278 23.418278 22 19 22 H16 V28 H11 Z M16 12.5 V17.5 H19 C20.656854 17.5 21.5 16.656854 21.5 15 C21.5 13.343146 20.656854 12.5 19 12.5 Z" />
    </svg>
  );
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tagName = target.tagName.toLowerCase();
  return target.isContentEditable || tagName === 'input' || tagName === 'textarea' || tagName === 'select';
}

export function AppSideNav({ page, navigation }: AppSideNavProps) {
  const userAvatar = useUserAvatar();
  const { t, i18n } = useTranslation('layout');
  const searchOpen = useSearchStore((state) => state.open);
  const agents = useAgentStore((state) => state.agents);
  const selectedAgent = useAgentStore((state) => state.selectedAgent);
  const setAgentSurface = useAgentStore((state) => state.setAgentSurface);
  const newSession = useChatStore((state) => state.newSession);
  const chatUnreadTotal = useNavigationBadgeStore((state) => state.chatUnreadTotal);
  const momentsEnabled = getDesktopHostPolicy().nativeSocialEnabled;
  // D21 governed extension slot: the Settings switch controls visibility.
  // The destination is the intrinsic Desktop plugin module (the promoted
  // React market inside the shell), which is always present, so the entry is
  // independent of any storefront install. The standalone Lynx storefront
  // remains openable from Settings → Extensions and from the market's
  // installed-storefront tile. Separate slot from the primary anchors.
  const pluginEntryVisible = usePluginEntryStore((state) => state.entryVisible);
  const pluginStoreActive = page === PLUGIN_MARKET_ROUTE;

  // Applet surfaces open as dedicated applet pages, not as top-level rail
  // entries, until a coherent product entry and ownership model is set.
  const isPeerActive = page === 'peer';

  const navigatePrimary = useCallback((pageId: Page) => {
    markInteractionStarted('shell', `primary-nav:${pageId}`, { pageId });
    navigation.navigateTo(pageId);
  }, [navigation]);

  // The governed plugin slot opens the intrinsic in-shell plugin module.
  // Standalone Lynx storefront opening stays in Settings → Extensions.
  const openPluginStore = useCallback(() => {
    markInteractionStarted('shell', 'primary-nav:plugin-store', { pageId: PLUGIN_MARKET_ROUTE });
    navigation.navigateTo(PLUGIN_MARKET_ROUTE);
  }, [navigation]);

  // 小派 (Peer): the dedicated, locked personal-assistant surface. Resolve the
  // built-in Peer and open its session, then land on the `peer` page.
  const navigatePeer = useCallback(() => {
    markInteractionStarted('shell', 'primary-nav:peer', { pageId: 'peer' });
    const peer = agents.find((item) => item.builtinKey === 'peer')
      ?? agents.find((item) => item.isDefault);
    if (peer) {
      void openAgentChatSession(peer, {
        draftTitle: t('agent.sidebar.newTopic', { ns: 'agent' }),
        reason: 'global-peer-entry',
      });
    }
    navigation.navigateTo('peer');
  }, [agents, navigation, t]);

  // The generic multi-agent workbench remains reachable via deep links, the
  // command palette and keyboard shortcuts; its first-level rail anchor was
  // removed when the Peer unified rail gained the Agents perspective.

  const handleNewChat = useCallback(() => {
    const agent = agents.find((item) => item.name === selectedAgent);
    if (agent) {
      void openAgentChatSession(agent, {
        forceNew: true,
        draftTitle: t('agent.sidebar.newTopic', { ns: 'agent' }),
        reason: 'global-new-chat',
      });
      navigation.navigateTo('agent');
      return;
    }
    if (selectedAgent) setAgentSurface(selectedAgent, 'chat');
    newSession();
    navigation.navigateTo('agent');
  }, [agents, navigation, newSession, selectedAgent, setAgentSurface, t]);


  const handleNextAgent = useCallback(() => {
    if (agents.length === 0) return;
    const currentIndex = Math.max(0, agents.findIndex((agent) => agent.name === selectedAgent));
    const nextAgent = agents[(currentIndex + 1) % agents.length];
    void openAgentChatSession(nextAgent, {
      draftTitle: t('agent.sidebar.newTopic', { ns: 'agent' }),
      reason: 'next-agent',
    });
    navigation.navigateTo('agent');
  }, [agents, navigation, selectedAgent, t]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const mod = event.metaKey || event.ctrlKey;
      if (!mod) return;
      if (isEditableTarget(event.target)) return;

      const key = event.key.toLowerCase();
      if (key === 'n' && !event.shiftKey) {
        event.preventDefault();
        handleNewChat();
      } else if (key === 'j') {
        event.preventDefault();
        handleNextAgent();
      } else if (key === ',') {
        event.preventDefault();
        navigatePrimary('settings');
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleNewChat, handleNextAgent, navigatePrimary]);

  return (
    <WindowDragRegion><nav className="ds-rail" aria-label={t('layout.nav.primary')}>
      <UserProfilePopover>
        <Button actionId="rail.open-self" emphasis="quiet" appearance="identity" className="ds-rail-avatar"
          aria-label={t('layout.user.viewProfile')} aria-haspopup="dialog">
          <UserSquareAvatar remoteUrl={userAvatar.url} name={userAvatar.name} {...geometry.avatar.navigation} />
        </Button>
      </UserProfilePopover>

      <div className="ds-rail-group">
        <PrimaryNavAnchor pageId="search">
          <IconButton actionId="primary-nav.search" iconId="search" iconSize={19}
            label={t('layout.nav.search')} aria-haspopup="dialog"
            aria-expanded={searchOpen || undefined}
            onClick={() => searchActions.open(page, i18n.language)} />
        </PrimaryNavAnchor>

        <PrimaryNavAnchor pageId="peer">
          <Button actionId="primary-nav.peer" className="pt-icon-button ds-rail-peer"
            aria-label={t('layout.nav.peer')} title={t('layout.nav.peer')}
            aria-current={isPeerActive ? 'page' : undefined}
            onClick={navigatePeer}>
            <PeerMark size={22} />
          </Button>
        </PrimaryNavAnchor>

        <PrimaryNavAnchor pageId="chat">
          <span className="ds-rail-entry"
            data-pt-navigation-badge="chat"
            data-pt-unread-count={chatUnreadTotal}>
            <Badge count={chatUnreadTotal} tone="danger" label={t('layout.nav.chat')}>
              <IconButton actionId="primary-nav.chat" iconId="message-circle" iconSize={19}
                label={t('layout.nav.chat')} aria-current={page === 'chat' ? 'page' : undefined}
                onClick={() => navigatePrimary('chat')} />
            </Badge>
          </span>
        </PrimaryNavAnchor>

        {momentsEnabled && (
          <PrimaryNavAnchor pageId="moments">
            <IconButton actionId="primary-nav.moments" iconId="sparkles" iconSize={19}
              label={t('layout.nav.social')}
              aria-current={page === 'moments' ? 'page' : undefined}
              onClick={() => navigatePrimary('moments')} />
          </PrimaryNavAnchor>
        )}
      </div>

      <RailPins onOpen={(id) => navigatePrimary(`applet:${id}` as Page)} />

      <span className="ds-rail-spacer" />

      <div className="ds-rail-group">
        {pluginEntryVisible ? (
          <div
            data-pt-rail-plugin-entry={OFFICIAL_STOREFRONT_PLUGIN_ID}
            data-plugin-store-entry="true"
          >
            <IconButton actionId="primary-nav.plugins" iconId="blocks" iconSize={19}
              label={t('layout.nav.plugins')}
              aria-current={pluginStoreActive ? 'page' : undefined}
              onClick={openPluginStore} />
          </div>
        ) : null}
        <PrimaryNavAnchor pageId="settings">
          <IconButton actionId="primary-nav.settings" iconId="settings" iconSize={19}
            label={t('layout.nav.settings')}
            aria-current={page === 'settings' ? 'page' : undefined}
            onClick={() => navigatePrimary('settings')} />
        </PrimaryNavAnchor>
      </div>
    </nav></WindowDragRegion>
  );
}
