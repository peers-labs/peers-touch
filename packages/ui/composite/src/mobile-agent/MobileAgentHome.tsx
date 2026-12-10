import { useRef } from 'react';
import { Avatar, Button, Empty, geometry, Icon, IconButton, Menu, Segmented, TextField } from '@peers-touch/ui';
import { ConversationList, ConversationListViewport } from '../conversation-list/ConversationList';
import type { ConversationRowProps } from '../conversation-list/ConversationList';
import type { CompositeTranslate } from '../i18n';
import type { MobileAgentAction, MobileAgentModel } from './mobile-agent.types';
import { searchMobileAgent } from './mobile-agent-search';
import { mobileAgentTaskGroups } from './mobile-agent-task-order';
import { mobileAgentNeedsAttention, mobileAgentPhaseLabel as phaseLabel } from './mobile-agent-continuation';
import { mobileAgentVisible } from './mobile-agent-access';

export function MobileAgentHome({ model, dispatch, t }: {
  model: MobileAgentModel; dispatch: (action: MobileAgentAction) => void; t: CompositeTranslate;
}) {
  const searchInput = useRef<HTMLInputElement>(null);
  const ownAgents = model.agents.filter(agent => mobileAgentVisible(agent, model.actor.id));
  const groups = mobileAgentTaskGroups(model);
  const topics = [...groups.pinned, ...groups.unpinned];
  const { agents, hits } = searchMobileAgent(model);
  const query = model.search.trim();
  const cancelSearch = () => dispatch({ type: 'toggle-search' });
  const attentionCount = topics.filter(mobileAgentNeedsAttention).length;
  const agentRows = (items: (Pick<MobileAgentModel['agents'][number], 'id' | 'name' | 'description' | 'initial'>
    & Partial<Pick<MobileAgentModel['agents'][number], 'enabled' | 'systemOwned'>>)[]) => <ConversationList items={items} itemKey={item => item.id} label={t('mobile.agent.ui.common.agents')}
    row={item => ({
      actionId: `agent.open.${item.id}`, title: item.name, preview: item.description,
      avatar: <Avatar name={item.name} fallback={item.initial} {...geometry.avatar.catalog} />,
      metadata: item.enabled === false ? t('mobile.agent.ui.common.disabled') : item.systemOwned ? t('mobile.agent.ui.common.builtIn') : undefined,
      availability: item.enabled === false ? { kind: 'disabled', reason: t('mobile.agent.ui.home.agentDisabledReason') } : undefined,
      onOpen: () => {
        const hit = model.searchResults?.items.find(hit => hit.kind === 'agent' && hit.agentId === item.id);
        dispatch(hit ? { type: 'open-search-hit', id: hit.id } : { type: 'open-agent', id: item.id });
      },
    })} />;
  const taskGroup = (region: 'pinned' | 'unpinned') => {
    const items = groups[region].filter(item => !model.attentionOnly || mobileAgentNeedsAttention(item));
    if (!items.length) return null;
    const pinned = region === 'pinned';
    return <section className="ptc-mobile-agent-task-group" data-task-region={region}>
      <h2><span>{pinned && <Icon iconId="pin" size={12} />}{pinned ? t('mobile.agent.ui.home.pinned') : t('mobile.agent.ui.home.unpinned')} · {items.length}</span>
        {!model.attentionOnly && <small>{t('mobile.agent.ui.home.longPressSort')}</small>}</h2>
      <ConversationList items={items} itemKey={item => item.id}
        label={pinned ? t('mobile.agent.ui.home.pinnedTasks') : t('mobile.agent.ui.home.unpinnedTasks')}
        reorder={model.attentionOnly ? undefined : { labels: { handle: t('mobile.agent.ui.home.reorderHandle'), instructions: t('mobile.agent.ui.home.reorderInstructions'),
          moveUp: t('mobile.agent.ui.common.moveUp'), moveDown: t('mobile.agent.ui.common.moveDown'), first: t('mobile.agent.ui.home.reorderFirst'), last: t('mobile.agent.ui.home.reorderLast'),
          only: t('mobile.agent.ui.home.reorderOnly'), outside: t('mobile.agent.ui.home.reorderOutside'),
          position: (position, count) => t('mobile.agent.ui.home.reorderPosition', { position, count }) },
          onOrderChange: order => dispatch({ type: 'reorder-tasks', region, ids: order.map(item => item.id) }) }}
        row={(item): ConversationRowProps => {
          const identity = ownAgents.find(agent => agent.id === item.agentId);
          const turn = item.turns[item.turns.length - 1];
          return {
            actionId: `agent.topic.${item.id}`, title: item.title,
            preview: `${identity?.name}${item.continuation?.startedOn === 'desktop' ? t('mobile.agent.ui.home.desktopStartedSuffix') : ''}`, time: item.time, pinned,
            avatar: <Avatar name={identity?.name} fallback={identity?.initial} {...geometry.avatar.catalog} />,
            metadata: <span className="ptc-mobile-agent-phase"
              data-attention={turn && ['running', 'clarification', 'approval', 'stopping'].includes(turn.phase) || undefined}>
              {turn ? phaseLabel[turn.phase] : t('mobile.agent.ui.home.notStarted')}</span>,
            onOpen: () => dispatch({ type: 'open-topic', id: item.id }),
            actions: <Menu label={t('mobile.agent.ui.home.taskActionsAria', { title: item.title })} actions={[
              { id: `agent.task.pin.${item.id}`, label: pinned ? t('mobile.agent.ui.home.unpin') : t('mobile.agent.ui.home.pinTask'),
                leading: <Icon iconId={pinned ? 'pin-off' : 'pin'} size={16} />,
                onActivate: () => dispatch({ type: 'pin-task', id: item.id, pinned: !pinned }) },
            ]}><IconButton actionId={`agent.task.more.${item.id}`} iconId="more-horizontal" iconSize={14}
              label={t('mobile.agent.ui.home.taskActionsAria', { title: item.title })} emphasis="quiet" /></Menu>,
          };
        }} />
    </section>;
  };
  return <>
    <header className="ptc-mobile-agent-homebar" data-primary-search={model.searchOpen ? 'active' : 'idle'}>
      {model.searchOpen ? <>
        <span className="ptc-mobile-agent-home-search"><TextField ref={searchInput} appearance="search" framing="navigation" reveal density="comfortable"
          leading={<Icon iconId="search" size={18} />} aria-label={t('mobile.agent.ui.home.searchAria')}
          placeholder={t('mobile.agent.ui.home.searchPlaceholder')} value={model.search}
          onValueChange={value => dispatch({ type: 'search', value })} /></span>
        <Button actionId="agent.search.cancel" label={t('mobile.agent.ui.common.cancel')} emphasis="quiet" density="comfortable" onActivate={cancelSearch} />
      </> : <>
        <div className="ptc-mobile-agent-home-scope">
          <Segmented<'tasks' | 'agents'> label={t('mobile.agent.ui.home.viewLabel')} density="compact" appearance="navigation" value={model.homePane}
            options={[{ value: 'tasks', label: <span className="ptc-mobile-agent-scope-label"><Icon iconId="list-checks" size={13} />{t('mobile.agent.ui.common.tasks')}</span> },
              { value: 'agents', label: <span className="ptc-mobile-agent-scope-label"><Icon iconId="bot" size={13} />{t('mobile.agent.ui.common.agents')}</span> }]}
            onValueChange={value => { if (value) dispatch({ type: 'home-pane', value }); }} />
        </div>
        <IconButton actionId="agent.search" iconId="search" iconSize={17} label={t('mobile.agent.ui.home.searchAria')} emphasis="quiet"
          density="comfortable" onActivate={() => dispatch({ type: 'toggle-search' })} />
        <Menu label={t('mobile.agent.ui.common.add')} actions={[
          { id: 'agent.create.task', label: t('mobile.agent.ui.common.newTask'), leading: <Icon iconId="list-checks" />,
            onActivate: () => dispatch({ type: 'overlay', value: { kind: 'new-task' } }) },
          { id: 'agent.create.agent', label: t('mobile.agent.ui.common.newAgent'), leading: <Icon iconId="bot" />,
            onActivate: () => dispatch({ type: 'overlay', value: { kind: 'new-agent' } }) },
        ]}><IconButton actionId="agent.create" iconId="plus" iconSize={17} label={t('mobile.agent.ui.common.add')} emphasis="quiet" density="comfortable" /></Menu>
      </>}
    </header>
    <ConversationListViewport className="ptc-mobile-agent-list"
      aria-label={model.searchOpen ? t('mobile.agent.ui.home.searchResultsAria') : model.homePane === 'tasks' ? t('mobile.agent.ui.home.tasksListAria') : t('mobile.agent.ui.home.agentsListAria')}>
      {model.searchOpen ? query ? <>
        {model.searchResults?.phase === 'loading' && <p className="ptc-mobile-agent-search-hint" role="status">{t('mobile.agent.ui.home.searching')}</p>}
        {model.searchResults?.phase === 'failed' && <Empty role="alert"
          description={model.searchResults.error}
          action={<Button actionId="agent.search.retry" label={t('mobile.agent.ui.common.retry')} emphasis="quiet"
            onActivate={() => dispatch({ type: 'retry-search' })} />} />}
        {!!agents.length && <section><h2>{t('mobile.agent.ui.home.agentsCount', { count: agents.length })}</h2>{agentRows(agents)}</section>}
        {!!hits.length && <section><h2>{t('mobile.agent.ui.home.tasksAndChatCount', { count: hits.length })}</h2><ConversationList items={hits}
          itemKey={hit => hit.id} label={t('mobile.agent.ui.home.tasksAndChat')} row={hit => {
          const identity = ownAgents.find(agent => agent.id === hit.topic.agentId);
          return {
            actionId: `agent.search.hit.${hit.id}`, title: hit.topic.title,
            avatar: <Avatar name={identity?.name} fallback={identity?.initial} {...geometry.avatar.catalog} />,
            preview: `${identity?.name ?? model.searchResults?.items.find(item => item.id === hit.id)?.agentName ?? ''} · ${hit.source}`, detail: hit.snippet,
            metadata: hit.topic.archived ? t('mobile.agent.ui.common.archived') : undefined,
            onOpen: () => dispatch(hit.remote ? { type: 'open-search-hit', id: hit.id }
              : { type: 'open-topic', id: hit.topic.id, turnId: hit.turnId }),
          };
        }} /></section>}
        {model.searchResults?.hasMore && model.searchResults.phase === 'ready' && <Button
          actionId="agent.search.next" label={t('mobile.agent.ui.common.nextPage')} emphasis="quiet"
          onActivate={() => dispatch({ type: 'next-search-page' })} />}
        {!agents.length && !hits.length && (!model.searchResults || model.searchResults.phase === 'ready') && <Empty className="ptc-mobile-agent-search-empty" role="status"
          description={<strong className="ptc-mobile-agent-search-empty-title">{t('mobile.agent.ui.home.noMatchTitle')}</strong>}
          action={<Button actionId="agent.search.clear" label={t('mobile.agent.ui.home.clearSearch')} emphasis="quiet" onActivate={() => {
            dispatch({ type: 'search', value: '' });
            searchInput.current?.focus({ preventScroll: true });
          }} />}>
          <span className="ptc-mobile-agent-search-empty-detail">{t('mobile.agent.ui.home.noMatchDetail')}</span>
        </Empty>}
      </> : <p className="ptc-mobile-agent-search-hint">{t('mobile.agent.ui.home.searchStartHint')}</p> : <>
        {model.homePane === 'agents' ? agentRows(ownAgents) : <>
          {!!topics.length && <Button actionId="agent.tasks.attention" emphasis="quiet" aria-pressed={!!model.attentionOnly}
            label={model.attentionOnly ? t('mobile.agent.ui.home.viewAllTasks') : t('mobile.agent.ui.home.attentionCount', { count: attentionCount })}
            leading={<Icon iconId="circle-check-big" size={14} />} onActivate={() => dispatch({ type: 'toggle-attention' })} />}
          {taskGroup('pinned')}{taskGroup('unpinned')}
          {model.attentionOnly && !attentionCount && <p className="ptc-mobile-agent-search-hint">{t('mobile.agent.ui.home.attentionEmpty')}</p>}
        </>}
        {!(model.homePane === 'agents' ? ownAgents : topics).length && <div className="ptc-mobile-agent-empty">
          <Icon iconId={model.homePane === 'tasks' ? 'list-checks' : 'bot'} size={32} />
          <h2>{model.homePane === 'tasks' ? t('mobile.agent.ui.home.emptyTasksTitle') : t('mobile.agent.ui.home.emptyAgentsTitle')}</h2>
          <p>{model.homePane === 'tasks' ? t('mobile.agent.ui.home.emptyTasksHint') : t('mobile.agent.ui.home.emptyAgentsHint')}</p>
          <Button actionId="agent.empty.action" label={model.homePane === 'tasks' ? t('mobile.agent.ui.common.newTask') : t('mobile.agent.ui.common.reconnect')} emphasis="primary"
            onActivate={() => model.homePane === 'tasks' ? dispatch({ type: 'overlay', value: { kind: 'new-task' } }) : dispatch({ type: 'recover' })} />
        </div>}
        <div className="ptc-mobile-agent-home-links">
          <Button actionId="agent.home.reminders" label={t('mobile.agent.ui.common.myReminders')} emphasis="quiet" onActivate={() => dispatch({ type: 'open-page', page: 'reminders' })} />
          <Button actionId="agent.home.outcomes" label={t('mobile.agent.ui.common.myOutcomes')} emphasis="quiet" onActivate={() => dispatch({ type: 'open-page', page: 'outcomes' })} />
        </div>
      </>}
    </ConversationListViewport>
  </>;
}
