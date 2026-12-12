import { useState } from 'react';
import { Button, Flex, Icon, Tag, Text } from '@peers-touch/ui';
import type { Artifact, Task } from './task-types';
import { TASK_STATUS_META, TaskStatusRing } from './TaskStatusRing';
import { TaskQuestion } from './TaskQuestion';
import { TaskApproval } from './TaskApproval';

interface TaskCardProps {
  task: Task;
  artifacts: readonly Artifact[];
  onAnswer: (taskId: string, answer: string) => void;
  onApproval: (taskId: string, approve: boolean) => void;
  defaultExpanded?: boolean;
}

function StepIcon({ status }: { status: 'planned' | 'active' | 'done' }) {
  if (status === 'done') return <Icon iconId="circle-check-big" size={15} className="pa-task-step__icon pa-task-step__icon--done" />;
  if (status === 'active') return <span className="pa-task-step__spin" aria-hidden="true" />;
  return <Icon iconId="circle" size={15} className="pa-task-step__icon pa-task-step__icon--planned" />;
}

export function TaskCard({ task, artifacts, onAnswer, onApproval, defaultExpanded = true }: TaskCardProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const meta = TASK_STATUS_META[task.status];
  const doneSteps = task.steps.filter(step => step.status === 'done').length;
  const linkedArtifacts = (task.artifactIds ?? [])
    .map(id => artifacts.find(artifact => artifact.id === id))
    .filter((artifact): artifact is Artifact => Boolean(artifact));
  const attention = task.status === 'waiting_user' || task.status === 'waiting_approval';

  return (
    <article
      className={`pa-task-card${attention ? ' pa-task-card--attention' : ''}`}
      data-pt-task-card={task.id}
      data-task-status={task.status}
    >
      <Flex gap={11} align="flex-start" className="pa-task-card__top">
        <TaskStatusRing progress={task.progress} status={task.status} />
        <div className="pa-task-card__heading">
          <Text strong className="pa-task-card__title">{task.title}</Text>
          <Text type="secondary" className="pa-task-card__goal">{task.goal}</Text>
        </div>
      </Flex>

      <Flex gap={7} align="center" wrap="wrap" className="pa-task-card__meta">
        <Tag tone={meta.tone}>{meta.label}</Tag>
        <Text type="muted" className="pa-task-card__stepcount">步骤 {doneSteps}/{task.steps.length}</Text>
        {task.delegation ? (
          <Text type="secondary" className="pa-task-card__delegation">
            <Icon iconId="bot" size={12} /> {task.delegation.name}
          </Text>
        ) : null}
        <Text type="muted" className="pa-task-card__time">{task.updatedLabel}</Text>
      </Flex>

      {task.blockedReason ? (
        <div className="pa-task-fact pa-task-fact--blocked" data-pt-task-blocked>
          <Text className="pa-task-fact__label"><Icon iconId="warning" size={12} /> 卡点</Text>
          <Text>{task.blockedReason}</Text>
        </div>
      ) : null}
      {task.nextStep ? (
        <div className="pa-task-fact">
          <Text className="pa-task-fact__label">下一步</Text>
          <Text>{task.nextStep}</Text>
        </div>
      ) : null}

      {task.question ? (
        <TaskQuestion question={task.question} onAnswer={answer => onAnswer(task.id, answer)} />
      ) : null}
      {task.approval ? (
        <TaskApproval approval={task.approval} onDecision={approve => onApproval(task.id, approve)} />
      ) : null}

      {linkedArtifacts.length > 0 ? (
        <Flex direction="column" gap={7} className="pa-task-card__artifacts">
          {linkedArtifacts.map(artifact => (
            <Flex key={artifact.id} gap={9} align="center" className="pa-task-artifact">
              <span className="pa-task-artifact__icon"><Icon iconId="file-text" size={15} /></span>
              <div className="pa-task-artifact__text">
                <Text className="pa-task-artifact__title">{artifact.title}</Text>
                <Text type="muted" className="pa-task-artifact__meta">{artifact.updatedLabel} · {artifact.summary}</Text>
              </div>
              <Icon iconId="external-link" size={14} className="pa-task-artifact__open" />
            </Flex>
          ))}
        </Flex>
      ) : null}

      <Button
        actionId={`task.expand.${task.id}`}
        emphasis="quiet"
        density="compact"
        className="pa-task-card__toggle"
        aria-expanded={expanded}
        onActivate={() => setExpanded(value => !value)}
      >
        <Icon iconId="chevron-right" size={13} className={`pa-task-card__chev${expanded ? ' is-open' : ''}`} />
        <span>{expanded ? '收起细节' : '查看步骤与验收'}</span>
      </Button>

      {expanded ? (
        <div className="pa-task-detail">
          <ul className="pa-task-steps" data-pt-task-steps>
            {task.steps.map(step => (
              <li key={step.id} className={`pa-task-step pa-task-step--${step.status}`}>
                <StepIcon status={step.status} />
                <span className={step.status === 'done' ? 'pa-task-step__title is-done' : 'pa-task-step__title'}>
                  {step.title}
                </span>
              </li>
            ))}
          </ul>
          <div className="pa-task-accept">
            <Text className="pa-task-accept__label">验收标准</Text>
            <Text type="secondary">{task.acceptance}</Text>
          </div>
        </div>
      ) : null}
    </article>
  );
}
