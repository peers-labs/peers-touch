import { AgentRosterRow, type AgentRosterRowProps } from '@peers-touch/ui-composite/agent';

export function AgentRosterRowSurface({
  id, name, title, description, isDefault, selected, avatar, status,
  menuLabel, profile, deleteAction, onSelect,
}: AgentRosterRowProps) {
  return (
    <AgentRosterRow
      id={id} name={name} title={title} description={description} isDefault={isDefault}
      selected={selected} avatar={avatar} status={status} menuLabel={menuLabel} profile={profile}
      deleteAction={deleteAction} onSelect={onSelect}
    />
  );
}
