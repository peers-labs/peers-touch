import { useCallback, useMemo, useState } from 'react';
import { IconButton, Skeleton, TextField } from '@peers-touch/ui';
import { Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Agent } from '../../../services/desktop_api';
import { useActiveAgentSlice } from '../useActiveAgentStores';
import { AgentIconTile } from '../AgentIconTile';
import { PanelToggleDock } from './PanelToggleDock';
import { openAgentCreateFlow } from '../create';
import { openAgentChatSession } from '../../../services/openAgentChatSession';
import { WindowDragRegion } from '../../shell/WindowDragRegion';
import { AgentDeletionDialog } from './AgentDeletionDialog';
import { AgentRailItem } from './AgentRailItem';
import { notifyError } from '../../../ui/feedback';

interface AgentRailProps {
  collapsed: boolean;
  onToggle: () => void;
  onOpenProfile: (agentName: string) => void;
  onSelectAgent?: (agent: Agent) => void;
}

export function AgentRail({
  collapsed,
  onToggle,
  onOpenProfile,
  onSelectAgent,
}: AgentRailProps) {
  const { t } = useTranslation(['agent', 'common']);
  const [search, setSearch] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<Agent>();
  const {
    agents,
    selectedAgent,
    loading,
    error,
    deleteAgent,
    loadAgents,
  } = useActiveAgentSlice((state) => ({
    agents: state.agents,
    selectedAgent: state.selectedAgent,
    loading: state.loading,
    error: state.error,
    deleteAgent: state.deleteAgent,
    loadAgents: state.loadAgents,
  }));

  const visibleAgents = useMemo(() => {
    const query = search.trim().toLowerCase();
    const filtered = query
      ? agents.filter((agent) =>
          [agent.name, agent.title, agent.description].some((value) =>
            value?.toLowerCase().includes(query),
          ),
        )
      : agents;
    return [...filtered].sort(
      (left, right) =>
        Number(Boolean(right.pinned)) - Number(Boolean(left.pinned)) ||
        (left.title || left.name).localeCompare(right.title || right.name),
    );
  }, [agents, search]);
  const pinnedAgents = visibleAgents.filter((agent) => agent.pinned);
  const otherAgents = visibleAgents.filter((agent) => !agent.pinned);

  const selectAgent = useCallback(
    (agent: Agent) => {
      void openAgentChatSession(agent, {
        reason: 'agent-roster-selection',
        draftTitle: t('agent.sidebar.newTopic'),
      }).catch((error) => {
        notifyError(error instanceof Error ? error.message : String(error));
      });
      onSelectAgent?.(agent);
    },
    [onSelectAgent, t],
  );

  const confirmAgentDelete = useCallback(
    (agent: Agent) => {
      setDeleteTarget(agent);
    },
    [],
  );

  const createLocalAgent = useCallback(() => {
    openAgentCreateFlow(onOpenProfile);
  }, [onOpenProfile]);

  if (collapsed) {
    return (
      <WindowDragRegion mode="self"><aside
        data-pt-agent-rail="collapsed"
        style={{
          width: 48,
          minWidth: 48,
          height: '100%',
          position: 'relative',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          padding: '12px 0 52px',
          borderRight: '1px solid var(--pt-border)',
          background: 'var(--pt-canvas)',
          boxSizing: 'border-box',
          overflow: 'hidden',
        }}
      >
        <IconButton
          actionId="agent.rail.create-collapsed"
          iconId="plus"
          iconSize={16}
          label={t('agent.chat.newAgent')}
          emphasis="quiet"
          data-pt-agent-create
          onActivate={() => void createLocalAgent()}
          style={{ width: 36, height: 36 }}
        />
        <IconButton
          actionId="agent.rail.search-toggle"
          iconId="search"
          iconSize={16}
          label={t('common.action.search', { ns: 'common' })}
          emphasis="quiet"
          onActivate={onToggle}
          style={{ width: 36, height: 36 }}
        />
        <div
          style={{
            flex: 1,
            minHeight: 0,
            width: '100%',
            overflowY: 'auto',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 4,
            paddingTop: 8,
          }}
        >
          {visibleAgents.map((agent) => (
            <button
              key={agent.id}
              type="button"
              title={agent.title || agent.name}
              aria-label={agent.title || agent.name}
              onClick={() => selectAgent(agent)}
              style={{
                width: 40,
                height: 42,
                border: 0,
                borderRadius: 7,
                background:
                  selectedAgent === agent.name ? 'var(--pt-primarySubtle)' : 'transparent',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
                padding: 0,
              }}
            >
              <AgentIconTile
                agent={agent}
                size={28}
                selected={selectedAgent === agent.name}
              />
            </button>
          ))}
        </div>
        <PanelToggleDock
          open={false}
          title={t('agent.chat.expandPanel')}
          onClick={onToggle}
        />
      </aside></WindowDragRegion>
    );
  }

  return (
    <>{deleteTarget && <AgentDeletionDialog agent={deleteTarget} onClose={() => setDeleteTarget(undefined)} onDelete={deleteAgent} />}
    <WindowDragRegion mode="self"><aside
      data-pt-agent-rail="expanded"
      style={{
        width: 230,
        minWidth: 230,
        height: '100%',
        position: 'relative',
        display: 'flex',
        flexDirection: 'column',
        padding: '12px 10px 52px',
        borderRight: '1px solid var(--pt-border)',
        background: 'var(--pt-canvas)',
        boxSizing: 'border-box',
        overflow: 'hidden',
      }}
    >
      <WindowDragRegion><div
        style={{
          height: 36,
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          marginBottom: 8,
        }}
      >
        <span
          style={{
            flex: 1,
            fontSize: 13,
            fontWeight: 700,
            color: 'var(--pt-text)',
          }}
        >
          {t('agent.chat.myAgents')}
        </span>
        <IconButton
          actionId="agent.rail.create"
          iconId="plus"
          iconSize={15}
          label={t('agent.chat.newAgent')}
          emphasis="quiet"
          data-pt-agent-create
          onActivate={() => void createLocalAgent()}
          style={{ width: 30, height: 30 }}
        />
      </div></WindowDragRegion>
      <TextField
        aria-label={t('agent.sidebar.searchAgents')}
        placeholder={t('agent.sidebar.searchAgents')}
        value={search}
        onValueChange={setSearch}
        clearable
        onClear={() => setSearch('')}
        leading={<Search size={14} />}
        appearance="search"
        density="compact"
      />
      {error && agents.length > 0 ? (
        <div
          data-pt-agent-lifecycle-error
          role="alert"
          style={{
            color: 'var(--pt-danger)',
            fontSize: 12,
            padding: '8px 4px 0',
          }}
        >
          {error}
        </div>
      ) : null}
      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', paddingTop: 8 }}>
        {loading && agents.length === 0 ? (
          <Skeleton lines={4} />
        ) : error && agents.length === 0 ? (
          <button
            type="button"
            onClick={() => void loadAgents()}
            style={{
              width: '100%',
              border: 0,
              background: 'transparent',
              color: 'var(--pt-danger)',
              cursor: 'pointer',
              padding: 12,
              textAlign: 'left',
            }}
          >
            {error}
          </button>
        ) : (
          <>
            {pinnedAgents.length > 0 && (
              <div style={{ padding: '8px 8px 4px', color: 'var(--pt-muted)', fontSize: 11, fontWeight: 700 }}>
                {t('agent.chat.pinned')}
              </div>
            )}
            {pinnedAgents.map((agent) => (
              <AgentRailItem
                key={agent.id}
                agent={agent}
                selected={selectedAgent === agent.name}
                onSelect={() => selectAgent(agent)}
                onEdit={() => onOpenProfile(agent.name)}
                onDelete={agent.name === 'assistant' ? undefined : () => confirmAgentDelete(agent)}
              />
            ))}
            <div style={{ padding: '8px 8px 4px', color: 'var(--pt-muted)', fontSize: 11, fontWeight: 700 }}>
              {t('agent.chat.allAgents')}
            </div>
            {otherAgents.map((agent) => (
              <AgentRailItem
                key={agent.id}
                agent={agent}
                selected={selectedAgent === agent.name}
                onSelect={() => selectAgent(agent)}
                onEdit={() => onOpenProfile(agent.name)}
                onDelete={agent.name === 'assistant' ? undefined : () => confirmAgentDelete(agent)}
              />
            ))}
          </>
        )}
      </div>
      <PanelToggleDock
        open
        title={t('agent.chat.collapsePanel')}
        onClick={onToggle}
      />
    </aside></WindowDragRegion></>
  );
}
