import { memo, useCallback, type HTMLAttributes } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Alert,
  Button,
  DataTable,
  Empty,
  Flex,
  Heading,
  Popconfirm,
  Progress,
  Tag,
  Text,
  type TableColumn,
} from '@peers-touch/ui';
import { ClipboardList, Play, RotateCcw, Square, Trash2 } from 'lucide-react';

import {
  EvaluationRunStatus,
  type EvaluationResult,
  type EvaluationRun,
  type EvaluationRunCaseSnapshot,
} from '../../gen/proto/domain/agent/evaluation_pb';
import {
  evaluationRunStatusName,
  type EvaluationRunDetail as EvaluationRunDetailProjection,
} from '../../store/evaluation';
import {
  canCancelRun,
  canDeleteRun,
  mutationPending,
  retryableCaseIds,
  statusTone,
} from './shared';

interface EvaluationRunDetailProps {
  detail?: EvaluationRunDetailProjection;
  pendingMutations: Record<string, true>;
  run: EvaluationRun;
  cases: EvaluationRunCaseSnapshot[];
  onBack: () => void;
  onCancel: (run: EvaluationRun) => Promise<unknown>;
  onDelete: (run: EvaluationRun) => Promise<unknown>;
  onRetry: (run: EvaluationRun, caseIds: string[]) => Promise<unknown>;
  onStart: (run: EvaluationRun) => Promise<unknown>;
}

export const EvaluationRunDetail = memo<EvaluationRunDetailProps>(({
  detail,
  pendingMutations,
  run,
  cases,
  onBack,
  onCancel,
  onDelete,
  onRetry,
  onStart,
}) => {
  const { t } = useTranslation('agent');
  const status = evaluationRunStatusName(run.status);
  const metrics = run.metrics;
  const retryCaseIds = retryableCaseIds(detail?.attempts ?? []);
  const percent = run.totalCases > 0
    ? Math.round((run.completedCases / run.totalCases) * 100)
    : 0;
  const results = detail?.results ?? [];
  const focusDetail = useCallback((node: HTMLDivElement | null) => {
    node?.focus();
  }, []);
  const resultColumns: TableColumn<EvaluationResult>[] = [
    {
      id: 'input',
      label: t('agent.eval.input'),
      renderCell: (result) => (
        cases.find((testCase) => testCase.caseId === result.caseId)?.input
        ?? result.caseId
      ),
    },
    {
      id: 'expected',
      label: t('agent.eval.expected'),
      renderCell: (result) => (
        cases.find((testCase) => testCase.caseId === result.caseId)?.expected
        ?? ''
      ),
    },
    {
      id: 'output',
      label: t('agent.eval.actual'),
      value: 'output',
    },
    {
      id: 'score',
      label: t('agent.eval.score'),
      value: 'score',
      width: 90,
    },
    {
      id: 'latency',
      label: t('agent.eval.latency'),
      width: 100,
      renderCell: (result) => t('agent.eval.latencyValue', {
        value: Number(result.latencyMs),
      }),
    },
  ];

  const progressTone = status === 'failed'
    ? 'danger'
    : status === 'completed'
      ? 'success'
      : 'neutral';

  return (
    <Flex
      ref={focusDetail}
      data-pt-evaluation-run-detail={run.runId}
      data-pt-evaluation-run-state={status}
      gap={16}
      tabIndex={-1}
    >
      <Flex direction="row" align="center" justify="space-between" gap={12}>
        <Flex direction="row" align="center" gap={8}>
          <Button actionId="evaluation.back-to-runs" data-pt-evaluation-back-to-runs onActivate={onBack}>
            {t('agent.eval.back')}
          </Button>
          <Heading level={5} style={{ margin: 0 }}>
            {t('agent.eval.runDetail')}
          </Heading>
          <Tag tone={statusTone(run.status)}>
            {t(`agent.eval.state.${status}`)}
          </Tag>
        </Flex>
        <Flex direction="row" align="center" gap={8} wrap="wrap">
          {run.status === EvaluationRunStatus.PENDING && (
            <Button
              actionId={`evaluation.start-run.${run.runId}`}
              data-pt-evaluation-start-run={run.runId}
              emphasis="primary"
              leading={<Play size={14} />}
              execution={mutationPending(
                pendingMutations,
                `evaluation:run:start:${run.runId}:`,
              ) ? 'pending' : 'idle'}
              onActivate={() => void onStart(run)}
            >
              {t('agent.eval.start')}
            </Button>
          )}
          {canCancelRun(run) && (
            <Button
              actionId={`evaluation.cancel-run.${run.runId}`}
              data-pt-evaluation-cancel-run={run.runId}
              tone="danger"
              leading={<Square size={13} />}
              execution={mutationPending(
                pendingMutations,
                `evaluation:run:cancel:${run.runId}:`,
              ) ? 'pending' : 'idle'}
              onActivate={() => void onCancel(run)}
            >
              {t('agent.eval.cancel')}
            </Button>
          )}
          {retryCaseIds.length > 0 && (
            <Button
              actionId={`evaluation.retry-run.${run.runId}`}
              data-pt-evaluation-retry-run={run.runId}
              leading={<RotateCcw size={14} />}
              execution={mutationPending(
                pendingMutations,
                `evaluation:run:retry:${run.runId}:`,
              ) ? 'pending' : 'idle'}
              onActivate={() => void onRetry(run, retryCaseIds)}
            >
              {t('agent.eval.retryCases', { count: retryCaseIds.length })}
            </Button>
          )}
          {canDeleteRun(run) && (
            <Popconfirm
              actionId={`evaluation.delete-run-detail.${run.runId}`}
              title={t('agent.eval.deleteRunConfirm')}
              confirmLabel={t('agent.eval.delete')}
              cancelLabel={t('agent.eval.cancel')}
              onConfirm={() => void onDelete(run)}
            >
              <Button
                actionId={`evaluation.delete-run-detail-trigger.${run.runId}`}
                data-pt-evaluation-delete-run={run.runId}
                tone="danger"
                leading={<Trash2 size={14} />}
                execution={mutationPending(
                  pendingMutations,
                  `evaluation:run:delete:${run.runId}:`,
                ) ? 'pending' : 'idle'}
              >
                {t('agent.eval.delete')}
              </Button>
            </Popconfirm>
          )}
        </Flex>
      </Flex>

      {(status === 'cancelling'
        || status === 'partial'
        || status === 'failed'
        || status === 'cancelled') && (
        <Alert
          data-pt-evaluation-trust-state={status}
          title={t(`agent.eval.stateTitle.${status}`)}
          description={
            run.error?.localeKey
              ? t(run.error.localeKey, {
                  defaultValue: t(`agent.eval.stateDescription.${status}`),
                })
              : t(`agent.eval.stateDescription.${status}`)
          }
          tone={status === 'failed' ? 'danger' : 'warning'}
        />
      )}

      <Progress value={percent} tone={progressTone} />

      <Flex
        data-pt-evaluation-metrics
        direction="row"
        gap={8}
        wrap="wrap"
      >
        <Tag>{t('agent.eval.totalCasesValue', { count: metrics?.totalCases ?? run.totalCases })}</Tag>
        <Tag>{t('agent.eval.terminalCasesValue', { count: metrics?.terminalCases ?? run.completedCases })}</Tag>
        <Tag tone="success">{t('agent.eval.passedCasesValue', { count: metrics?.passedCases ?? 0 })}</Tag>
        <Tag tone={metrics?.comparable ? 'success' : 'warning'}>
          {metrics?.comparable
            ? t('agent.eval.comparable')
            : t('agent.eval.notComparable')}
        </Tag>
        <Tag>{t('agent.eval.averageScoreValue', { value: metrics?.averageScore ?? 0 })}</Tag>
      </Flex>

      <Text
        data-pt-evaluation-target-snapshot={
          run.targetAgentSnapshot?.runtimeProfileId ?? ''
        }
        tone="secondary"
      >
        {t('agent.eval.targetSnapshot', {
          agent: run.targetAgentId,
          revision: run.targetAgentRevision.toString(),
          snapshot:
            run.targetAgentSnapshot?.runtimeProfileId
            || t('agent.eval.pending'),
        })}
      </Text>

      {results.length === 0 ? (
        <Empty
          icon={<ClipboardList size={24} />}
          description={t('agent.eval.noResults')}
          data-pt-evaluation-empty="results"
          style={{ padding: '48px 16px' }}
        />
      ) : (
        <DataTable
          data-pt-evaluation-results
          columns={resultColumns}
          rows={results}
          rowKey="resultId"
          emptyLabel={t('agent.eval.noResults')}
          rowAttributes={(result) => ({
            'data-pt-evaluation-result': result.resultId,
          } as HTMLAttributes<HTMLTableRowElement>)}
        />
      )}
    </Flex>
  );
});

EvaluationRunDetail.displayName = 'EvaluationRunDetail';
