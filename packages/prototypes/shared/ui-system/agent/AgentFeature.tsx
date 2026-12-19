/**
 * AgentFeature — the Agent module surface for the Frontend Eles desktop
 * frame.
 *
 * It owns only surface-level state (selection, rail collapse, local seed
 * mutations, drawer routing) and composes the rails from peers-ui primitives.
 * A "task" is not a separate construct here: starting work means creating a
 * new conversation topic in the topic rail, so there is a single Agents
 * surface:
 *
 *   roster 230/48 · topic rail 238/48 · conversation · workbench
 *
 * Below the narrow breakpoint the rails become mutually exclusive; below
 * ultra-narrow both leave the reading path and open as transient Drawers.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Drawer, Flex, Heading, Icon, IconButton } from '@peers-touch/ui';
import { ConversationWorkspace } from './workbench/ConversationWorkspace';
import { makeTranslate, usePrefs } from '../prefs';
import type { AiCatalog } from '../ai-catalog';
import { SEED_AGENTS } from './agent-data';
import { ConversationPane } from './conversation/ConversationPane';
import { OutputOpenContext } from './conversation/output-open-context';
import { useConversations } from './conversation/useConversations';
import { documentsForAgent, extensionsForAgent } from './profile/profile-data';
import type { ExtensionRecord, ProfileDocuments } from './profile/types';
import { WORKSPACE_CHOICES } from './conversation/composer-data';
import { draftId } from './conversation/composer-state';
import { deriveLayout, useContainerWidth } from './hooks';
import { AgentRoster } from './AgentRoster';
import { TopicRail } from './TopicRail';
import { WorkTreeRail } from './work-tree/WorkTreeRail';
import { NavRailHeader } from './work-tree/NavRailHeader';
import { NewTaskDialog } from './work-tree/NewTaskDialog';
import { useWorkTreePreference } from './work-tree/useWorkTreePreference';
import { Workbench } from './workbench/Workbench';
import { useWorkbench } from './workbench/useWorkbench';
import { AgentProfile } from './profile/AgentProfile';
import { useTaskLedger } from './tasks/useTaskLedger';
import { TaskQuestionStreamCard } from './tasks/TaskQuestionStreamCard';
import {
  type AgentRecord, type AgentSurface, type AgentCommandCatalog, type AgentNavigationRequest,
} from './types';
import './agent.css';

type DrawerKind = 'agents' | 'topics' | null;

const PEER_AGENT_ID = SEED_AGENTS.find(agent => agent.systemOwned)?.id ?? SEED_AGENTS[0].id;

export function AgentFeature({ navigation, onCommandCatalog, catalog, peerLocked = false }: {
  navigation?: AgentNavigationRequest | null;
  onCommandCatalog?: (catalog: AgentCommandCatalog) => void;
  catalog: AiCatalog;
  /** Peer primary entry: lock to the system-owned 小派 and hide the roster. */
  peerLocked?: boolean;
}) {
  const prefs = usePrefs();
  const t = makeTranslate(prefs.locale);
  const { ref, width } = useContainerWidth<HTMLDivElement>();

  const [agents, setAgents] = useState<readonly AgentRecord[]>(SEED_AGENTS);
  const [selectedAgentId, setSelectedAgentId] = useState(peerLocked ? PEER_AGENT_ID : SEED_AGENTS[0].id);
  const [agentRailOpen, setAgentRailOpen] = useState(true);
  const [topicRailOpen, setTopicRailOpen] = useState(true);
  const [drawer, setDrawer] = useState<DrawerKind>(null);
  const [surface, setSurface] = useState<AgentSurface>('chat');
  const [newAgent, setNewAgent] = useState<AgentRecord | null>(null);
  const [bindings, setBindings] = useState<Record<string, ExtensionRecord[]>>({});
  const [documents, setDocuments] = useState<Record<string, ProfileDocuments>>({});
  // Overlay preference is independent of left-rail/conversation layout.
  const workbenchState = useWorkbench();
  // AI-employee task ledger (proposed `tasks` dock + shared stream question).
  const taskLedger = useTaskLedger();
  // Stage-A work-tree vs timeline preference, scoped per agent and persisted.
  const workTreePref = useWorkTreePreference(selectedAgentId, []);
  // Shared rail search query filters both the tree and the timeline list.
  const [navQuery, setNavQuery] = useState('');
  // Task creation requires a goal + working directory.
  const [newTaskOpen, setNewTaskOpen] = useState(false);

  // The workbench is an overlay: its open panel only reserves budget for the
  // rail geometry, matching the deriveLayout contract.
  const layoutWidth = width - (workbenchState.panelOpen ? 284 : 0);
  const layout = deriveLayout(layoutWidth, agentRailOpen, topicRailOpen, {
    agentRailPresent: !peerLocked,
  });
  const isProfile = surface === 'profile' || surface === 'create-profile';
  const isChat = surface === 'chat';

  const extensions = bindings[selectedAgentId] ?? extensionsForAgent(selectedAgentId);
  const conversation = useConversations(selectedAgentId,
    extensions.filter(item => item.enabled).map(item => item.capabilityId), catalog);
  const topics = conversation.topics;
  const selectedTopicId = conversation.topicId;
  const projectedAgents = agents.map(agent => ({
    ...agent, topicCount: topics.filter(topic => topic.agentId === agent.id).length,
  }));
  const selectedAgent = projectedAgents.find(a => a.id === selectedAgentId) ?? projectedAgents[0];
  const scopedTopics = useMemo(
    () => topics.filter(topic => topic.agentId === selectedAgentId),
    [topics, selectedAgentId],
  );
  const navQueryLower = navQuery.trim().toLocaleLowerCase();
  const searchedTopics = useMemo(
    () => navQueryLower
      ? scopedTopics.filter(topic => topic.title.toLocaleLowerCase().includes(navQueryLower))
      : scopedTopics,
    [scopedTopics, navQueryLower],
  );
  const selectedTopic = scopedTopics.find(item => item.id === selectedTopicId) ?? null;

  const selectAgent = (id: string) => {
    setSelectedAgentId(id);
    setDrawer(null);
    setSurface('chat');
  };

  const openProfile = (id: string) => {
    setSelectedAgentId(id);
    setSurface('profile');
    setDrawer(null);
  };

  const openNewProfile = () => {
    setNewAgent(previous => previous ?? {
      id: `agent-${draftId()}`, name: '', description: '', avatarMode: 'initial', avatarValue: '',
      status: 'active', topicCount: 0,
    });
    setDrawer(null);
    setSurface('create-profile');
  };

  const createAgent = () => {
    if (!newAgent?.name.trim()) return;
    const record = { ...newAgent, name: newAgent.name.trim(), description: newAgent.description.trim() };
    setAgents(previous => previous.some(agent => agent.id === record.id) ? previous : [record, ...previous]);
    setSelectedAgentId(record.id);
    setNewAgent(null);
    setSurface('profile');
  };

  const lastNavigation = useRef(0);
  useEffect(() => {
    onCommandCatalog?.({
      agents: agents.map(({ id, name, description }) => ({ id, name, description })),
      topics: topics.filter(topic => agents.some(agent => agent.id === topic.agentId))
        .map(({ id, agentId, title, updatedAt }) => ({ id, agentId, title, updatedAt })),
    });
  }, [agents, topics, onCommandCatalog]);
  useEffect(() => {
    if (!navigation || navigation.nonce === lastNavigation.current) return;
    lastNavigation.current = navigation.nonce;
    if (navigation.kind === 'create') { openNewProfile(); return; }
    if (!agents.some(agent => agent.id === navigation.agentId)) return;
    if (navigation.kind === 'profile') openProfile(navigation.agentId!);
    else selectAgent(navigation.agentId!);
    if (navigation.kind === 'topic' && topics.some(topic => topic.id === navigation.topicId && topic.agentId === navigation.agentId)) {
      conversation.select(navigation.topicId!, navigation.agentId);
    }
  }, [navigation]);

  const updateIdentity = (patch: Partial<Pick<AgentRecord, 'name' | 'description' | 'avatarMode' | 'avatarValue'>>) => {
    setAgents(previous => previous.map(agent =>
      agent.id === selectedAgentId ? { ...agent, ...patch } : agent));
  };

  const deleteAgent = (id: string) => {
    conversation.discard([id], []);
    setAgents(previous => previous.filter(agent => agent.id !== id));
    if (id === selectedAgentId) {
      const remaining = agents.filter(agent => agent.id !== id);
      if (remaining[0]) setSelectedAgentId(remaining[0].id);
    }
  };

  const deleteTopics = (ids: readonly string[]) => {
    conversation.discard([], ids);
  };

  const renderRoster = (forceExpanded = false) => (
    <AgentRoster
      agents={projectedAgents}
      selectedAgentId={selectedAgentId}
      collapsed={forceExpanded ? false : layout.agentRail === 'collapsed'}
      embedded={forceExpanded}
      onToggle={() => setAgentRailOpen(open => !open)}
      onSelectAgent={selectAgent}
      onOpenProfile={openProfile}
      onCreateAgent={openNewProfile}
      onDeleteAgent={deleteAgent}
    />
  );

  // Collapsing is always allowed inline. Expanding a guard-collapsed rail
  // must not flip a preference the layout immediately collapses again: when
  // the width budget cannot host the expanded rail, surface the same topics
  // in the overlay Drawer so the control always produces a visible result.
  const toggleTopicRail = () => {
    if (layout.topicRail === 'expanded') {
      setTopicRailOpen(false);
      return;
    }
    const canExpandInline = deriveLayout(
      layoutWidth, agentRailOpen, true, { agentRailPresent: !peerLocked },
    ).topicRail === 'expanded';
    if (canExpandInline) setTopicRailOpen(true);
    else setDrawer('topics');
  };

  const handleSelectTopic = (id: string) => {
    conversation.select(id);
    setDrawer(null); setSurface('chat');
  };

  const handleNewTopic = () => {
    conversation.create();
    setDrawer(null);
    setSurface('chat');
  };

  const handleCreateTask = (title: string, workspaceId: string) => {
    taskLedger.createGoal(title, { agentId: selectedAgentId, workspaceId });
    setNewTaskOpen(false);
    // Show the new task in the tree; it is directory-scoped work, not a chat.
    workTreePref.setView('tree');
    setDrawer(null);
  };

  const renderTimelineRail = (forceExpanded = false) => (
    <TopicRail
      key={selectedAgent.id}
      topics={searchedTopics}
      selectedTopicId={selectedTopicId}
      collapsed={forceExpanded ? false : layout.topicRail === 'collapsed'}
      fullWidth={forceExpanded}
      hideCreateAndSearch
      onToggle={() => {
        // The overlay Drawer renders the same rail force-expanded; its bottom
        // collapse control dismisses the Drawer rather than toggling the
        // hidden inline preference.
        if (forceExpanded) setDrawer(null);
        else toggleTopicRail();
      }}
      onSelect={handleSelectTopic}
      onNewTopic={handleNewTopic}
      onRename={conversation.rename}
      onPin={conversation.pin}
      onDelete={deleteTopics}
    />
  );

  const renderTopicRail = (forceExpanded = false) => {
    // The collapsed strip keeps the original rail (no room for the header).
    if (!forceExpanded && layout.topicRail === 'collapsed') return renderTimelineRail(false);

    return (
      <div
        className={`pa-nav-rail${forceExpanded ? ' pa-nav-rail--full' : ''}`}
        data-pt-nav-rail={selectedAgentId}
        data-pt-nav-view={workTreePref.view}
      >
        <NavRailHeader
          view={workTreePref.view}
          onViewChange={workTreePref.setView}
          query={navQuery}
          onQueryChange={setNavQuery}
          onNewConversation={handleNewTopic}
          onNewTask={() => setNewTaskOpen(true)}
        />
        <div className="pa-nav-rail__body">
          {workTreePref.view === 'tree' ? (
            <WorkTreeRail
              key={selectedAgentId}
              agentId={selectedAgentId}
              topics={scopedTopics}
              tasks={taskLedger.tasks}
              selectedTopicId={selectedTopicId}
              onSelectTopic={handleSelectTopic}
              onToggleTask={taskLedger.toggleDone}
              expanded={workTreePref.expanded}
              onExpandedChange={workTreePref.setExpanded}
              onExpandIds={workTreePref.expandIds}
              query={navQuery}
              onToggleCollapse={() => { if (forceExpanded) setDrawer(null); else toggleTopicRail(); }}
            />
          ) : (
            renderTimelineRail(forceExpanded)
          )}
        </div>
      </div>
    );
  };

  const renderSurface = () => {
    if (isProfile) {
      const creating = surface === 'create-profile' && newAgent !== null;
      const profileAgent = creating ? newAgent : selectedAgent;
      return (
        <AgentProfile
          key={profileAgent.id}
          agent={profileAgent}
          extensions={bindings[profileAgent.id] ?? extensionsForAgent(profileAgent.id)}
          documents={documents[profileAgent.id] ?? documentsForAgent(profileAgent.id)}
          onDocumentsChange={value => setDocuments(previous => ({ ...previous, [profileAgent.id]: value }))}
          onExtensionsChange={value => setBindings(previous => ({ ...previous, [profileAgent.id]: value }))}
          onBack={() => setSurface('chat')}
          onIdentityChange={creating
            ? patch => setNewAgent(previous => previous ? { ...previous, ...patch } : previous)
            : updateIdentity}
          onCreate={creating ? createAgent : undefined}
        />
      );
    }
    return (
      <ConversationWorkspace preferredWidth={workbenchState.panelWidth}
        panel={layout.workbenchVisible && workbenchState.panelOpen ? geometry => (
          <Workbench messages={conversation.session?.messages ?? []}
            title={selectedTopic?.title ?? selectedAgent.name} agentName={selectedAgent.name}
            workspace={WORKSPACE_CHOICES.find(item => item.id === conversation.session?.executionSpaceId) ?? WORKSPACE_CHOICES[0]}
            workbench={workbenchState} geometry={geometry} conversation={conversation}
            taskLedger={taskLedger} />
        ) : undefined}>
        <Flex direction="column" className="pa-conversation__underlay">
        {layout.ultraNarrow && <Flex direction="row" align="center" justify="space-between" className="pa-conversation__bar">
          <Flex direction="row" align="center" gap={8} className="pa-conversation__title">
            {layout.ultraNarrow && !peerLocked && (
              <IconButton
                actionId="agent.ultra.switch-agent"
                iconId="panel-left-open"
                iconSize={17}
                label={t('agent.roster.title')}
                emphasis="quiet"
                onActivate={() => setDrawer('agents')}
              />
            )}
          </Flex>
          <Flex direction="row" align="center" gap={4}>
            {layout.ultraNarrow && (
              <IconButton
                actionId="agent.ultra.topics"
                iconId="hash"
                iconSize={17}
                label={t('agent.topic.title')}
                emphasis="quiet"
                onActivate={() => setDrawer('topics')}
              />
            )}
          </Flex>
        </Flex>}
        <Flex direction="row" className="pa-conversation__main">
          <ConversationPane
            workbench={workbenchState}
            topicId={selectedTopic?.id ?? null}
            topicTitle={selectedTopic?.title ?? selectedAgent.name}
            agentId={selectedAgentId}
            controller={conversation}
            catalog={catalog}
            extensions={extensions}
            onExtensionsChange={items => setBindings(previous => ({ ...previous, [selectedAgentId]: items }))}
            onManageExtensions={() => openProfile(selectedAgentId)}
            onOpenLocation={path => workbenchState.openFileLocation(path,
              conversation.session?.executionSpaceId ?? WORKSPACE_CHOICES[0].id)}
            onOpenUrl={workbenchState.openBrowserLocation}
            taskStreamSlot={<TaskQuestionStreamCard ledger={taskLedger} />}
          />
        </Flex>
        </Flex>
      </ConversationWorkspace>
    );
  };

  return (
    <OutputOpenContext.Provider value={workbenchState.openOutput}>
    <Flex
      ref={ref}
      direction="row"
      className="pa-shell"
      data-agent-surface={isProfile ? 'profile' : surface}
      data-agent-profile-mode={surface === 'create-profile' ? 'create' : isProfile ? 'edit' : undefined}
      data-layout={layout.ultraNarrow ? 'ultra-narrow' : layout.narrow ? 'narrow' : 'wide'}
      aria-label={peerLocked ? t('nav.peer') : t('nav.agent')}
    >
      {!peerLocked && !layout.ultraNarrow && renderRoster()}
      {!layout.ultraNarrow && isChat && renderTopicRail()}

      <Flex className="pa-conversation" direction="column" style={{ flex: 1, minWidth: 0 }}>
        {renderSurface()}
      </Flex>

      <Drawer
        open={drawer === 'agents'}
        title={t('agent.roster.title')}
        side="left"
        width={300}
        closeLabel={t('agent.common.cancel')}
        onDismiss={() => setDrawer(null)}
      >
        {renderRoster(true)}
      </Drawer>
      <Drawer
        open={drawer === 'topics'}
        title={t('agent.topic.title')}
        side="left"
        width={320}
        closeLabel={t('agent.common.cancel')}
        onDismiss={() => setDrawer(null)}
      >
        {renderTopicRail(true)}
      </Drawer>
      <NewTaskDialog
        open={newTaskOpen}
        onDismiss={() => setNewTaskOpen(false)}
        onSubmit={handleCreateTask}
      />
    </Flex>
    </OutputOpenContext.Provider>
  );
}
