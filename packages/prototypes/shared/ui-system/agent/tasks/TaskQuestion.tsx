import { useState } from 'react';
import { Button, Flex, Radio, Tag, Text, TextArea } from '@peers-touch/ui';
import type { TaskQuestion as QuestionModel } from './task-types';

function LetterBadge({ index }: { index: number }) {
  return <span className="pa-task-q__key" aria-hidden="true">{String.fromCharCode(65 + index)}</span>;
}

/**
 * Structured decision card. Single-choice rows use the real peers-ui Radio
 * primitive (a token-styled native radio inside the library label), composed
 * into full-width selectable cards with a letter badge. The free-text "other"
 * path uses peers-ui TextArea + Button. Bound to the shared task ledger so the
 * stream card and ledger card stay in sync.
 */
export function TaskQuestion({ question, onAnswer, compact = false }: {
  question: QuestionModel;
  onAnswer: (answer: string) => void;
  compact?: boolean;
}) {
  const [freeText, setFreeText] = useState('');
  const [showFree, setShowFree] = useState(false);
  // Immediate pressed feedback before the ledger round-trip flips the card to
  // its resolved state; the radio itself is the peers-ui controlled input.
  const [selected, setSelected] = useState<string | undefined>(undefined);

  const choose = (choice: string) => {
    setSelected(choice);
    onAnswer(choice);
  };

  if (question.answer) {
    return (
      <div className="pa-task-q pa-task-q--answered" data-pt-task-question-answer>
        {/* A resolved decision must stay self-explanatory: keep the original
            question (and its stake context) with the answer, otherwise the
            answer tag becomes an orphan with no referent. */}
        <Text className="pa-task-q__prompt pa-task-q__prompt--resolved">{question.prompt}</Text>
        {question.context ? (
          <Text tone="secondary" className="pa-task-q__context pa-task-q__context--resolved">
            {question.context}
          </Text>
        ) : null}
        <Flex direction="row" align="center" gap={8} wrap="wrap" className="pa-task-q__decision">
          <span className="pa-task-q__resolved-icon" aria-hidden="true">
            <svg width="15" height="15" viewBox="0 0 16 16" fill="none">
              <circle cx="8" cy="8" r="6.4" stroke="currentColor" strokeWidth="1.4" />
              <path d="M5.2 8.2l1.9 1.9 3.7-4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </span>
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
      <div className="pa-task-q__head">
        <Text strong className="pa-task-q__prompt">{question.prompt}</Text>
        {question.context ? <Text tone="secondary" className="pa-task-q__context">{question.context}</Text> : null}
      </div>

      <div className="pa-task-q__choices" role="radiogroup" aria-label={question.prompt}>
        {question.choices.map((choice, index) => (
          <Radio
            key={choice}
            className="pa-task-q__choice-input"
            name={`task-question-${question.id}`}
            value={choice}
            checked={selected === choice}
            onChange={() => choose(choice)}
            label={
              <>
                <LetterBadge index={index} />
                <span className="pa-task-q__choice-text">{choice}</span>
              </>
            }
          />
        ))}
      </div>

      {showFree ? (
        <div className="pa-task-q__free" data-pt-task-question-free>
          <TextArea
            className="pa-task-q__input"
            aria-label="补充你的决定"
            placeholder="用自己的话补充这个决定…"
            value={freeText}
            minimumRows={2}
            maximumRows={5}
            maxLength={4000}
            autoFocus
            onValueChange={setFreeText}
            onKeyDown={event => {
              if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') submitFree();
            }}
          />
          <Flex direction="row" align="center" gap={8} className="pa-task-q__free-actions">
            <Button
              actionId={`task.question.${question.id}.cancel-other`}
              emphasis="quiet"
              density="compact"
              label="取消"
              onActivate={() => { setShowFree(false); setFreeText(''); }}
            />
            <Button
              actionId={`task.question.${question.id}.submit`}
              emphasis="primary"
              density="compact"
              label="提交决定"
              availability={!freeText.trim() ? { kind: 'disabled', reason: '先补充你的决定' } : undefined}
              onActivate={submitFree}
            />
          </Flex>
        </div>
      ) : (
        <Button
          actionId={`task.question.${question.id}.other`}
          emphasis="secondary"
          density="compact"
          className="pa-task-q__other"
          onActivate={() => setShowFree(true)}
        >
          <span className="pa-task-q__plus" aria-hidden="true">+</span>
          补充其他决定
        </Button>
      )}

      {question.reminderCount > 0 ? (
        <Text tone="warning" className="pa-task-q__reminder">
          已按退避策略提醒 {question.reminderCount} 次 · 答复后停止催办
        </Text>
      ) : null}
    </div>
  );
}
