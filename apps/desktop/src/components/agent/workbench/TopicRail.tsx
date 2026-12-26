import { IconButton } from '@peers-touch/ui';
import { useTranslation } from 'react-i18next';
import { useChatStore } from '../../../store/chat';
import {
  useActiveAgentSlice,
  useActiveAgentTopicSlice,
  useActiveChatSlice,
} from '../useActiveAgentStores';
import { AgentSidebar } from '../../AgentSidebar';
import { PanelToggleDock } from './PanelToggleDock';
import { WindowDragRegion } from '../../shell/WindowDragRegion';

interface TopicRailProps {
  collapsed: boolean;
  fullWidth?: boolean;
  onToggle: () => void;
  onOpenProfile: (agentName: string) => void;
  onOpenChat: (agentName: string) => void;
}

export function TopicRail({
  collapsed,
  fullWidth = false,
  onToggle,
  onOpenChat,
}: TopicRailProps) {
  const { t } = useTranslation('agent');
  const { selectedAgent, currentAgent } = useActiveAgentSlice((state) => ({
    selectedAgent: state.selectedAgent,
    currentAgent: state.agents.find((agent) => agent.name === state.selectedAgent),
  }));
  const newSession = useActiveChatSlice((state) => state.newSession);
  const { upsertTopics, topicCount } = useActiveAgentTopicSlice((state) => ({
    upsertTopics: state.upsertTopics,
    topicCount: currentAgent ? (state.topicsByAgentId[currentAgent.id]?.length || 0) : 0,
  }));

  const startNewTopic = () => {
    newSession();
    const chatState = useChatStore.getState();
    const draft = chatState.sessions.find(
      (session) => session.key === chatState.currentSessionKey,
    );
    if (currentAgent && draft) upsertTopics(currentAgent.id, [draft]);
    onOpenChat(selectedAgent);
  };

  if (collapsed) {
    return (
      <WindowDragRegion mode="self"><aside
        data-pt-topic-rail="collapsed"
        style={{
          width: 48,
          minWidth: 48,
          height: '100%',
          position: 'relative',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 4,
          padding: '12px 0 52px',
          background: 'transparent',
          boxSizing: 'border-box',
        }}
      >
        <IconButton
          actionId="agent.topic.start"
          iconId="message-square-plus"
          iconSize={16}
          label={t('agent.sidebar.startNewTopic')}
          emphasis="quiet"
          data-pt-agent-session-start
          onActivate={startNewTopic}
          style={{ width: 36, height: 36 }}
        />
        <IconButton
          actionId="agent.topic.expand"
          iconId="hash"
          iconSize={16}
          label={t('agent.sidebar.topicsCount', { count: topicCount })}
          emphasis="quiet"
          data-pt-agent-topics-expand
          onActivate={onToggle}
          style={{ width: 36, height: 36 }}
        />
        <span style={{ fontSize: 11, color: 'var(--pt-secondary)' }}>{topicCount}</span>
        <PanelToggleDock
          open={false}
          title={t('agent.chat.expandPanel')}
          onClick={onToggle}
        />
      </aside></WindowDragRegion>
    );
  }

  return (
    <aside
      data-pt-topic-rail="expanded"
      style={{
        width: fullWidth ? '100%' : 238,
        minWidth: fullWidth ? 0 : 238,
        height: '100%',
        position: 'relative',
        background: 'transparent',
        boxSizing: 'border-box',
        overflow: 'hidden',
        paddingBottom: 48,
      }}
    >
      <AgentSidebar
        onNavigateChat={() => onOpenChat(selectedAgent)}
        onToggleTopicRail={onToggle}
      />
      {!fullWidth && (
        <PanelToggleDock
          open
          title={t('agent.chat.collapsePanel')}
          onClick={onToggle}
        />
      )}
    </aside>
  );
}
