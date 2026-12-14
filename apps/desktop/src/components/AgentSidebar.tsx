import { AgentTopicRail } from '@peers-touch/ui-composite';
import { compareAgentTaskPlacement } from '@peers-touch/client-chat-core/agent-task-placement';
import { useTranslation } from 'react-i18next';
import { resolveI18nValue } from '../i18n';
import { openAgentChatSession } from '../services/openAgentChatSession';
import { useChatStore } from '../store/chat';
import type { AgentTopic } from '../store/agentTopics';
import { useSessionStore } from '../store/session';
import {
  useActiveAgentSlice, useActiveAgentTopicSlice, useActiveChatSlice,
} from './agent/useActiveAgentStores';

// Stable empty reference: a per-selector `[]` would defeat shallow equality
// and make useSyncExternalStore re-render in a loop for agents without topics.
const EMPTY_TOPICS: readonly AgentTopic[] = [];

const railKeys: Record<string, string> = {
  'agent.common.cancel': 'common.action.cancel',
  'agent.common.delete': 'common.action.delete',
  'agent.common.collapse': 'agent.chat.collapsePanel',
  'agent.common.expand': 'agent.chat.expandPanel',
  'agent.common.pinned': 'agent.sidebar.pinnedSection',
  'agent.date.today': 'agent.sidebar.dateGroup.today',
  'agent.date.yesterday': 'agent.sidebar.dateGroup.yesterday',
  'agent.date.week': 'agent.sidebar.dateGroup.thisWeek',
  'agent.date.month': 'agent.sidebar.dateGroup.thisMonth',
  'agent.topic.count': 'agent.sidebar.topicsCount',
  'agent.topic.new': 'agent.sidebar.newTopic',
  'agent.topic.empty': 'agent.sidebar.noTopics',
  'agent.topic.search': 'agent.sidebar.searchTopics',
  'agent.topic.actions': 'agent.sidebar.topicActions',
  'agent.topic.pin': 'agent.sidebar.menu.pin',
  'agent.topic.unpin': 'agent.sidebar.menu.unpin',
  'agent.topic.rename': 'agent.sidebar.menu.rename',
  'agent.topic.batch.select': 'agent.sidebar.batchDelete.select',
  'agent.topic.batch.selectAll': 'agent.sidebar.batchDelete.selectAll',
  'agent.topic.batch.empty': 'agent.sidebar.batchDelete.empty',
  'agent.topic.batch.deleteSelected': 'agent.sidebar.batchDelete.deleteSelected',
  'agent.topic.delete.title': 'agent.sidebar.batchDelete.title',
  'agent.topic.delete.content': 'agent.sidebar.batchDelete.content',
};

/** Only projects the existing runtime stores and forwards original commands. */
export function AgentSidebar({
  onNavigateChat,
  onToggleTopicRail,
}: {
  onNavigateChat?: () => void;
  onToggleTopicRail?: () => void;
}) {
  const { t } = useTranslation(['agent', 'common']);
  const currentAgent = useActiveAgentSlice(state => state.agents.find(agent => agent.name === state.selectedAgent));
  const { currentSessionKey, sessions, selectSession } = useActiveChatSlice(state => ({
    currentSessionKey: state.currentSessionKey, sessions: state.sessions, selectSession: state.selectSession,
  }));
  const { topics, loading, loadError, createDraftTopic, deleteTopics, renameTopic, pinTopic } =
    useActiveAgentTopicSlice(state => ({
      topics: currentAgent ? state.topicsByAgentId[currentAgent.id] ?? EMPTY_TOPICS : EMPTY_TOPICS,
      loading: currentAgent ? state.loadingAgentIds[currentAgent.id] : false,
      loadError: currentAgent ? state.loadErrorsByAgentId[currentAgent.id] : undefined,
      createDraftTopic: state.createDraftTopic, deleteTopics: state.deleteTopics,
      renameTopic: state.renameTopic, pinTopic: state.pinTopic,
    }));
  const startTopic = () => {
    if (!currentAgent) return;
    const draft = createDraftTopic(currentAgent.id, currentAgent.name, t('agent.sidebar.newTopic'));
    void selectSession(draft.key, draft);
    onNavigateChat?.();
  };
  const remove = async (ids: readonly string[]) => {
    if (!currentAgent) throw new Error('search.error.resourceUnavailable');
    const epoch = useSessionStore.getState().sessionEpoch;
    const selected = currentSessionKey;
    await deleteTopics([...ids]);
    if (useSessionStore.getState().sessionEpoch !== epoch) return;
    const currentDeleted = ids.includes(useChatStore.getState().currentSessionKey);
    await useChatStore.getState().purgeSessions([...ids]);
    if (useSessionStore.getState().sessionEpoch !== epoch
      || !currentDeleted || useChatStore.getState().currentSessionKey !== '' || !ids.includes(selected)) return;
    const state = useChatStore.getState();
    const remaining = state.sessions.find(topic => (topic.agent_name === currentAgent.id
      || topic.agent_name === currentAgent.name) && !ids.includes(topic.key));
    if (remaining) await selectSession(remaining.key, remaining);
    else startTopic();
  };
  return <AgentTopicRail
    key={currentAgent?.id ?? 'no-agent'}
    topicCount={topics.length}
    topics={topics.map(topic => ({
      id: topic.key, title: resolveI18nValue(topic.title), pinned: topic.pinned,
      createdAt: topic.created_at, sortOrder: topic.sort_order,
    }))}
    selectedTopicId={currentSessionKey}
    collapsed={false} fullWidth
    comparePlacement={compareAgentTaskPlacement}
    // The sync line is in-flow and would push established rows; only show it
    // for the very first projection when there is no list to preserve.
    syncingLabel={loading && topics.length === 0 ? t('agent.sidebar.topicSyncing') : undefined}
    errorLabel={loadError ? `${t('agent.sidebar.topicLoadFailed')} · ${t('agent.sidebar.retryTopicLoad')}` : undefined}
    onRetry={() => {
      if (currentAgent) void openAgentChatSession(currentAgent, {
        forceReload: true, draftTitle: t('agent.sidebar.newTopic'), reason: 'topic-rail-retry',
      }).catch(() => undefined);
    }}
    t={(key, vars) => {
      const translated = railKeys[key] ?? key;
      return t(translated, { count: topics.length, ...vars,
        ns: translated.startsWith('common.') ? 'common' : 'agent' });
    }}
    onToggle={onToggleTopicRail ?? (() => {})}
    onSelect={id => {
      const topic = sessions.find(item => item.key === id) ?? topics.find(item => item.key === id);
      if (topic) void selectSession(topic.key, topic);
      onNavigateChat?.();
    }}
    onNewTopic={startTopic}
    onRename={renameTopic} onPin={pinTopic} onDelete={remove}
  />;
}
