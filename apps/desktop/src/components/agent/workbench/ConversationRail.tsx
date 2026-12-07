import { useEffect, useRef, useState } from 'react';
import { ConversationWorkspace } from './ConversationWorkspace';
import { ChatPage } from '../../../pages/ChatPage';
import { AgentProfilePage } from '../../../pages/AgentProfilePage';
import { useActiveAgentSlice } from '../useActiveAgentStores';
import { PortalPanel, PORTAL_MAX_WIDTH } from '../../portal/PortalPanel';
import { MIN_CHAT_COLUMN_WIDTH, useWorkbenchTabsStore } from '../../../store/workbenchTabs';
import { WorkbenchPanel } from './WorkbenchPanel';
import { AtelierPlaceholder } from './AtelierPlaceholder';

interface ConversationRailProps {
  narrow: boolean;
  onOpenChat: (agentName: string) => void;
}

export function ConversationRail({
  narrow,
  onOpenChat,
}: ConversationRailProps) {
  const { selectedAgent, currentSurface } = useActiveAgentSlice((state) => ({
    selectedAgent: state.selectedAgent,
    currentSurface: state.agentSurfaces[state.selectedAgent] || 'chat',
  }));
  const [profileMounted, setProfileMounted] = useState(
    currentSurface === 'profile',
  );
  const railRef = useRef<HTMLElement | null>(null);
  const [railWidth, setRailWidth] = useState<number | null>(null);
  const panelOpen = useWorkbenchTabsStore((state) => state.panelOpen);
  const panelWidth = useWorkbenchTabsStore((state) => state.panelWidth);
  const portalOverlay = narrow || railWidth === null
    || railWidth < MIN_CHAT_COLUMN_WIDTH + (panelOpen ? panelWidth : 0) + PORTAL_MAX_WIDTH;

  useEffect(() => {
    if (currentSurface === 'profile') setProfileMounted(true);
  }, [currentSurface]);

  useEffect(() => {
    const rail = railRef.current;
    if (!rail) return undefined;
    setRailWidth(rail.getBoundingClientRect().width);
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setRailWidth(entry.contentRect.width);
    });
    observer.observe(rail);
    return () => observer.disconnect();
  }, []);

  return (
    <main
      ref={railRef}
      data-pt-conversation-rail
      data-pt-agent-surface={currentSurface}
      style={{
        flex: 1,
        minWidth: 0,
        minHeight: 0,
        position: 'relative',
        display: 'flex',
        background: 'var(--pt-reading)',
      }}
    >
      <ConversationWorkspace preferredWidth={panelWidth}
        panel={currentSurface === 'chat' && panelOpen ? geometry => <WorkbenchPanel geometry={geometry} /> : undefined}>
        <div
          data-pt-agent-chat-frame
          aria-hidden={currentSurface !== 'chat'}
          style={{
            display: currentSurface === 'chat' ? 'flex' : 'none',
            flex: 1,
            minWidth: 0,
            minHeight: 0,
            flexDirection: 'column',
          }}
        >
          <ChatPage narrow={narrow} />
        </div>
        {(profileMounted || currentSurface === 'profile') && (
          <div
            data-pt-agent-profile-frame
            aria-hidden={currentSurface !== 'profile'}
            style={{
              display: currentSurface === 'profile' ? 'flex' : 'none',
              flex: 1,
              minWidth: 0,
              minHeight: 0,
              flexDirection: 'column',
            }}
          >
            <AgentProfilePage
              agentName={selectedAgent}
              onBack={() => onOpenChat(selectedAgent)}
              embedded
            />
          </div>
        )}
        {currentSurface === 'atelier' && (
          <div
            data-pt-agent-atelier-frame
            aria-hidden={false}
            style={{
              display: 'flex',
              flex: 1,
              minWidth: 0,
              minHeight: 0,
              flexDirection: 'column',
            }}
          >
            <AtelierPlaceholder agentName={selectedAgent} />
          </div>
        )}
      </ConversationWorkspace>
      {currentSurface === 'chat' && <PortalPanel artifactsOnly overlay={portalOverlay} />}
    </main>
  );
}
