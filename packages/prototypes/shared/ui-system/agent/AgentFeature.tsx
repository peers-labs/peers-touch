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
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Drawer, Flex, Heading, Icon, IconButton, ResizeHandle, useResizable } from '@peers-touch/ui';
import { ConversationWorkspace } from './workbench/ConversationWorkspace';
import { makeTranslate, usePrefs } from '../prefs';
import { pulseNavigationSelector } from '../navigation-highlight';
import type { AiCatalog } from '../ai-catalog';
import { SEED_AGENTS } from './agent-data';
import { ConversationPane } from './conversation/ConversationPane';
import { OutputOpenContext } from './conversation/output-open-context';
import { useConversations } from './conversation/useConversations';
import { sessionKey } from './conversation/workspace-state';
import { documentsForAgent, extensionsForAgent } from './profile/profile-data';
import type { ExtensionRecord, ProfileDocuments } from './profile/types';
import { WORKSPACE_CHOICES } from './conversation/composer-data';
import { draftId } from './conversation/composer-state';
import { deriveLayout, useContainerWidth } from './hooks';
import { AgentRoster } from './AgentRoster';
import { TopicRail } from './TopicRail';
import { NavRailHeader, type RailPrimaryMode } from './work-tree/NavRailHeader';
import { TaskListRail } from './work-tree/TaskRail';
import { AgentTaskRail } from './work-tree/AgentTaskRail';
import { ArchiveDialog, ManageActionBar } from './work-tree/WorkItemRow';
import { buildWorkItems, latestMessagePreview, type WorkItem, type WorkItemLatest } from './work-tree/work-item-model';
import { NewTaskDialog } from './work-tree/NewTaskDialog';
import { rankAgents, touchAgentUsage } from './agent-ranking';
import { persistAgents, readStoredAgents, restoreAgents } from './agent-registry-storage';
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

// Soft-archive is a lifecycle state distinct from delete: archived work items
// stay in their source stores but leave the active rail and can be restored.
// Keys are stable `task:<id>` / `topic:<id>`; persisted like the registry.
const ARCHIVED_KEY_STORAGE = 'peers.ui-system.agent.archived.1';

function readArchivedKeys(): string[] {
  try {
    const raw = window.localStorage.getItem(ARCHIVED_KEY_STORAGE);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((key): key is string => typeof key === 'string') : [];
  } catch {
    return [];
  }
}

function persistArchivedKeys(keys: ReadonlySet<string>): void {
  try {
    window.localStorage.setItem(ARCHIVED_KEY_STORAGE, JSON.stringify([...keys]));
  } catch {
    // Storage unavailable (private mode / quota): archive still works in memory.
  }
}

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

  // Registry mutations (pin/create/delete/identity/recency) survive refresh via
  // the same versioned localStorage convention as conversation workspace state.
  const [agents, setAgents] = useState<readonly AgentRecord[]>(
    () => restoreAgents(readStoredAgents(), SEED_AGENTS),
  );
  useEffect(() => { persistAgents(agents); }, [agents]);
  const [selectedAgentId, setSelectedAgentId] = useState(peerLocked ? PEER_AGENT_ID : SEED_AGENTS[0].id);
  const [agentRailOpen, setAgentRailOpen] = useState(true);
  const [topicRailOpen, setTopicRailOpen] = useState(true);
  // Rail width uses the SAME low-layer ResizeHandle as the chat first-level
  // module; useResizable is the minimal geometry controller for a plain rail.
  const railResize = useResizable({ defaultSize: 238, min: 200, max: 440 });
  const [drawer, setDrawer] = useState<DrawerKind>(null);
  const [surface, setSurface] = useState<AgentSurface>('chat');
  const [profileInitialSection, setProfileInitialSection] = useState<'identity' | 'extensions'>('identity');
  const [newAgent, setNewAgent] = useState<AgentRecord | null>(null);
  const [bindings, setBindings] = useState<Record<string, ExtensionRecord[]>>({});
  const [documents, setDocuments] = useState<Record<string, ProfileDocuments>>({});
  // Overlay preference is independent of left-rail/conversation layout.
  const workbenchState = useWorkbench();
  // AI-employee task ledger (proposed `tasks` dock + shared stream question).
  const taskLedger = useTaskLedger();
  // 小派 rail hosts two perspectives in ONE rail: the aggregated task list
  // (default) and the agent→task tree. Agent order drives the picker/ranking
  // (小派 first, then pinned + most recently used).
  const [railMode, setRailMode] = useState<RailPrimaryMode>('tasks');
  const rankedAgents = useMemo(() => rankAgents(agents), [agents]);
  // Shared rail search filters whichever perspective is active.
  const [navQuery, setNavQuery] = useState('');
  // Explicit manage/selection mode: checkboxes + batch action bar only here.
  const [manageMode, setManageMode] = useState(false);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  // Soft-archived work-item keys (persisted); hidden from the active rail.
  const [archivedKeys, setArchivedKeys] = useState<Set<string>>(() => new Set(readArchivedKeys()));
  const [archiveOpen, setArchiveOpen] = useState(false);
  useEffect(() => { persistArchivedKeys(archivedKeys); }, [archivedKeys]);
  // Task creation requires choosing an agent + goal + working directory.
  const [newTaskOpen, setNewTaskOpen] = useState(false);

  const extensions = bindings[selectedAgentId] ?? extensionsForAgent(selectedAgentId);
  const conversation = useConversations(selectedAgentId,
    extensions.filter(item => item.enabled).map(item => item.capabilityId), catalog);
  const topics = conversation.topics;

  // Latest-activity projection for hover cards: newest substantive message of
  // each topic's live session, plus its running state. Recomputed on every
  // session update so streaming text reaches the card immediately.
  const latestByKey = useMemo(() => {
    const map: Record<string, WorkItemLatest> = {};
    for (const topic of conversation.topics) {
      const session = conversation.sessions[sessionKey(topic.agentId, topic.id)];
      if (!session) continue;
      const preview = latestMessagePreview(session.messages);
      const running = Boolean(session.running);
      if (preview || running) map[`topic:${topic.id}`] = { preview, running };
    }
    return map;
  }, [conversation.topics, conversation.sessions]);

  // Unified work items (tasks + conversations). `sourceItems` is the full merge
  // (search-independent, including archived) so the archive dialog can resolve
  // titles and batch actions can resolve stable keys. Active lists exclude the
  // soft-archived set.
  const sourceItems = useMemo(
    () => buildWorkItems({ agents: rankedAgents, tasks: taskLedger.tasks, topics: conversation.topics, latestByKey }),
    [rankedAgents, taskLedger.tasks, conversation.topics, latestByKey],
  );
  const allWorkItems = useMemo(
    () => sourceItems.filter(item => !archivedKeys.has(item.key)),
    [sourceItems, archivedKeys],
  );
  const workItems = useMemo(
    () => buildWorkItems({ agents: rankedAgents, tasks: taskLedger.tasks, topics: conversation.topics, query: navQuery, latestByKey })
      .filter(item => !archivedKeys.has(item.key)),
    [rankedAgents, taskLedger.tasks, conversation.topics, navQuery, latestByKey, archivedKeys],
  );
  const itemByKey = useMemo(() => new Map(allWorkItems.map(item => [item.key, item])), [allWorkItems]);
  const sourceItemByKey = useMemo(() => new Map(sourceItems.map(item => [item.key, item])), [sourceItems]);
  const archivedItems = useMemo(
    () => [...archivedKeys].map(key => sourceItemByKey.get(key)).filter((item): item is WorkItem => Boolean(item)),
    [archivedKeys, sourceItemByKey],
  );

  const toggleSelectKey = useCallback((key: string) => {
    setSelectedKeys(previous => {
      const next = new Set(previous);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  }, []);

  const exitManage = useCallback(() => {
    setManageMode(false);
    setSelectedKeys(new Set());
  }, []);

  const toggleManage = useCallback(() => {
    setManageMode(previous => {
      if (previous) setSelectedKeys(new Set());
      return !previous;
    });
  }, []);

  const openWorkItem = useCallback((item: WorkItem) => {
    if (item.kind === 'topic') {
      setSelectedAgentId(item.agentId);
      conversation.select(item.id, item.agentId);
    } else {
      // A task opens its owning agent's chat surface (task stream card lives there).
      setSelectedAgentId(item.agentId);
    }
    setSurface('chat');
    setDrawer(null);
  }, [conversation]);

  const addArchivedKeys = useCallback((keys: readonly string[]) => {
    setArchivedKeys(previous => {
      const next = new Set(previous);
      keys.forEach(key => next.add(key));
      return next;
    });
  }, []);

  const archiveItem = useCallback((item: WorkItem) => {
    addArchivedKeys([item.key]);
    setSelectedKeys(previous => {
      if (!previous.has(item.key)) return previous;
      const next = new Set(previous);
      next.delete(item.key);
      return next;
    });
  }, [addArchivedKeys]);

  const restoreItem = useCallback((item: WorkItem) => {
    setArchivedKeys(previous => {
      if (!previous.has(item.key)) return previous;
      const next = new Set(previous);
      next.delete(item.key);
      return next;
    });
  }, []);

  const deleteItem = useCallback((item: WorkItem) => {
    if (item.kind === 'task') {
      taskLedger.removeTask(item.id);
    } else {
      conversation.discard([item.agentId], [item.id]);
    }
    setSelectedKeys(previous => {
      if (!previous.has(item.key)) return previous;
      const next = new Set(previous);
      next.delete(item.key);
      return next;
    });
  }, [taskLedger, conversation]);

  const selectedItems = useMemo(
    () => [...selectedKeys].map(key => itemByKey.get(key)).filter((item): item is WorkItem => Boolean(item)),
    [selectedKeys, itemByKey],
  );

  const batchArchive = useCallback(() => {
    addArchivedKeys(selectedItems.map(item => item.key));
    setSelectedKeys(new Set());
  }, [selectedItems, addArchivedKeys]);

  const batchDelete = useCallback(() => {
    for (const item of selectedItems) deleteItem(item);
    setSelectedKeys(new Set());
  }, [selectedItems, deleteItem]);

  // Permanent delete from the archive: remove the source record and drop its
  // archive marker so it cannot linger in the archived list.
  const purgeArchived = useCallback((item: WorkItem) => {
    deleteItem(item);
    setArchivedKeys(previous => {
      if (!previous.has(item.key)) return previous;
      const next = new Set(previous);
      next.delete(item.key);
      return next;
    });
  }, [deleteItem]);

  // The workbench is an overlay: its open panel only reserves budget for the
  // rail geometry, matching the deriveLayout contract.
  const layoutWidth = width - (workbenchState.panelOpen ? 284 : 0);
  const layout = deriveLayout(layoutWidth, agentRailOpen, topicRailOpen, {
    agentRailPresent: !peerLocked,
  });
  const isProfile = surface === 'profile' || surface === 'create-profile';
  const isChat = surface === 'chat';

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

  // In-place profile navigation keeps the exact source conversation.
  const profileReturnRef = useRef<{ agentId: string; topicId: string | null } | null>(null);
  const chatKeepRef = useRef<HTMLDivElement | null>(null);
  const chatScrollTopRef = useRef<number | null>(null);
  const chatScroller = () =>
    chatKeepRef.current?.querySelector<HTMLElement>('.pa-message-list') ?? null;
  const captureChatScroll = () => {
    const scroller = chatScroller();
    chatScrollTopRef.current = scroller ? scroller.scrollTop : null;
  };
  const restoreChatScroll = () => {
    const top = chatScrollTopRef.current;
    if (top == null) return;
    const scroller = chatScroller();
    if (scroller) scroller.scrollTop = top;
    chatScrollTopRef.current = null;
  };

  const selectAgent = (id: string) => {
    setSelectedAgentId(id);
    setDrawer(null);
    setSurface('chat');
  };

  const openProfile = (id: string, profileSection: 'identity' | 'extensions' = 'identity') => {
    setSelectedAgentId(id);
    setProfileInitialSection(profileSection);
    setSurface('profile');
    setDrawer(null);
  };

  const openNewProfile = () => {
    profileReturnRef.current = null;
    setNewAgent(previous => previous ?? {
      id: `agent-${draftId()}`, name: '', description: '', avatarMode: 'initial', avatarValue: '',
      status: 'active', topicCount: 0,
    });
    setDrawer(null);
    setSurface('create-profile');
  };

  // In-place detail: the chat stays mounted (hidden, not unmounted) so the
  // reader keeps its scroll position and local state. Restore the source
  // agent/topic explicitly instead of relying on per-agent selection defaults.
  const closeProfile = () => {
    const back = profileReturnRef.current;
    if (back) {
      setSelectedAgentId(back.agentId);
      if (back.topicId) conversation.select(back.topicId, back.agentId);
      profileReturnRef.current = null;
    }
    setSurface('chat');
    requestAnimationFrame(() => restoreChatScroll());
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
  // Review entry: a bare deep link / first visit used to land on an empty
  // "choose a topic" pane with no composer, hiding the scenario catalog. Open
  // the flagship completeness thread once unless a persisted selection or an
  // explicit ?topic= deep link already owns the entry.
  const initialAutoOpenRef = useRef(false);
  useEffect(() => {
    if (initialAutoOpenRef.current) return;
    if (conversation.topicId) {
      initialAutoOpenRef.current = true;
      return;
    }
    const flagship = conversation.topics.find(topic => topic.id === 'topic-dogfood');
    if (!flagship) return;
    initialAutoOpenRef.current = true;
    setSelectedAgentId(flagship.agentId);
    conversation.select(flagship.id, flagship.agentId);
  }, [conversation]);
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
    if (navigation.kind === 'profile') openProfile(navigation.agentId!, navigation.profileTab ?? 'identity');
    else selectAgent(navigation.agentId!);
    if (navigation.kind === 'topic' && topics.some(topic => topic.id === navigation.topicId && topic.agentId === navigation.agentId)) {
      conversation.select(navigation.topicId!, navigation.agentId);
    }
  }, [navigation]);

  // Generic landing highlight for cross-feature jumps (e.g. an extension row
  // in Settings pointing at the agent's bound capability).
  useEffect(() => {
    if (!navigation?.highlightSelector) return;
    return pulseNavigationSelector(navigation.highlightSelector);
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

  // User-agent pin is a real ordering state consumed by rankAgents. The
  // system-owned Peer never reaches this path: its row exposes an explained,
  // unavailable pin control instead.
  const toggleAgentPin = useCallback((agentId: string) => {
    setAgents(previous => previous.map(agent => (
      agent.id === agentId && !agent.systemOwned ? { ...agent, pinned: !agent.pinned } : agent
    )));
  }, []);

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

  // Agent-root "new conversation": create under that specific agent even when
  // it is not the hook's currently selected agent, then open the chat surface.
  const handleNewConversationForAgent = (agentId: string) => {
    setSelectedAgentId(agentId);
    conversation.createForAgent(agentId);
    setDrawer(null);
    setSurface('chat');
  };

  const handleCreateTask = (title: string, workspaceId: string, agentId: string) => {
    taskLedger.createGoal(title, { agentId, workspaceId });
    // Recency drives the next picker/ranking order; keep the selected agent in
    // sync so the conversation/right pane scope matches the task owner.
    setAgents(previous => touchAgentUsage(previous, agentId));
    setSelectedAgentId(agentId);
    setNewTaskOpen(false);
    setDrawer(null);
  };

  // Task-row menu: open the owning workspace in the Workbench file tool.
  const handleOpenTaskWorkspace = (workspaceId: string) => {
    const workspace = WORKSPACE_CHOICES.find(item => item.id === workspaceId);
    workbenchState.openFileLocation(workspace?.detail ?? '', workspaceId);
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
        data-pt-nav-mode={railMode}
        style={forceExpanded ? undefined : { width: railResize.width }}
      >
        <NavRailHeader
          mode={railMode}
          onModeChange={mode => { setRailMode(mode); exitManage(); }}
          query={navQuery}
          onQueryChange={setNavQuery}
          onNewTask={() => setNewTaskOpen(true)}
          onNewAgent={openNewProfile}
          manage={manageMode}
          onToggleManage={toggleManage}
        />
        <div className="pa-nav-rail__body">
          {railMode === 'tasks' ? (
            <TaskListRail
              items={workItems}
              query={navQuery}
              manage={manageMode}
              selectedKeys={selectedKeys}
              currentKey={selectedTopic ? `topic:${selectedTopic.id}` : undefined}
              onToggleSelect={toggleSelectKey}
              onOpen={openWorkItem}
              onArchive={archiveItem}
              onDelete={deleteItem}
              onOpenWorkspace={handleOpenTaskWorkspace}
            />
          ) : (
            <AgentTaskRail
              agents={rankedAgents}
              items={workItems}
              query={navQuery}
              manage={manageMode}
              selectedKeys={selectedKeys}
              currentKey={selectedTopic ? `topic:${selectedTopic.id}` : undefined}
              onToggleSelect={toggleSelectKey}
              onOpenItem={openWorkItem}
              onArchiveItem={archiveItem}
              onDeleteItem={deleteItem}
              onOpenWorkspace={handleOpenTaskWorkspace}
              onSelectAgent={selectAgent}
              onNewConversation={handleNewConversationForAgent}
              onOpenAgentProfile={openProfile}
              onDeleteAgent={agent => deleteAgent(agent.id)}
              onTogglePin={toggleAgentPin}
            />
          )}
        </div>
        {archivedItems.length > 0 && (
          <button
            type="button"
            className="pa-archive-entry"
            data-pt-archive-entry
            onClick={() => setArchiveOpen(true)}
          >
            <Icon iconId="archive" size={14} />
            <span>{t('agent.archive.entry', { count: archivedItems.length })}</span>
          </button>
        )}
        {manageMode && (
          <ManageActionBar
            count={selectedKeys.size}
            t={t}
            onArchive={batchArchive}
            onDelete={batchDelete}
          />
        )}
        {/* Same shared resize handle as the chat first-level module. The overlay
            Drawer owns its width, so it does not mount the handle. */}
        {!forceExpanded && (
          <ResizeHandle
            controller={railResize}
            label={t('agent.workTree.resizeRail')}
            className="pa-nav-rail-resizer"
            lineClassName="pa-nav-rail-resizer-line"
          />
        )}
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
          initialSection={profileInitialSection}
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
      <AgentProfile
        key={profileAgent.id}
        agent={profileAgent}
        extensions={bindings[profileAgent.id] ?? extensionsForAgent(profileAgent.id)}
        documents={documents[profileAgent.id] ?? documentsForAgent(profileAgent.id)}
        onDocumentsChange={value => setDocuments(previous => ({ ...previous, [profileAgent.id]: value }))}
        onExtensionsChange={value => setBindings(previous => ({ ...previous, [profileAgent.id]: value }))}
        onBack={closeProfile}
        onIdentityChange={creating
          ? patch => setNewAgent(previous => previous ? { ...previous, ...patch } : previous)
          : updateIdentity}
        onCreate={creating ? createAgent : undefined}
      />
    );
  };

  const renderChat = () => (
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
      {/* The rail stays mounted while a profile/detail replaces only the
          conversation region, so the user keeps their place and Back is a
          same-page return rather than a new page. */}
      {!layout.ultraNarrow && (isChat || isProfile) && renderTopicRail()}

      <Flex className="pa-conversation" direction="column" style={{ flex: 1, minWidth: 0, position: 'relative' }}>
        {/* Keep the chat mounted under the detail surface: hiding (not
            unmounting) preserves scroll position, composer and local state,
            which avoids a refresh-like remount when returning. */}
        <div
          ref={chatKeepRef}
          className="pa-conversation__keep"
          data-detail-hidden={isProfile ? 'true' : undefined}
          style={{ flex: 1, minHeight: 0, display: isProfile ? 'none' : 'flex', flexDirection: 'column' }}
        >
          {renderChat()}
        </div>
        {isProfile && (
          <div className="pa-conversation__detail" style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
            {renderProfile()}
          </div>
        )}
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
        agents={rankedAgents}
        defaultAgentId={PEER_AGENT_ID}
      />
      <ArchiveDialog
        open={archiveOpen}
        items={archivedItems}
        t={t}
        onClose={() => setArchiveOpen(false)}
        onRestore={restoreItem}
        onPurge={purgeArchived}
      />
    </Flex>
    </OutputOpenContext.Provider>
  );
}
