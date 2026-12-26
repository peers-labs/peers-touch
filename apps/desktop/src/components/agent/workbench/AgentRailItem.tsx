import { AgentRosterRow } from '@peers-touch/ui-composite/agent';
import { useTranslation } from 'react-i18next';
import type { Agent } from '../../../services/desktop_api';
import { AgentIconTile } from '../AgentIconTile';

type Props = {
  agent: Agent;
  selected: boolean;
  onSelect: () => void;
  onEdit: () => void;
  onDelete?: () => void;
};

/** Adapts the Desktop Agent projection and its existing actions to the shared row. */
export function AgentRailItem({ agent, selected, onSelect, onEdit, onDelete }: Props) {
  const { t } = useTranslation('agent');
  return (
    <AgentRosterRow
      id={agent.id}
      name={agent.name}
      title={agent.title || agent.name}
      description={agent.description}
      isDefault={Boolean(agent.isDefault)}
      selected={selected}
      avatar={<AgentIconTile agent={agent} size={28} selected={selected} />}
      menuLabel={t('agent.chat.menu.actions')}
      profile={{ label: t('agent.profile.title'), onActivate: onEdit }}
      deleteAction={onDelete ? { label: t('agent.chat.menu.delete'), onActivate: onDelete } : undefined}
      onSelect={onSelect}
    />
  );
}
