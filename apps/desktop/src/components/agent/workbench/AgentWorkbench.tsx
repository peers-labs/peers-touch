import { useCallback, useEffect, useRef, useState } from 'react';
import { ActionIcon } from '@lobehub/ui';
import { Drawer, theme } from 'antd';
import { ArrowLeft, List } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useActiveAgentSlice } from '../useActiveAgentStores';
import { AgentRail } from './AgentRail';
import { ConversationRail } from './ConversationRail';
import { deriveAgentWorkbenchLayout } from './layout';
import { TopicRail } from './TopicRail';
import { useWorkbenchTabsStore } from '../../../store/workbenchTabs';

export function AgentWorkbench({
  peerLocked = false,
  onSwitchAgents,
}: {
  /**
   * Dedicated 小派 surface: hide the multi-agent roster rail and keep the
   * workbench locked to the built-in Peer. Other agents live on the generic
   * `agent` page; `onSwitchAgents` routes narrow-screen switching there.
   */
  peerLocked?: boolean;
  onSwitchAgents?: () => void;
}) {
  const { t } = useTranslation('agent');
  const { token } = theme.useToken();
  const rootRef = useRef<HTMLDivElement>(null);
  const previousNarrowRef = useRef<boolean | null>(null);
  const [width, setWidth] = useState(1200);
  const [topicRailOpen, setTopicRailOpen] = useState(true);
  const [mobileTopicsOpen, setMobileTopicsOpen] = useState(false);
  const [mobileAgentsOpen, setMobileAgentsOpen] = useState(false);
  const {
    selectedAgent,
    currentSurface,
    agentRailOpen,
    setSelectedAgent,
    setAgentSurface,
    setAgentRailOpen,
  } = useActiveAgentSlice((state) => ({
    selectedAgent: state.selectedAgent,
    currentSurface: state.agentSurfaces[state.selectedAgent] || 'chat',
    agentRailOpen: state.agentRosterOpen,
    setSelectedAgent: state.setSelectedAgent,
    setAgentSurface: state.setAgentSurface,
    setAgentRailOpen: state.setAgentRosterOpen,
  }));
  const panelOpen = useWorkbenchTabsStore(state => state.panelOpen);
  // The Peer surface never reserves the roster column regardless of the
  // shared roster-open flag used by the generic agent workbench.
  const effectiveAgentRailOpen = peerLocked ? false : agentRailOpen;
  const layout = deriveAgentWorkbenchLayout(width - (panelOpen ? 284 : 0), effectiveAgentRailOpen, topicRailOpen);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const updateWidth = (nextWidth: number) => {
      if (nextWidth <= 0) return;
      const nextLayout = deriveAgentWorkbenchLayout(
        nextWidth,
        effectiveAgentRailOpen,
        topicRailOpen,
      );
      const previousNarrow = previousNarrowRef.current;
      previousNarrowRef.current = nextLayout.narrow;
      setWidth(nextWidth);
      if (nextLayout.narrow && previousNarrow !== true) {
        setAgentRailOpen(false);
        setTopicRailOpen(false);
      }
    };
    updateWidth(root.getBoundingClientRect().width);
    const observer = new ResizeObserver(([entry]) => updateWidth(entry.contentRect.width));
    observer.observe(root);
    return () => observer.disconnect();
  }, [effectiveAgentRailOpen, setAgentRailOpen, topicRailOpen]);

  const openSurface = useCallback(
    (agentName: string, surface: 'chat' | 'profile') => {
      const name = agentName || selectedAgent;
      if (!name) return;
      if (name !== selectedAgent) setSelectedAgent(name);
      setAgentSurface(name, surface);
      setMobileTopicsOpen(false);
      setMobileAgentsOpen(false);
    },
    [selectedAgent, setAgentSurface, setSelectedAgent],
  );

  return (
    <div
      ref={rootRef}
      data-v1-agent-workbench
      data-pt-agent-workbench
      data-pt-agent-layout={layout.ultraNarrow ? 'ultra-narrow' : layout.narrow ? 'narrow' : 'wide'}
      style={{
        width: '100%',
        height: '100%',
        minWidth: 0,
        minHeight: 0,
        position: 'relative',
        display: 'flex',
        overflow: 'hidden',
        background: token.colorBgContainer,
        color: token.colorText,
      }}
    >
      {!peerLocked && !layout.ultraNarrow && <AgentRail
        collapsed={layout.agentRail === 'collapsed'}
        onToggle={() => {
          if (layout.narrow && !agentRailOpen) setTopicRailOpen(false);
          setAgentRailOpen(!agentRailOpen);
        }}
        onOpenProfile={(agentName) => openSurface(agentName, 'profile')}
      />}
      {!layout.ultraNarrow && currentSurface === 'chat' ? (
        <TopicRail
          collapsed={layout.topicRail === 'collapsed'}
          onToggle={() => {
            if (layout.narrow && !topicRailOpen) setAgentRailOpen(false);
            setTopicRailOpen((open) => !open);
          }}
          onOpenProfile={(agentName) => openSurface(agentName, 'profile')}
          onOpenChat={(agentName) => openSurface(agentName, 'chat')}
        />
      ) : null}
      <div style={{
        flex: 1, minWidth: 0, minHeight: 0,
        display: layout.ultraNarrow && mobileTopicsOpen ? 'none' : 'flex',
        flexDirection: 'column',
      }}>
        {layout.ultraNarrow && currentSurface === 'chat' && (
          <div style={{ display: 'flex', padding: 4 }}>
            <ActionIcon
              data-pt-agent-mobile-back
              icon={ArrowLeft}
              title={t('agent.sidebar.back')}
              onClick={() => setMobileTopicsOpen(true)}
              size={{ blockSize: 44, size: 18 }}
            />
          </div>
        )}
        <ConversationRail
          narrow={layout.narrow}
          onOpenChat={(agentName) => openSurface(agentName, 'chat')}
        />
      </div>
      {layout.ultraNarrow && mobileTopicsOpen && currentSurface === 'chat' && (
        <div data-pt-agent-mobile-topics style={{
          flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column',
        }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', padding: 4 }}>
            <ActionIcon
              data-pt-agent-mobile-switch
              icon={List}
              title={t('agent.sidebar.switchAgent')}
              onClick={() => {
                if (peerLocked) {
                  onSwitchAgents?.();
                  return;
                }
                setMobileAgentsOpen(true);
              }}
              size={{ blockSize: 44, size: 18 }}
            />
            <ActionIcon
              icon={ArrowLeft}
              title={t('agent.sidebar.back')}
              onClick={() => setMobileTopicsOpen(false)}
              size={{ blockSize: 44, size: 18 }}
            />
          </div>
          <TopicRail
            collapsed={false}
            fullWidth
            onToggle={() => setMobileTopicsOpen(false)}
            onOpenProfile={(name) => openSurface(name, 'profile')}
            onOpenChat={(name) => openSurface(name, 'chat')}
          />
        </div>
      )}
      {!peerLocked && (
        <Drawer
          open={layout.ultraNarrow && mobileAgentsOpen}
          placement="left"
          width={Math.min(320, width)}
          title={t('agent.sidebar.switchAgent')}
          onClose={() => setMobileAgentsOpen(false)}
          getContainer={false}
          destroyOnClose
          styles={{ body: { padding: 0 } }}
        >
          <AgentRail
            collapsed={false}
            onToggle={() => setMobileAgentsOpen(false)}
            onSelectAgent={(agent) => {
              setAgentSurface(agent.name, 'chat');
              setMobileAgentsOpen(false);
              setMobileTopicsOpen(true);
            }}
            onOpenProfile={(name) => openSurface(name, 'profile')}
          />
        </Drawer>
      )}
    </div>
  );
}
