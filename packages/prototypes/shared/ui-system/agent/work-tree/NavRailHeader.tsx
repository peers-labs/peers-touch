import { useState } from 'react';
import { Icon, IconButton } from '@peers-touch/ui';
import { ModuleGantry } from '@peers-touch/ui-composite';
import { makeTranslate, usePrefs } from '../../prefs';

/** Primary rail perspective within 小派: aggregated tasks or agent groups. */
export type RailPrimaryMode = 'tasks' | 'agents';

/**
 * 小派 rail header — a thin configuration of the SHARED
 * {@link ModuleGantry} (same single source as the chat rail). It only
 * supplies the task/agent perspective tabs, the context-sensitive add tile and
 * the optional batch-manage tile. Search is the generic in-row inline swap
 * (never a floating overlay); geometry/interaction live in the composite.
 */
export interface NavRailHeaderProps {
  mode: RailPrimaryMode;
  onModeChange: (mode: RailPrimaryMode) => void;
  query: string;
  onQueryChange: (query: string) => void;
  onNewTask: () => void;
  onNewAgent: () => void;
  manage?: boolean;
  onToggleManage?: () => void;
}

export function NavRailHeader({
  mode, onModeChange, query, onQueryChange, onNewTask, onNewAgent,
  manage = false, onToggleManage,
}: NavRailHeaderProps) {
  const prefs = usePrefs();
  const t = makeTranslate(prefs.locale);
  const [searchOpen, setSearchOpen] = useState(false);

  const closeSearch = () => {
    setSearchOpen(false);
    onQueryChange('');
  };

  return (
    <ModuleGantry<RailPrimaryMode>
      preset="rail"
      className="pa-nav-header"
      tabsClassName="pa-nav-subnav"
      tabsAriaLabel={t('agent.nav.modeSwitch')}
      tabs={[
        { value: 'tasks', label: t('agent.nav.tabTasks'), leading: <Icon iconId="list-todo" size={13} /> },
        { value: 'agents', label: t('agent.nav.tabAgents'), leading: <Icon iconId="users" size={13} /> },
      ]}
      tabValue={mode}
      onTabChange={onModeChange}
      searchOpen={searchOpen}
      onSearchOpenChange={setSearchOpen}
      query={query}
      onQueryChange={onQueryChange}
      searchLabel={t('agent.topic.search')}
      closeLabel={t('agent.common.cancel')}
      searchActionId="agent.nav.search"
      closeActionId="agent.nav.search-close"
      searchButtonClassName="pa-nav-tile"
      closeClassName="pa-nav-tile pa-nav-search-close"
      onCloseSearch={closeSearch}
      actions={(
        <>
          {onToggleManage && (
            <IconButton
              actionId="agent.nav.manage"
              iconId="list-checks"
              iconSize={15}
              density="compact"
              className={`pa-nav-tile${manage ? ' is-active' : ''}`}
              label={manage ? t('agent.manage.exit') : t('agent.manage.enter')}
              aria-pressed={manage || undefined}
              emphasis={manage ? 'primary' : 'quiet'}
              onActivate={onToggleManage}
            />
          )}
          <IconButton
            actionId={mode === 'agents' ? 'agent.nav.new-agent' : 'agent.nav.new-task'}
            iconId="plus"
            iconSize={16}
            density="compact"
            className="pa-nav-tile"
            label={mode === 'agents' ? t('agent.nav.newAgent') : t('agent.nav.newTaskTop')}
            emphasis="quiet"
            onActivate={mode === 'agents' ? onNewAgent : onNewTask}
          />
        </>
      )}
    />
  );
}
