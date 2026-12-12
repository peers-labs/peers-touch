import { useState } from 'react';
import { Button, Empty, Flex, Icon, ScrollArea, Tag, Text, TextField } from '@peers-touch/ui';
import type { LedgerTab } from './task-types';
import type { TaskLedgerController } from './useTaskLedger';
import { TaskCard } from './TaskCard';

const TABS: readonly { id: LedgerTab; label: string }[] = [
  { id: 'need', label: '需要你' },
  { id: 'doing', label: '进行中' },
  { id: 'art', label: '成果' },
  { id: 'history', label: '历史' },
];

export function TaskLedger({ ledger }: { ledger: TaskLedgerController }) {
  const [tab, setTab] = useState<LedgerTab>('need');
  const [goal, setGoal] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

  const counts: Record<LedgerTab, number> = {
    need: ledger.needCount,
    doing: ledger.doingCount,
    art: ledger.artifactCount,
    history: ledger.history.length,
  };

  const submitGoal = () => {
    const value = goal.trim();
    if (!value) return;
    ledger.createGoal(value);
    setGoal('');
    setTab('doing');
  };

  const openArtifact = (title: string) => {
    setNotice(`原型模拟：打开「${title}」（落地后为可打开的 Station 产物链接）`);
  };

  return (
    <div className="pa-task-ledger" data-pt-task-ledger>
      <div className="pa-task-ledger__composer">
        <TextField
          aria-label="交给小派的目标"
          placeholder="把要推进的事交给小派，例如：持续跟进这个 PR 直到合并"
          value={goal}
          onValueChange={setGoal}
          onKeyDown={event => { if (event.key === 'Enter') submitGoal(); }}
        />
        <Button actionId="task.goal.send" emphasis="primary" density="compact"
          aria-label="发送目标" onActivate={submitGoal}>
          <Icon iconId="send" size={15} />
        </Button>
        {ledger.delivery ? (
          <Text type={ledger.delivery.tone === 'accepted' ? 'success' : 'muted'} className="pa-task-ledger__delivery">
            {ledger.delivery.tone === 'accepted' ? <Icon iconId="circle-check-big" size={12} /> : null}
            {ledger.delivery.label}
          </Text>
        ) : null}
      </div>

      <div className="pa-task-tabs" role="tablist" aria-label="任务分段">
        {TABS.map(item => {
          const active = tab === item.id;
          const urgent = item.id === 'need' && counts.need > 0;
          return (
            <Button
              key={item.id}
              actionId={`task.tab.${item.id}`}
              emphasis={active ? 'secondary' : 'quiet'}
              density="compact"
              className={`pa-task-tab${active ? ' is-active' : ''}`}
              aria-current={active ? 'page' : undefined}
              onActivate={() => setTab(item.id)}
            >
              <span>{item.label}</span>
              <Tag tone={urgent ? 'danger' : active ? 'success' : 'neutral'} className="pa-task-tab__count">
                {counts[item.id]}
              </Tag>
            </Button>
          );
        })}
      </div>

      <ScrollArea className="pa-task-ledger__scroll" scrollbarVisibility="activity">
        <div className="pa-task-ledger__list">
          {tab === 'need' ? (
            ledger.need.length === 0 ? (
              <Empty className="pa-task-empty" description="没有需要你决策的事，小派正在自主推进" />
            ) : (
              ledger.need.map(task => (
                <TaskCard key={task.id} task={task} artifacts={ledger.artifacts}
                  onAnswer={ledger.answerQuestion} onApproval={ledger.decideApproval} />
              ))
            )
          ) : null}

          {tab === 'doing' ? (
            ledger.doing.length === 0 ? (
              <Empty className="pa-task-empty" description="当前没有进行中的任务" />
            ) : (
              ledger.doing.map(task => (
                <TaskCard key={task.id} task={task} artifacts={ledger.artifacts}
                  onAnswer={ledger.answerQuestion} onApproval={ledger.decideApproval}
                  defaultExpanded={task.status === 'active'} />
              ))
            )
          ) : null}

          {tab === 'art' ? (
            ledger.artifacts.length === 0 ? (
              <Empty className="pa-task-empty" description="任务完成后的产物会集中在这里" />
            ) : (
              <Flex direction="column" gap={10}>
                {ledger.artifacts.map(artifact => (
                  <div key={artifact.id} className="pa-art-card" data-pt-artifact={artifact.id}>
                    <Flex gap={10} align="center">
                      <span className="pa-art-card__icon"><Icon iconId="file-text" size={17} /></span>
                      <div className="pa-art-card__heading">
                        <Text strong className="pa-art-card__title">{artifact.title}</Text>
                        <Text type="muted" className="pa-art-card__meta">{artifact.updatedLabel} · {artifact.kind}</Text>
                      </div>
                    </Flex>
                    <Text type="secondary" className="pa-art-card__summary">{artifact.summary}</Text>
                    <Flex gap={8}>
                      <Button actionId={`artifact.open.${artifact.id}`} emphasis="primary" density="compact"
                        onActivate={() => openArtifact(artifact.title)}>打开产物</Button>
                      <Button actionId={`artifact.process.${artifact.id}`} emphasis="quiet" density="compact"
                        onActivate={() => setNotice(`原型模拟：展开「${artifact.title}」的执行过程账本`)}>查看过程</Button>
                    </Flex>
                  </div>
                ))}
                {notice ? <Text type="secondary" className="pa-task-notice">{notice}</Text> : null}
              </Flex>
            )
          ) : null}

          {tab === 'history' ? (
            ledger.history.length === 0 ? (
              <Empty className="pa-task-empty" description="已完成与已取消的任务会归档到这里" />
            ) : (
              ledger.history.map(task => (
                <TaskCard key={task.id} task={task} artifacts={ledger.artifacts}
                  onAnswer={ledger.answerQuestion} onApproval={ledger.decideApproval}
                  defaultExpanded={false} />
              ))
            )
          ) : null}
        </div>
      </ScrollArea>
    </div>
  );
}
