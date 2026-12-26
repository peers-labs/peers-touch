import { Flex, Text } from '@peers-touch/ui';
import type { TaskLedgerController } from './useTaskLedger';
import { TaskQuestion } from './TaskQuestion';

/**
 * In-stream projection of the same ledger question that appears in the
 * 工作 dock. Both surfaces bind to one controller, so answering in either
 * place updates the other (single question identity).
 */
export function TaskQuestionStreamCard({ ledger }: { ledger: TaskLedgerController }) {
  const question = ledger.scopeQuestion;
  if (!question) return null;
  return (
    <div className="pa-task-stream" data-pt-task-stream-question>
      <Flex direction="row" gap={10} align="flex-start">
        <span className="pa-task-stream__avatar" aria-hidden="true">
          <svg width="18" height="18" viewBox="0 0 36 36" fill="currentColor" fillRule="evenodd">
            <path d="M9 1 H27 C31.418 1 35 4.582 35 9 V27 C35 31.418 31.418 35 27 35 H9 C4.582 35 1 31.418 1 27 V9 C1 4.582 4.582 1 9 1 Z M11 8 H19 C23.418 8 26 10.582 26 15 C26 19.418 23.418 22 19 22 H16 V28 H11 Z M16 12.5 V17.5 H19 C20.657 17.5 21.5 16.657 21.5 15 C21.5 13.343 20.657 12.5 19 12.5 Z" />
          </svg>
        </span>
        <div className="pa-task-stream__body">
          <Text tone="muted" className="pa-task-stream__name">小派 · 任务决策</Text>
          <TaskQuestion question={question} onAnswer={answer => ledger.answerQuestion('task-scope', answer)} />
        </div>
      </Flex>
    </div>
  );
}
