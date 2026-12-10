import { useRef } from 'react';
import { Avatar, Button, Empty, geometry, Icon, IconButton, Menu, Segmented, TextField } from '@peers-touch/ui';
import { ConversationList, ConversationListViewport } from '../conversation-list/ConversationList';
import type { ConversationRowProps } from '../conversation-list/ConversationList';
import type { MobileAgentAction, MobileAgentModel } from './mobile-agent.types';
import { searchMobileAgent } from './mobile-agent-search';
import { mobileAgentTaskGroups } from './mobile-agent-task-order';
import { mobileAgentNeedsAttention, mobileAgentPhaseLabel as phaseLabel } from './mobile-agent-continuation';
import { mobileAgentVisible } from './mobile-agent-access';

export function MobileAgentHome({ model, dispatch }: {
  model: MobileAgentModel; dispatch: (action: MobileAgentAction) => void;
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
    & Partial<Pick<MobileAgentModel['agents'][number], 'enabled' | 'systemOwned'>>)[]) => <ConversationList items={items} itemKey={item => item.id} label="Agents"
    row={item => ({
      actionId: `agent.open.${item.id}`, title: item.name, preview: item.description,
      avatar: <Avatar name={item.name} fallback={item.initial} {...geometry.avatar.catalog} />,
      metadata: item.enabled === false ? '已停用' : item.systemOwned ? '内置' : undefined,
      availability: item.enabled === false ? { kind: 'disabled', reason: '该 Agent 已停用，当前不能开始新工作。' } : undefined,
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
      <h2><span>{pinned && <Icon iconId="pin" size={12} />}{pinned ? '置顶' : '未置顶'} · {items.length}</span>
        {!model.attentionOnly && <small>长按排序</small>}</h2>
      <ConversationList items={items} itemKey={item => item.id}
        label={pinned ? '置顶 Tasks' : '未置顶 Tasks'}
        reorder={model.attentionOnly ? undefined : { labels: { handle: '排序', instructions: '长按 Task 后拖动，只能在当前分区排序。也可用键盘抓取和方向键移动。',
          moveUp: '上移', moveDown: '下移', first: '已在本区第一位', last: '已在本区最后一位',
          only: '本区只有一个 Task', outside: '只能在当前分区排序，越区松手将恢复原位。',
          position: (position, count) => `本区第 ${position} 项，共 ${count} 项` },
          onOrderChange: order => dispatch({ type: 'reorder-tasks', region, ids: order.map(item => item.id) }) }}
        row={(item): ConversationRowProps => {
          const identity = ownAgents.find(agent => agent.id === item.agentId);
          const turn = item.turns[item.turns.length - 1];
          return {
            actionId: `agent.topic.${item.id}`, title: item.title,
            preview: `${identity?.name}${item.continuation?.startedOn === 'desktop' ? ' · 电脑发起' : ''}`, time: item.time, pinned,
            avatar: <Avatar name={identity?.name} fallback={identity?.initial} {...geometry.avatar.catalog} />,
            metadata: <span className="ptc-mobile-agent-phase"
              data-attention={turn && ['running', 'clarification', 'approval', 'stopping'].includes(turn.phase) || undefined}>
              {turn ? phaseLabel[turn.phase] : '尚未开始'}</span>,
            onOpen: () => dispatch({ type: 'open-topic', id: item.id }),
            actions: <Menu label={`${item.title} · Task 操作`} actions={[
              { id: `agent.task.pin.${item.id}`, label: pinned ? '取消置顶' : '置顶 Task',
                leading: <Icon iconId={pinned ? 'pin-off' : 'pin'} size={16} />,
                onActivate: () => dispatch({ type: 'pin-task', id: item.id, pinned: !pinned }) },
            ]}><IconButton actionId={`agent.task.more.${item.id}`} iconId="more-horizontal" iconSize={14}
              label={`${item.title} · Task 操作`} emphasis="quiet" /></Menu>,
          };
        }} />
    </section>;
  };
  return <>
    <header className="ptc-mobile-agent-homebar" data-primary-search={model.searchOpen ? 'active' : 'idle'}>
      {model.searchOpen ? <>
        <span className="ptc-mobile-agent-home-search"><TextField ref={searchInput} appearance="search" framing="navigation" reveal density="comfortable"
          leading={<Icon iconId="search" size={18} />} aria-label="Agent 全局搜索"
          placeholder="搜索 Agent、Tasks 和对话内容" value={model.search}
          onValueChange={value => dispatch({ type: 'search', value })} /></span>
        <Button actionId="agent.search.cancel" label="取消" emphasis="quiet" density="comfortable" onActivate={cancelSearch} />
      </> : <>
        <div className="ptc-mobile-agent-home-scope">
          <Segmented<'tasks' | 'agents'> label="Agent 视图" density="compact" appearance="navigation" value={model.homePane}
            options={[{ value: 'tasks', label: <span className="ptc-mobile-agent-scope-label"><Icon iconId="list-checks" size={13} />Tasks</span> },
              { value: 'agents', label: <span className="ptc-mobile-agent-scope-label"><Icon iconId="bot" size={13} />Agents</span> }]}
            onValueChange={value => { if (value) dispatch({ type: 'home-pane', value }); }} />
        </div>
        <IconButton actionId="agent.search" iconId="search" iconSize={17} label="Agent 全局搜索" emphasis="quiet"
          density="comfortable" onActivate={() => dispatch({ type: 'toggle-search' })} />
        <Menu label="新增" actions={[
          { id: 'agent.create.task', label: '新增 Task', leading: <Icon iconId="list-checks" />,
            onActivate: () => dispatch({ type: 'overlay', value: { kind: 'new-task' } }) },
          { id: 'agent.create.agent', label: '新增 Agent', leading: <Icon iconId="bot" />,
            onActivate: () => dispatch({ type: 'overlay', value: { kind: 'new-agent' } }) },
        ]}><IconButton actionId="agent.create" iconId="plus" iconSize={17} label="新增" emphasis="quiet" density="comfortable" /></Menu>
      </>}
    </header>
    <ConversationListViewport className="ptc-mobile-agent-list"
      aria-label={model.searchOpen ? 'Agent 全局搜索结果' : model.homePane === 'tasks' ? 'Tasks 列表' : 'Agents 列表'}>
      {model.searchOpen ? query ? <>
        {model.searchResults?.phase === 'loading' && <p className="ptc-mobile-agent-search-hint" role="status">正在搜索…</p>}
        {model.searchResults?.phase === 'failed' && <Empty role="alert"
          description={model.searchResults.error}
          action={<Button actionId="agent.search.retry" label="重试" emphasis="quiet"
            onActivate={() => dispatch({ type: 'retry-search' })} />} />}
        {!!agents.length && <section><h2>Agents · {agents.length}</h2>{agentRows(agents)}</section>}
        {!!hits.length && <section><h2>Tasks 与对话 · {hits.length}</h2><ConversationList items={hits}
          itemKey={hit => hit.id} label="Tasks 与对话" row={hit => {
          const identity = ownAgents.find(agent => agent.id === hit.topic.agentId);
          return {
            actionId: `agent.search.hit.${hit.id}`, title: hit.topic.title,
            avatar: <Avatar name={identity?.name} fallback={identity?.initial} {...geometry.avatar.catalog} />,
            preview: `${identity?.name ?? model.searchResults?.items.find(item => item.id === hit.id)?.agentName ?? ''} · ${hit.source}`, detail: hit.snippet,
            metadata: hit.topic.archived ? '已归档' : undefined,
            onOpen: () => dispatch(hit.remote ? { type: 'open-search-hit', id: hit.id }
              : { type: 'open-topic', id: hit.topic.id, turnId: hit.turnId }),
          };
        }} /></section>}
        {model.searchResults?.hasMore && model.searchResults.phase === 'ready' && <Button
          actionId="agent.search.next" label="下一页" emphasis="quiet"
          onActivate={() => dispatch({ type: 'next-search-page' })} />}
        {!agents.length && !hits.length && (!model.searchResults || model.searchResults.phase === 'ready') && <Empty className="ptc-mobile-agent-search-empty" role="status"
          description={<strong className="ptc-mobile-agent-search-empty-title">没有找到匹配内容</strong>}
          action={<Button actionId="agent.search.clear" label="清空搜索" emphasis="quiet" onActivate={() => {
            dispatch({ type: 'search', value: '' });
            searchInput.current?.focus({ preventScroll: true });
          }} />}>
          <span className="ptc-mobile-agent-search-empty-detail">换个名称或关键词再试试。</span>
        </Empty>}
      </> : <p className="ptc-mobile-agent-search-hint">输入名称或关键词开始搜索。</p> : <>
        {model.homePane === 'agents' ? agentRows(ownAgents) : <>
          {!!topics.length && <Button actionId="agent.tasks.attention" emphasis="quiet" aria-pressed={!!model.attentionOnly}
            label={model.attentionOnly ? '查看全部 Tasks' : `待我处理 · ${attentionCount}`}
            leading={<Icon iconId="circle-check-big" size={14} />} onActivate={() => dispatch({ type: 'toggle-attention' })} />}
          {taskGroup('pinned')}{taskGroup('unpinned')}
          {model.attentionOnly && !attentionCount && <p className="ptc-mobile-agent-search-hint">暂时没有需要你回答或允许的任务。</p>}
        </>}
        {!(model.homePane === 'agents' ? ownAgents : topics).length && <div className="ptc-mobile-agent-empty">
          <Icon iconId={model.homePane === 'tasks' ? 'list-checks' : 'bot'} size={32} />
          <h2>{model.homePane === 'tasks' ? '开始你的第一个 Task' : '当前账号的助手尚未就绪'}</h2>
          <p>{model.homePane === 'tasks' ? '选择一个 Agent，开始新的会话。' : '恢复连接后重新读取你的 Agent。'}</p>
          <Button actionId="agent.empty.action" label={model.homePane === 'tasks' ? '新增 Task' : '恢复连接'} emphasis="primary"
            onActivate={() => model.homePane === 'tasks' ? dispatch({ type: 'overlay', value: { kind: 'new-task' } }) : dispatch({ type: 'recover' })} />
        </div>}
        <div className="ptc-mobile-agent-home-links">
          <Button actionId="agent.home.reminders" label="我的提醒" emphasis="quiet" onActivate={() => dispatch({ type: 'open-page', page: 'reminders' })} />
          <Button actionId="agent.home.outcomes" label="我的成果" emphasis="quiet" onActivate={() => dispatch({ type: 'open-page', page: 'outcomes' })} />
        </div>
      </>}
    </ConversationListViewport>
  </>;
}
