/**
 * AgentListBody — the Agents-mode list rendered inside the shared rail shell.
 *
 * Extracted from AgentRoster so the rail frame (head/search/dock/collapse) is
 * owned once and reused by the Tasks list. This host owns grouping and fixture
 * actions; the shared roster row owns selection and overflow presentation.
 */
import { useMemo } from 'react';
import { AgentAvatar, Badge, Empty, ScrollArea, Tag } from '@peers-touch/ui';
import { AgentRosterRowSurface } from './AgentRosterRowSurface';
import type { Translate } from '../prefs';
import type { AgentRecord } from './types';

interface AgentListBodyProps {
  agents: readonly AgentRecord[];
  selectedId: string;
  query: string;
  t: Translate;
  onSelect: (id: string) => void;
  onOpenProfile: (id: string) => void;
  onRequestDelete: (agent: AgentRecord) => void;
}

export function AgentListBody({
  agents, selectedId, query, t, onSelect, onOpenProfile, onRequestDelete,
}: AgentListBodyProps) {
  const visible = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    const filtered = q
      ? agents.filter(a => a.name.toLocaleLowerCase().includes(q)
        || a.description.toLocaleLowerCase().includes(q))
      : [...agents];
    return filtered.sort((left, right) =>
      Number(Boolean(right.pinned)) - Number(Boolean(left.pinned))
      // The system-owned Peer (小派) is the primary entry and stays first
      // regardless of locale/name collation.
      || Number(Boolean(right.systemOwned)) - Number(Boolean(left.systemOwned))
      || left.name.localeCompare(right.name));
  }, [agents, query]);

  const pinned = visible.filter(agent => agent.pinned);
  const others = visible.filter(agent => !agent.pinned);

  if (visible.length === 0) {
    return <Empty description={t('agent.roster.search')} />;
  }

  return (
    <ScrollArea className="pa-rail__list">
      {pinned.length > 0 && (
        <p className="pa-group-label">{t('agent.common.pinned')}</p>
      )}
      {pinned.map(agent => (
        <AgentRow
          key={agent.id}
          agent={agent}
          selected={agent.id === selectedId}
          t={t}
          onSelect={onSelect}
          onOpenProfile={onOpenProfile}
          onRequestDelete={onRequestDelete}
        />
      ))}
      <p className="pa-group-label">{t('agent.common.all')}</p>
      {others.map(agent => (
        <AgentRow
          key={agent.id}
          agent={agent}
          selected={agent.id === selectedId}
          t={t}
          onSelect={onSelect}
          onOpenProfile={onOpenProfile}
          onRequestDelete={onRequestDelete}
        />
      ))}
    </ScrollArea>
  );
}

function AgentRow({
  agent, selected, t, onSelect, onOpenProfile, onRequestDelete,
}: {
  agent: AgentRecord;
  selected: boolean;
  t: Translate;
  onSelect: (id: string) => void;
  onOpenProfile: (id: string) => void;
  onRequestDelete: (agent: AgentRecord) => void;
}) {
  return (
    <AgentRosterRowSurface
      id={agent.id}
      name={agent.name}
      title={agent.name}
      description={agent.description}
      isDefault={Boolean(agent.systemOwned)}
      selected={selected}
      onSelect={() => onSelect(agent.id)}
      avatar={(
        <AgentAvatar name={agent.name} size={34} data-identity="agent">
          {agent.avatarMode === 'emoji' ? agent.avatarValue : undefined}
        </AgentAvatar>
      )}
      status={agent.status === 'disabled'
        ? <Tag tone="warning">{t('agent.status.disabled')}</Tag>
        : <Badge indicator tone="success" label={t('agent.status.active')} />}
      menuLabel={t('agent.common.menu')}
      profile={{ label: t('agent.common.profile'), onActivate: () => onOpenProfile(agent.id) }}
      deleteAction={agent.systemOwned
        ? undefined
        : { label: t('agent.common.delete'), onActivate: () => onRequestDelete(agent) }}
    />
  );
}
