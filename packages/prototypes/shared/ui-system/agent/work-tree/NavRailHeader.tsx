import { useState } from 'react';
import { Icon, IconButton, Menu, Segmented, TextField } from '@peers-touch/ui';
import { makeTranslate, usePrefs } from '../../prefs';
import type { RailViewMode } from './useWorkTreePreference';

/**
 * Unified rail header, mirroring the established ChatRail 消息/联系人 row:
 * a compact icon+label segmented control on the left and quiet search/add
 * tiles on the right of the SAME row. Search expands inline into a field.
 * Add offers two entries: a plain conversation (implicit common space, no
 * directory) and a task (goal + required working directory).
 */
export interface NavRailHeaderProps {
  view: RailViewMode;
  onViewChange: (view: RailViewMode) => void;
  query: string;
  onQueryChange: (query: string) => void;
  onNewConversation: () => void;
  onNewTask: () => void;
}

export function NavRailHeader({ view, onViewChange, query, onQueryChange, onNewConversation, onNewTask }: NavRailHeaderProps) {
  const prefs = usePrefs();
  const t = makeTranslate(prefs.locale);
  const [searchOpen, setSearchOpen] = useState(false);

  const closeSearch = () => {
    setSearchOpen(false);
    onQueryChange('');
  };

  if (searchOpen) {
    return (
      <header className="pa-nav-header" data-rail-search="active">
        <span className="pa-nav-search">
          <TextField
            appearance="search"
            reveal
            density="compact"
            frameClassName="pa-nav-search-field"
            leading={<Icon iconId="search" size={14} />}
            clearable
            autoFocus
            aria-label={t('agent.topic.search')}
            placeholder={t('agent.topic.search')}
            value={query}
            onValueChange={onQueryChange}
            onClear={() => onQueryChange('')}
            onKeyDown={event => {
              if (event.key === 'Escape') {
                event.preventDefault();
                closeSearch();
              }
            }}
          />
        </span>
        <IconButton
          actionId="agent.nav.search-close"
          iconId="close"
          iconSize={15}
          density="compact"
          className="pa-nav-tile"
          label={t('agent.common.cancel')}
          emphasis="quiet"
          onActivate={closeSearch}
        />
      </header>
    );
  }

  return (
    <header className="pa-nav-header" data-rail-search="idle">
      <div className="pa-nav-tabs">
        <Segmented<RailViewMode>
          className="pa-nav-subnav"
          density="compact"
          fullWidth
          autoIconOnly={false}
          aria-label={t('agent.workTree.switchLabel')}
          value={view}
          onValueChange={value => { if (value) onViewChange(value); }}
          options={[
            { value: 'tree', label: t('agent.workTree.viewTree'), leading: <Icon iconId="list-tree" size={13} /> },
            { value: 'timeline', label: t('agent.workTree.viewTimeline'), leading: <Icon iconId="history" size={13} /> },
          ]}
        />
      </div>
      <IconButton
        actionId="agent.nav.search"
        iconId="search"
        iconSize={15}
        density="compact"
        className="pa-nav-tile"
        label={t('agent.topic.search')}
        emphasis="quiet"
        onActivate={() => setSearchOpen(true)}
      />
      <Menu
        placement="bottom"
        label={t('agent.nav.newMenu')}
        actions={[
          {
            id: 'agent.nav.new-conversation',
            label: t('agent.nav.newConversation'),
            leading: <Icon iconId="message-square-plus" size={14} />,
            onActivate: onNewConversation,
          },
          {
            id: 'agent.nav.new-task',
            label: t('agent.nav.newTask'),
            leading: <Icon iconId="list-todo" size={14} />,
            onActivate: onNewTask,
          },
        ]}
      >
        <IconButton
          actionId="agent.nav.new"
          iconId="plus"
          iconSize={16}
          density="compact"
          className="pa-nav-tile"
          label={t('agent.topic.new')}
          emphasis="quiet"
        />
      </Menu>
    </header>
  );
}
