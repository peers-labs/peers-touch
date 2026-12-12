import { useContext, useState } from 'react';
import { Button, Empty, Flex, Icon, ScrollArea, Text, TextField } from '@peers-touch/ui';
import type { Artifact, LedgerTab, Task } from './task-types';
import type { TaskLedgerController } from './useTaskLedger';
import { TaskCard } from './TaskCard';
import { MindCard, MindRow } from './MindItems';
import { OutputOpenContext } from '../conversation/output-open-context';
import type { OutputView } from '../conversation/types';

const TABS: readonly { id: LedgerTab; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'need', label: '等你' },
  { id: 'doing', label: '推进' },
  { id: 'art', label: '成果' },
  { id: 'history', label: '办妥' },
];

/** Task artifacts are summaries; render them as a readable markdown board doc. */
function artifactToOutput(artifact: Artifact): OutputView {
  return {
    id: artifact.id,
    name: artifact.title,
    path: `artifacts/${artifact.id}.md`,
    mime: 'text/markdown',
    sizeLabel: artifact.updatedLabel,
    resource: { state: 'available' } as OutputView['resource'],
    presentation: 'markdown',
    body: `# ${artifact.title}\n\n${artifact.summary}\n\n_原型产物 · 更新于 ${artifact.updatedLabel}_`,
  };
}

export function TaskLedger({ ledger }: { ledger: TaskLedgerController }) {
  const [tab, setTab] = useState<LedgerTab>('all');
  const [goal, setGoal] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const openOutput = useContext(OutputOpenContext);

  const counts: Record<LedgerTab, number> = {
    all: ledger.needCount + ledger.doingCount,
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

  const openArtifact = (artifact: Artifact) => {
    if (openOutput) openOutput(artifactToOutput(artifact));
    else setNotice(`原型模拟：打开「${artifact.title}」（落地后为可打开的 Station 产物链接）`);
  };

  const renderItem = (task: Task, defaultExpanded?: boolean) => {
    if (task.depth === 'light') {
      return <MindRow key={task.id} task={task} onToggle={ledger.toggleDone} />;
    }
    if (task.depth === 'medium') {
      return (
        <MindCard key={task.id} task={task}
          onAnswer={ledger.answerQuestion} onToggle={ledger.toggleDone} />
      );
    }
    return (
      <TaskCard key={task.id} task={task} artifacts={ledger.artifacts}
        onAnswer={ledger.answerQuestion} onApproval={ledger.decideApproval}
        defaultExpanded={defaultExpanded ?? task.status === 'active'} />
    );
  };

  return (
    <div className="pa-task-ledger pa-mind-ledger" data-pt-task-ledger>
      <div className="pa-mind-ledger__heading">
        <div className="pa-mind-ledger__title-row">
          <Text strong className="pa-mind-ledger__title">小派替你惦记的事</Text>
          <span className="pa-mind-ledger__count">{counts.all} 件在心上</span>
        </div>
        <Text tone="muted" className="pa-mind-ledger__subtitle">轻的我记着、到点提醒；重的我一步步推进，需要你时才开口。</Text>
      </div>

      <div className="pa-task-ledger__composer">
        <TextField
          aria-label="记下或交代一件事"
          placeholder="记一件事，或让小派帮你推进一件复杂的事…"
          value={goal}
          onValueChange={setGoal}
          onKeyDown={event => { if (event.key === 'Enter') submitGoal(); }}
        />
        <Button actionId="task.goal.send" emphasis="primary" density="compact"
          aria-label="交给小派" onActivate={submitGoal}>
          <Icon iconId="send" size={15} />
        </Button>
        {ledger.delivery ? (
          <Text tone={ledger.delivery.tone === 'accepted' ? 'success' : 'muted'} className="pa-task-ledger__delivery">
            {ledger.delivery.tone === 'accepted' ? <Icon iconId="circle-check-big" size={12} /> : null}
            {ledger.delivery.label}
          </Text>
        ) : null}
      </div>

      <div className="pa-task-tabs pa-mind-tabs" role="tablist" aria-label="惦记的事分组">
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
              {counts[item.id] > 0 ? (
                <span className={`pa-mind-tabcount${urgent ? ' is-urgent' : active ? ' is-active' : ''}`}>
                  {counts[item.id]}
                </span>
              ) : null}
            </Button>
          );
        })}
      </div>

      <ScrollArea className="pa-task-ledger__scroll" scrollbarVisibility="activity">
        <div className="pa-task-ledger__list pa-mind-list">
          {tab === 'all' ? (
            counts.all === 0 ? (
              <Empty className="pa-task-empty" description="眼下没有惦记的事，想到什么就记下来" />
            ) : (
              <>
                {ledger.need.length > 0 ? (
                  <section className="pa-mind-group" data-pt-mind-group="need">
                    <h4 className="pa-mind-group__label">等你一句话</h4>
                    {ledger.need.map(task => renderItem(task))}
                  </section>
                ) : null}
                {ledger.doing.length > 0 ? (
                  <section className="pa-mind-group" data-pt-mind-group="doing">
                    <h4 className="pa-mind-group__label">惦记着 · 推进中</h4>
                    {ledger.doing.map(task => renderItem(task))}
                  </section>
                ) : null}
              </>
            )
          ) : null}

          {tab === 'need' ? (
            ledger.need.length === 0 ? (
              <Empty className="pa-task-empty" description="没有需要你拍板的事，小派在自己推进" />
            ) : (
              ledger.need.map(task => renderItem(task))
            )
          ) : null}

          {tab === 'doing' ? (
            ledger.doing.length === 0 ? (
              <Empty className="pa-task-empty" description="还没有在推进的事" />
            ) : (
              ledger.doing.map(task => renderItem(task))
            )
          ) : null}

          {tab === 'art' ? (
            ledger.artifacts.length === 0 ? (
              <Empty className="pa-task-empty" description="办妥的事，产物会集中在这里" />
            ) : (
              <Flex direction="column" gap={10}>
                {ledger.artifacts.map(artifact => (
                  <div key={artifact.id} className="pa-art-card" data-pt-artifact={artifact.id}>
                    <Flex gap={10} align="center">
                      <span className="pa-art-card__icon"><Icon iconId="file-text" size={17} /></span>
                      <div className="pa-art-card__heading">
                        <Text strong className="pa-art-card__title">{artifact.title}</Text>
                        <Text tone="muted" className="pa-art-card__meta">{artifact.updatedLabel} · {artifact.kind}</Text>
                      </div>
                    </Flex>
                    <Text tone="secondary" className="pa-art-card__summary">{artifact.summary}</Text>
                    <Flex gap={8}>
                      <Button actionId={`artifact.open.${artifact.id}`} emphasis="primary" density="compact"
                        onActivate={() => openArtifact(artifact)}>在右侧打开</Button>
                    </Flex>
                  </div>
                ))}
                {notice ? <Text tone="secondary" className="pa-task-notice">{notice}</Text> : null}
              </Flex>
            )
          ) : null}

          {tab === 'history' ? (
            ledger.history.length === 0 ? (
              <Empty className="pa-task-empty" description="办妥和放下的事会归档到这里" />
            ) : (
              ledger.history.map(task => renderItem(task, false))
            )
          ) : null}
        </div>
      </ScrollArea>
    </div>
  );
}
