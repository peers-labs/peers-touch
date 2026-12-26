import type { ReactNode } from 'react';
import { Button, IconButton, Menu, Text, type MenuEntry } from '@peers-touch/ui';
import './agent-roster-row.css';

type RosterAction = { label: string; onActivate: () => void };

export interface AgentRosterRowProps {
  id: string;
  name: string;
  title: string;
  description?: string;
  isDefault: boolean;
  selected: boolean;
  avatar: ReactNode;
  status?: ReactNode;
  menuLabel: string;
  profile: RosterAction;
  deleteAction?: RosterAction;
  onSelect: () => void;
}

/** Selection and overflow are separate native buttons. The host supplies the permitted actions. */
export function AgentRosterRow({
  id, name, title, description, isDefault, selected, avatar, status,
  menuLabel, profile, deleteAction, onSelect,
}: AgentRosterRowProps) {
  const actions: MenuEntry[] = [{
    id: `agent.row.profile.${id}`,
    label: profile.label,
    iconId: 'user',
    data: { 'pt-agent-id': id, 'pt-agent-menu-action': 'edit' },
    onActivate: profile.onActivate,
  }];
  if (deleteAction) actions.push({
    id: `agent.row.delete.${id}`,
    label: deleteAction.label,
    iconId: 'delete',
    tone: 'danger',
    data: { 'pt-agent-id': id, 'pt-agent-menu-action': 'delete' },
    onActivate: deleteAction.onActivate,
  });

  return (
    <div className="ptc-agent-roster-row">
      <Button
        actionId={`agent.roster.select.${id}`}
        emphasis="quiet"
        contentAlign="start"
        className="ptc-agent-roster-row__select"
        data-pt-agent-default={isDefault ? 'true' : 'false'}
        data-pt-agent-id={id}
        data-pt-agent-name={name}
        data-pt-agent-row
        aria-current={selected ? 'page' : undefined}
        onActivate={onSelect}
      >
        {avatar}
        <span className="ptc-agent-roster-row__text">
          <Text strong truncate title={title}>{title}</Text>
          {description && (
            <Text className="ptc-agent-roster-row__description" tone="secondary" truncate title={description}>
              {description}
            </Text>
          )}
        </span>
        {status}
      </Button>
      <Menu actions={actions} placement="bottom" label={menuLabel} className="ptc-agent-roster-row__menu">
        <IconButton
          actionId={`agent.roster.menu.${id}`}
          iconId="more-horizontal"
          iconSize={15}
          label={menuLabel}
          emphasis="quiet"
          density="compact"
          data-pt-agent-id={id}
          data-pt-agent-menu
        />
      </Menu>
    </div>
  );
}
