import { useState } from 'react';
import { Button, Flex, Icon, Tag, Text, TextField } from '@peers-touch/ui';
import type { TaskQuestion as QuestionModel } from './task-types';

/**
 * Structured decision card. Reuses the same interaction vocabulary as the
 * conversation ClarificationView (choices + optional free text) but is bound
 * to the shared task ledger so the stream card and ledger card stay in sync.
 */
export function TaskQuestion({ question, onAnswer, compact = false }: {
  question: QuestionModel;
  onAnswer: (answer: string) => void;
  compact?: boolean;
}) {
  const [freeText, setFreeText] = useState('');
  const [showFree, setShowFree] = useState(false);

  if (question.answer) {
    return (
      <div className="pa-task-q pa-task-q--answered" data-pt-task-question-answer>
        <Flex align="center" gap={6}>
          <Icon iconId="circle-check-big" size={15} />
          <Text className="pa-task-q__answered-label">已决定</Text>
          <Tag tone="success">{question.answer}</Tag>
        </Flex>
      </div>
    );
  }

  const submitFree = () => {
    const value = freeText.trim();
    if (!value) return;
    onAnswer(value);
  };

  return (
    <div className={`pa-task-q${compact ? ' pa-task-q--compact' : ''}`} data-pt-task-question>
      <Text strong className="pa-task-q__prompt">{question.prompt}</Text>
      {question.context ? <Text type="secondary" className="pa-task-q__context">{question.context}</Text> : null}
      <Flex direction="column" gap={7} className="pa-task-q__choices">
        {question.choices.map((choice, index) => (
          <Button
            key={choice}
            actionId={`task.question.${question.id}.${index}`}
            emphasis="quiet"
            contentAlign="start"
            fullWidth
            density="compact"
            className="pa-task-q__choice"
            onActivate={() => onAnswer(choice)}
          >
            <span className="pa-task-q__key">{String.fromCharCode(65 + index)}</span>
            <span>{choice}</span>
          </Button>
        ))}
      </Flex>
      {showFree ? (
        <Flex gap={8} className="pa-task-q__free">
          <TextField
            aria-label="补充你的决定"
            placeholder="或直接补充你的决定…"
            value={freeText}
            onValueChange={setFreeText}
            onKeyDown={event => { if (event.key === 'Enter') submitFree(); }}
          />
          <Button actionId={`task.question.${question.id}.submit`} emphasis="primary" density="compact"
            onActivate={submitFree}>发送</Button>
        </Flex>
      ) : (
        <Button actionId={`task.question.${question.id}.other`} emphasis="text" density="compact"
          className="pa-task-q__other" onActivate={() => setShowFree(true)}>
          补充其他决定
        </Button>
      )}
      {question.reminderCount > 0 ? (
        <Text type="warning" className="pa-task-q__reminder">
          已按退避策略提醒 {question.reminderCount} 次 · 答复后停止催办
        </Text>
      ) : null}
    </div>
  );
}
