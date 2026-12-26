import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Drawer, IconButton } from '@peers-touch/ui';
import { useTranslation } from 'react-i18next';
import { useActiveAgentSlice } from '../useActiveAgentStores';
import { AgentRail } from './AgentRail';
import { ConversationRail } from './ConversationRail';
import { deriveAgentWorkbenchLayout } from './layout';
import { TopicRail } from './TopicRail';
import { PeerUnifiedWorkRail } from '../unified-rail/PeerUnifiedWorkRail';
import { CreateTaskDialog } from '../CreateTaskDialog';
import { usePageContext } from '../../../kernel/usePageContext';
import { useWorkbenchTabsStore } from '../../../store/workbenchTabs';
import { useChatStore } from '../../../store/chat';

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
  const [createTaskOpen, setCreateTaskOpen] = useState(false);
  const { navigation } = usePageContext();
  const directoryAgents = useActiveAgentSlice((state) => state.agents);
  const agentNameById = useMemo(
    () => new Map(directoryAgents.map(agent => [agent.id, agent.name])),
    [directoryAgents],
  );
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

  const openAgentById = useCallback(
    (agentId: string, surface: 'chat' | 'profile' = 'chat') => {
      const name = agentNameById.get(agentId) ?? agentId;
      openSurface(name, surface);
    },
    [agentNameById, openSurface],
  );

  // Open a specific conversation from the unified feed. The chat store keys
  // sessions by the Station conversation id (== D2-B topic id), so selecting
  // the exact key restores that thread; first scope the workbench to its agent.
  const openTopicById = useCallback(
    (agentId: string, topicId: string) => {
      openAgentById(agentId, 'chat');
      void useChatStore.getState().selectSession(topicId);
    },
    [openAgentById],
  );

  const toggleTopicRail = useCallback(() => {
    if (layout.narrow && !topicRailOpen) setAgentRailOpen(false);
    setTopicRailOpen((open) => !open);
  }, [layout.narrow, topicRailOpen, setAgentRailOpen]);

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
        // The workbench shares the shell's continuous L1 frame base; opaque
        // legacy container paint broke the rail/column seam across surfaces.
        background: 'transparent',
        color: 'var(--pt-text)',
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
        peerLocked ? (
          <PeerUnifiedWorkRail
            collapsed={layout.topicRail === 'collapsed'}
            onToggleCollapse={toggleTopicRail}
            onOpenTask={() => void navigation.navigateTo('tasks')}
            onNewTask={() => setCreateTaskOpen(true)}
            onOpenTopic={(agentId, topicId) => openTopicById(agentId, topicId)}
            onOpenAgentChat={(agentId) => openAgentById(agentId, 'chat')}
            onOpenAgentProfile={(agentId) => openAgentById(agentId, 'profile')}
            onNewConversation={(agentId) => openAgentById(agentId, 'chat')}
          />
        ) : (
          <TopicRail
            collapsed={layout.topicRail === 'collapsed'}
            onToggle={toggleTopicRail}
            onOpenProfile={(agentName) => openSurface(agentName, 'profile')}
            onOpenChat={(agentName) => openSurface(agentName, 'chat')}
          />
        )
      ) : null}
      <div style={{
        flex: 1, minWidth: 0, minHeight: 0,
        display: layout.ultraNarrow && mobileTopicsOpen ? 'none' : 'flex',
        flexDirection: 'column',
      }}>
        {layout.ultraNarrow && currentSurface === 'chat' && (
          <div style={{ display: 'flex', padding: 4 }}>
            <IconButton
              actionId="agent.mobile.topics-back"
              iconId="arrow-left"
              iconSize={18}
              label={t('agent.sidebar.back')}
              emphasis="quiet"
              density="comfortable"
              data-pt-agent-mobile-back
              onActivate={() => setMobileTopicsOpen(true)}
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
            <IconButton
              actionId="agent.mobile.switch"
              iconId="list"
              iconSize={18}
              label={t('agent.sidebar.switchAgent')}
              emphasis="quiet"
              density="comfortable"
              data-pt-agent-mobile-switch
              onActivate={() => {
                if (peerLocked) {
                  onSwitchAgents?.();
                  return;
                }
                setMobileAgentsOpen(true);
              }}
            />
            <IconButton
              actionId="agent.mobile.topics-close"
              iconId="arrow-left"
              iconSize={18}
              label={t('agent.sidebar.back')}
              emphasis="quiet"
              density="comfortable"
              onActivate={() => setMobileTopicsOpen(false)}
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
          side="left"
          width={Math.min(320, width)}
          title={t('agent.sidebar.switchAgent')}
          onDismiss={() => setMobileAgentsOpen(false)}
          contentStyle={{ padding: 0 }}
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
      <CreateTaskDialog
        open={createTaskOpen}
        onClose={() => setCreateTaskOpen(false)}
      />
    </div>
  );
}
