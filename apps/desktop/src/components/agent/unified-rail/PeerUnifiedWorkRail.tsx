import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { IconButton } from '@peers-touch/ui';
import {
  ModuleGantry,
  UnifiedArchiveDialog,
  UnifiedManageBar,
  UnifiedTaskListRail,
  applyAgentOrder,
  rankAgents,
  type UnifiedWorkItem,
  type UnifiedWorkRailTranslate,
} from '@peers-touch/ui-composite';
import { api, type UnifiedWorkRow } from '../../../services/desktop_api';
import { useAgentStore } from '../../../store/agent';
import { useAgentTopicStore, type AgentTopic } from '../../../store/agentTopics';
import { useTaskStore } from '../../../store/tasks';
import { log } from '../../../utils/logger';
import { notifyError, notifyWarning } from '../../../ui/feedback';
import { AgentIconTile } from '../../agent/AgentIconTile';
import { AgentDeletionDialog } from '../workbench/AgentDeletionDialog';
import { WindowDragRegion } from '../../shell/WindowDragRegion';
import {
  buildAgentNameById,
  mapAgentDirectoryToNodes,
  mapFeedRowToWorkItem,
} from './unifiedWorkMapper';
import { PeerUnifiedAgentRailSurface } from './PeerUnifiedAgentRailSurface';
import { useRailManualOrder } from './useRailManualOrder';
import './peer-unified-work-rail.css';

type Perspective = 'tasks' | 'agents';

/** Debounce for feed refetches triggered by local projection churn/focus. */
const FEED_REFRESH_DEBOUNCE_MS = 300;

/**
 * Cheap change signature for the local topic projection. The Station feed is
 * the cross-agent truth, but the local store advances on draft promotion,
 * title/version updates and reconciliation; any such change can add a topic to
 * the feed, so the rail refetches after it settles. Equal projections keep the
 * same string so background replaceEqualDeep reconciliations do not refetch.
 */
function topicSignature(
  activeAgentId: string,
  topicsByAgentId: Record<string, AgentTopic[]>,
): string {
  const agents = Object.entries(topicsByAgentId)
    .map(([agentId, topics]) => `${agentId}:${topics.map(topic =>
      `${topic.key}@${topic.updated_at}#${topic.version ?? 0}`,
    ).join(',')}`);
  return `${activeAgentId}|${agents.join('|')}`;
}

export interface PeerUnifiedWorkRailProps {
  collapsed?: boolean;
  fullWidth?: boolean;
  onToggleCollapse?: () => void;
  onOpenTopic?: (agentId: string, topicId: string) => void;
  onOpenTask?: (taskId: string) => void;
  onOpenAgentChat?: (agentId: string) => void;
  onOpenAgentProfile?: (agentId: string) => void;
  onNewConversation?: (agentId: string) => void;
  onNewTask?: () => void;
}

/**
 * Production 小派 unified work rail. It is the real Desktop adapter over the
 * shared composite material: the D2-B feed supplies cross-agent tasks +
 * conversations, the S1 task store owns archive/delete truth, and agent pin
 * writes through the agent store CAS. Native Tauri behaviour is verified
 * separately; this component is source/unit checked here.
 */
export function PeerUnifiedWorkRail({
  collapsed = false,
  fullWidth = false,
  onToggleCollapse,
  onOpenTopic,
  onOpenTask,
  onOpenAgentChat,
  onOpenAgentProfile,
  onNewConversation,
  onNewTask,
}: PeerUnifiedWorkRailProps) {
  const { t: i18nT } = useTranslation('agent');
  const agents = useAgentStore(state => state.agents);
  const updateAgentProfile = useAgentStore(state => state.updateAgentProfile);
  const deleteAgent = useAgentStore(state => state.deleteAgent);
  const archiveTask = useTaskStore(state => state.archiveTask);
  const deleteTask = useTaskStore(state => state.deleteTask);
  const restoreTask = useTaskStore(state => state.restoreTask);

  const translate: UnifiedWorkRailTranslate = useCallback(
    (key, vars) => i18nT(key, vars as Record<string, string | number> | undefined),
    [i18nT],
  );

  const [perspective, setPerspective] = useState<Perspective>('tasks');
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [manage, setManage] = useState(false);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [feed, setFeed] = useState<UnifiedWorkRow[]>([]);
  const [archivedFeed, setArchivedFeed] = useState<UnifiedWorkRow[]>([]);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);
  const deleteTargetAgent = useMemo(
    () => agents.find(agent => agent.id === deleteTargetId) ?? null,
    [agents, deleteTargetId],
  );

  const nameById = useMemo(() => buildAgentNameById(agents), [agents]);
  // Identity signature (not the agents array ref) keeps the feed fresh when
  // an agent is created/renamed/rebound without refetching on unrelated
  // store updates such as selection or pin state.
  const agentIdentitySignature = useMemo(
    () => agents
      .map(agent => `${agent.id}:${agent.name}:${agent.title ?? ''}:${agent.avatar ?? ''}`)
      .join('|'),
    [agents],
  );
  const topicSignatureValue = useAgentTopicStore(state =>
    topicSignature(state.activeAgentId, state.topicsByAgentId));
  const [taskOrder, setTaskOrder] = useRailManualOrder('peers.rail.order.v1.tasks');
  const [agentOrder, setAgentOrder] = useRailManualOrder('peers.rail.order.v1.agents');
  const agentNodes = useMemo(
    () => applyAgentOrder(rankAgents(mapAgentDirectoryToNodes(agents)), agentOrder),
    [agents, agentOrder],
  );

  const refresh = useCallback(async () => {
    try {
      const [active, archived] = await Promise.all([
        api.listUnifiedWorkRemote({ include_archived: false }),
        api.listUnifiedWorkRemote({ include_archived: true }),
      ]);
      setFeed(active);
      setArchivedFeed(archived.filter(row => row.archived));
    } catch (error) {
      log.error('unified-rail', 'Failed to load unified work feed', { error });
    }
  }, []);

  // First paint loads immediately; later local projection/identity changes
  // (new topic promoted, turn updated, agent added/renamed) coalesce into a
  // single debounced refetch. The feed is Station truth; the signature only
  // decides when to re-read it.
  const initialLoad = useRef(false);
  useEffect(() => {
    if (!initialLoad.current) {
      initialLoad.current = true;
      void refresh();
      return;
    }
    const timer = window.setTimeout(() => void refresh(), FEED_REFRESH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [refresh, topicSignatureValue, agentIdentitySignature]);

  // Recover from mount-time races (Station session not ready) and external
  // changes when the window regains focus or becomes visible again.
  useEffect(() => {
    let timer: number | undefined;
    const schedule = () => {
      if (document.visibilityState === 'hidden') return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void refresh(), FEED_REFRESH_DEBOUNCE_MS);
    };
    window.addEventListener('focus', schedule);
    document.addEventListener('visibilitychange', schedule);
    return () => {
      window.removeEventListener('focus', schedule);
      document.removeEventListener('visibilitychange', schedule);
      window.clearTimeout(timer);
    };
  }, [refresh]);

  const items: UnifiedWorkItem[] = useMemo(
    () => feed.map(row => mapFeedRowToWorkItem(row, nameById)),
    [feed, nameById],
  );
  const archivedItems: UnifiedWorkItem[] = useMemo(
    () => archivedFeed.map(row => mapFeedRowToWorkItem(row, nameById)),
    [archivedFeed, nameById],
  );
  const versionByKey = useMemo(() => {
    const map = new Map<string, number>();
    for (const row of [...feed, ...archivedFeed]) {
      if (typeof row.version === 'number') map.set(row.key, row.version);
    }
    return map;
  }, [feed, archivedFeed]);

  const filteredItems = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    if (!q) return items;
    return items.filter(item =>
      item.title.toLocaleLowerCase().includes(q)
      || item.agent.name.toLocaleLowerCase().includes(q));
  }, [items, query]);

  const toggleSelect = useCallback((key: string) => {
    setSelectedKeys(previous => {
      const next = new Set(previous);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const clearSelectionAndManage = useCallback(() => {
    setSelectedKeys(new Set());
    setManage(false);
  }, []);

  const archiveItem = useCallback(async (item: UnifiedWorkItem) => {
    try {
      if (item.kind === 'task') {
        await archiveTask(item.id);
      } else {
        const version = versionByKey.get(item.key) ?? 0;
        await api.archiveAgentConversation(item.id, version);
      }
      await refresh();
    } catch (error) {
      log.error('unified-rail', 'Archive failed', { key: item.key, error });
      notifyError(translate('agent.manage.archive'));
    }
  }, [archiveTask, refresh, translate, versionByKey]);

  const deleteItem = useCallback(async (item: UnifiedWorkItem) => {
    try {
      if (item.kind === 'task') {
        await deleteTask(item.id);
      } else {
        const version = versionByKey.get(item.key) ?? 0;
        await api.deleteAgentConversations([{ conversation_id: item.id, expected_version: version }]);
      }
      await refresh();
    } catch (error) {
      log.error('unified-rail', 'Delete failed', { key: item.key, error });
    }
  }, [deleteTask, refresh, versionByKey]);

  const restoreItem = useCallback(async (item: UnifiedWorkItem) => {
    try {
      if (item.kind === 'task') {
        await restoreTask(item.id);
      } else {
        const version = versionByKey.get(item.key) ?? 0;
        await api.restoreAgentConversation(item.id, version);
      }
      await refresh();
    } catch (error) {
      log.error('unified-rail', 'Restore failed', { key: item.key, error });
    }
  }, [restoreTask, refresh, versionByKey]);

  const batchArchive = useCallback(async () => {
    const targets = items.filter(item => selectedKeys.has(item.key));
    const results = await Promise.allSettled(targets.map(item => archiveItem(item)));
    const failed = results.filter(r => r.status === 'rejected').length;
    if (failed > 0) notifyWarning(`${failed}`);
    clearSelectionAndManage();
    await refresh();
  }, [items, selectedKeys, archiveItem, clearSelectionAndManage, refresh]);

  const batchDelete = useCallback(async () => {
    const targets = items.filter(item => selectedKeys.has(item.key));
    const results = await Promise.allSettled(targets.map(item => deleteItem(item)));
    const failed = results.filter(r => r.status === 'rejected').length;
    if (failed > 0) notifyWarning(`${failed}`);
    clearSelectionAndManage();
    await refresh();
  }, [items, selectedKeys, deleteItem, clearSelectionAndManage, refresh]);

  const togglePin = useCallback(async (agentId: string) => {
    const agent = agents.find(a => a.id === agentId);
    if (!agent || agent.builtinKey === 'peer') return;
    try {
      await updateAgentProfile(agentId, { pinned: !agent.pinned });
    } catch (error) {
      log.error('unified-rail', 'Pin failed', { agentId, error });
    }
  }, [agents, updateAgentProfile]);

  const handleOpenItem = useCallback((item: UnifiedWorkItem) => {
    if (item.kind === 'task') {
      onOpenTask?.(item.id);
      return;
    }
    if (onOpenTopic) onOpenTopic(item.agentId, item.id);
    else onOpenAgentChat?.(item.agentId);
  }, [onOpenAgentChat, onOpenTask, onOpenTopic]);

  if (collapsed) {
    return (
      <WindowDragRegion mode="self">
        <aside data-pt-peer-unified-rail="collapsed" className="peer-unified-rail--collapsed">
          <IconButton actionId="agent.peer-rail.expand" iconId="chevron-right" iconSize={16}
            label={translate('agent.chat.expandPanel')} emphasis="quiet" density="compact"
            onActivate={onToggleCollapse} />
          <IconButton actionId="agent.peer-rail.new" iconId="message-square-plus" iconSize={16}
            label={translate('agent.agentRow.newConversation')} emphasis="quiet" density="compact"
            onActivate={() => onNewConversation?.('peer')} />
        </aside>
      </WindowDragRegion>
    );
  }

  const tabs = [
    { value: 'tasks' as const, label: translate('agent.nav.tabTasks') },
    { value: 'agents' as const, label: translate('agent.nav.tabAgents') },
  ];

  return (
    <div
      data-pt-peer-unified-rail="expanded"
      className={`peer-unified-rail${fullWidth ? ' peer-unified-rail--full' : ''}`}
    >
      <ModuleGantry
        preset="rail"
        density="chrome"
        className="pa-nav-header"
        ariaLabel={translate('agent.nav.tabTasks')}
        tabs={tabs}
        tabValue={perspective}
        onTabChange={(value) => setPerspective(value as Perspective)}
        searchOpen={searchOpen}
        onSearchOpenChange={setSearchOpen}
        query={query}
        onQueryChange={setQuery}
        searchLabel={translate('agent.workTree.noResults')}
        closeLabel={translate('agent.common.cancel')}
        actions={(
          <>
            <IconButton
              actionId="agent.peer-rail.manage"
              iconId="check"
              iconSize={15}
              label={manage ? translate('agent.manage.selected', { count: selectedKeys.size }) : translate('agent.manage.archive')}
              aria-pressed={manage}
              emphasis={manage ? 'primary' : 'quiet'}
              density="compact"
              onActivate={() => { setManage(open => !open); setSelectedKeys(new Set()); }}
            />
            <IconButton
              actionId="agent.peer-rail.new"
              iconId="plus"
              iconSize={15}
              label={perspective === 'tasks'
                ? translate('agent.nav.newTaskTop')
                : translate('agent.chat.newAgent')}
              emphasis="quiet"
              density="compact"
              onActivate={() => (perspective === 'tasks' ? onNewTask?.() : onNewConversation?.(agentNodes[0]?.id ?? 'peer'))}
            />
          </>
        )}
      />

      <div className="peer-unified-rail__body">
        {perspective === 'tasks' ? (
          <UnifiedTaskListRail
            items={filteredItems}
            t={translate}
            query={query}
            manage={manage}
            selectedKeys={selectedKeys}
            renderAgentAvatar={(ref, size) => (
              <AgentIconTile agent={{ name: ref.name, avatar: ref.avatarValue }} size={size} />
            )}
            onToggleSelect={toggleSelect}
            onOpen={handleOpenItem}
            onArchive={archiveItem}
            onDelete={deleteItem}
            manualOrder={taskOrder}
            onReorder={setTaskOrder}
          />
        ) : (
          <PeerUnifiedAgentRailSurface
            agents={agentNodes}
            items={filteredItems}
            t={translate}
            query={query}
            manage={manage}
            selectedKeys={selectedKeys}
            renderAgentAvatar={(ref, size) => (
              <AgentIconTile agent={{ name: ref.name, avatar: ref.avatarValue }} size={size} />
            )}
            onToggleSelect={toggleSelect}
            onOpenItem={handleOpenItem}
            onArchiveItem={archiveItem}
            onDeleteItem={deleteItem}
            onSelectAgent={onOpenAgentChat}
            onNewConversation={onNewConversation}
            onOpenAgentProfile={onOpenAgentProfile}
            onDeleteAgent={node => setDeleteTargetId(node.id)}
            onTogglePin={togglePin}
            onReorderAgents={setAgentOrder}
          />
        )}
      </div>

      {manage && (
        <UnifiedManageBar
          count={selectedKeys.size}
          t={translate}
          onArchive={() => void batchArchive()}
          onDelete={() => void batchDelete()}
        />
      )}

      {!manage && archivedItems.length > 0 && (
        <button
          type="button"
          className="pa-archive-entry"
          data-pt-archive-entry
          onClick={() => setArchiveOpen(true)}
        >
          {translate('agent.archive.title')} ({archivedItems.length})
        </button>
      )}

      <UnifiedArchiveDialog
        open={archiveOpen}
        items={archivedItems}
        t={translate}
        onClose={() => setArchiveOpen(false)}
        onRestore={item => void restoreItem(item)}
        onPurge={item => void deleteItem(item)}
      />

      {deleteTargetAgent && (
        <AgentDeletionDialog
          agent={deleteTargetAgent}
          onClose={() => setDeleteTargetId(null)}
          onDelete={deleteAgent}
        />
      )}
    </div>
  );
}
