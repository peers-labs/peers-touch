/**
 * Depth-adaptive "thing on your mind" presentation.
 *
 * - MindRow: a one-line reminder. No ring, percentage or checklist; the only
 *   chrome is a calm check and an optional due hint.
 * - MindCard: a medium item that may need one word from the user. It keeps the
 *   decision inline but never exposes the heavy step/approval ledger.
 *
 * Heavy items keep using TaskCard in TaskLedger.
 */
import { Button, Flex, Icon, Text } from '@peers-touch/ui';
import type { Task } from './task-types';

function DoneCheck({ done, onToggle, label }: { done: boolean; onToggle: () => void; label: string }) {
  return (
    <button
      type="button"
      className={`pa-mind-check${done ? ' is-done' : ''}`}
      aria-label={label}
      aria-pressed={done}
      data-pt-mind-check
      onClick={onToggle}
    >
      <Icon iconId={done ? 'circle-check-big' : 'circle'} size={19} />
    </button>
  );
}

export function MindRow({ task, onToggle }: { task: Task; onToggle: (id: string) => void }) {
  const done = task.status === 'done' || task.status === 'cancelled';
  return (
    <div className={`pa-mind-row${done ? ' is-done' : ''}`} data-pt-mind-row={task.id} data-depth="light">
      <DoneCheck done={done} onToggle={() => onToggle(task.id)} label={done ? '标记为未完成' : '标记为已办妥'} />
      <div className="pa-mind-row__body">
        <Text className="pa-mind-row__title">{task.title}</Text>
        {task.hint ? <Text tone="muted" className="pa-mind-row__hint">{task.hint}</Text> : null}
      </div>
      {task.dueLabel ? (
        <span className="pa-mind-due">
          <Icon iconId="clock" size={12} />
          {task.dueLabel}
        </span>
      ) : null}
    </div>
  );
}

export function MindCard({
  task, onAnswer, onToggle,
}: {
  task: Task;
  onAnswer: (taskId: string, answer: string) => void;
  onToggle: (id: string) => void;
}) {
  const done = task.status === 'done' || task.status === 'cancelled';
  const question = task.question;
  const answered = Boolean(question?.answer);
  return (
    <article className={`pa-mind-card${done ? ' is-done' : ''}`} data-pt-mind-card={task.id} data-depth="medium">
      <Flex gap={10} align="flex-start">
        <DoneCheck done={done} onToggle={() => onToggle(task.id)} label={done ? '标记为未完成' : '标记为已办妥'} />
        <div className="pa-mind-card__body">
          <div className="pa-mind-card__head">
            <Text strong className="pa-mind-card__title">{task.title}</Text>
            {task.dueLabel ? (
              <span className="pa-mind-due">
                <Icon iconId="clock" size={12} />
                {task.dueLabel}
              </span>
            ) : null}
          </div>
          {task.hint ? <Text tone="secondary" className="pa-mind-card__hint">{task.hint}</Text> : null}

          {question ? (
            answered ? (
              <div className="pa-mind-answered" data-pt-mind-answered>
                <Icon iconId="circle-check-big" size={14} />
                <Text tone="secondary">已按「{question.answer}」记下</Text>
              </div>
            ) : (
              <div className="pa-mind-ask" data-pt-mind-ask>
                <Text className="pa-mind-ask__prompt">{question.prompt}</Text>
                <Flex gap={7} wrap="wrap" className="pa-mind-ask__choices">
                  {question.choices.map(choice => (
                    <Button
                      key={choice}
                      actionId={`mind.answer.${task.id}.${choice}`}
                      emphasis="quiet"
                      density="compact"
                      className="pa-mind-choice"
                      onActivate={() => onAnswer(task.id, choice)}
                    >
                      {choice}
                    </Button>
                  ))}
                </Flex>
              </div>
            )
          ) : task.nextStep ? (
            <Text tone="muted" className="pa-mind-card__next">{task.nextStep}</Text>
          ) : null}
        </div>
      </Flex>
    </article>
  );
}
