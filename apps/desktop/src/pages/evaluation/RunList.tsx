import {
  memo,
  useCallback,
  useMemo,
  useRef,
  useState,
  type HTMLAttributes,
} from 'react';
import { useTranslation } from 'react-i18next';
import {
  Button,
  DataTable,
  Dialog,
  Empty,
  Flex,
  Form,
  FormField,
  Popconfirm,
  Select,
  Tag,
  Text,
  createFormController,
  type TableColumn,
} from '@peers-touch/ui';
import { FlaskConical, Plus, Trash2 } from 'lucide-react';

import {
  EvaluationRunStatus,
  type EvaluationRun,
} from '../../gen/proto/domain/agent/evaluation_pb';
import { useAgentStore } from '../../store/agent';
import { useAgentCapabilityStore } from '../../store/agentCapabilities';
import {
  evaluationRunStatusName,
  useEvaluationStore,
} from '../../store/evaluation';
import { notifyError, notifySuccess } from '../../ui/feedback';
import {
  canCancelRun,
  canDeleteRun,
  isFormValidationFailure,
  mutationPending,
  statusTone,
} from './shared';
import { EvaluationRunDetail } from './RunDetail';

interface RunFormValues {
  datasetId: string;
  agentId: string;
}

const EMPTY_RUN_FORM_VALUES: RunFormValues = { datasetId: '', agentId: '' };

export const EvaluationRunList = memo(() => {
  const { t } = useTranslation('agent');
  const runs = useEvaluationStore((state) => state.runs);
  const datasets = useEvaluationStore((state) => state.datasets);
  const runDetailsById = useEvaluationStore((state) => state.runDetailsById);
  const pendingMutations = useEvaluationStore((state) => state.pendingMutations);
  const createRun = useEvaluationStore((state) => state.createRun);
  const startRun = useEvaluationStore((state) => state.startRun);
  const cancelRun = useEvaluationStore((state) => state.cancelRun);
  const deleteRun = useEvaluationStore((state) => state.deleteRun);
  const retryCases = useEvaluationStore((state) => state.retryCases);
  const refreshRun = useEvaluationStore((state) => state.refreshRun);
  const agents = useAgentStore((state) => state.agents);
  const readinessByAgentId = useAgentCapabilityStore(
    (state) => state.readinessByAgentId,
  );
  const [newRunOpen, setNewRunOpen] = useState(false);
  const [selectedRunId, setSelectedRunId] = useState('');
  const createRunButtonRef = useRef<HTMLButtonElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const [form] = useState(() => createFormController<RunFormValues>(EMPTY_RUN_FORM_VALUES));
  const performAction = useCallback(async <T,>(
    action: () => Promise<T>,
  ): Promise<T | undefined> => {
    try {
      return await action();
    } catch {
      notifyError(t('agent.eval.actionFailed'));
      return undefined;
    }
  }, [t]);

  const listedRun = selectedRunId
    ? runs.find((run) => run.runId === selectedRunId)
    : undefined;
  const detail = listedRun
    ? runDetailsById[listedRun.runId]
    : undefined;
  const selectedRun = detail?.run ?? listedRun;

  const submitRun = async () => {
    let values: RunFormValues;
    try {
      values = await form.validate();
    } catch (error) {
      if (!isFormValidationFailure(error)) {
        notifyError(t('agent.eval.actionFailed'));
      }
      return;
    }
    try {
      const dataset = datasets.find((item) => item.datasetId === values.datasetId);
      const agent = agents.find((item) => item.id === values.agentId);
      const readiness = readinessByAgentId[values.agentId];
      if (!dataset || !agent || !readiness?.snapshotId) {
        notifyError(t('agent.eval.targetUnavailable'));
        return;
      }
      const run = await createRun({
        datasetId: dataset.datasetId,
        datasetRevision: dataset.revision,
        targetAgentId: agent.id,
        expectedAgentRevision: BigInt(agent.version),
        readinessSnapshotId: readiness.snapshotId,
        modelId: agent.model || undefined,
      });
      returnFocusRef.current = createRunButtonRef.current;
      setSelectedRunId(run.runId);
      setNewRunOpen(false);
      form.reset(EMPTY_RUN_FORM_VALUES);
      notifySuccess(t('agent.eval.runCreated'));
    } catch {
      notifyError(t('agent.eval.actionFailed'));
    }
  };

  const closeRunDetail = useCallback(() => {
    setSelectedRunId('');
    requestAnimationFrame(() => returnFocusRef.current?.focus());
  }, []);

  const runColumns = useMemo<TableColumn<EvaluationRun>[]>(
    () => [
      {
        id: 'dataset',
        label: t('agent.eval.dataset'),
        renderCell: (run) => (
          datasets.find((dataset) => dataset.datasetId === run.datasetId)?.name
          ?? run.datasetId
        ),
      },
      {
        id: 'targetAgentId',
        label: t('agent.eval.agent'),
        value: 'targetAgentId',
      },
      {
        id: 'status',
        label: t('agent.eval.status'),
        width: 130,
        renderCell: (run) => {
          const status = evaluationRunStatusName(run.status);
          return (
            <Tag
              data-pt-evaluation-run-state={status}
              tone={statusTone(run.status)}
            >
              {t(`agent.eval.state.${status}`)}
            </Tag>
          );
        },
      },
      {
        id: 'progress',
        label: t('agent.eval.progress'),
        width: 120,
        renderCell: (run) => `${run.completedCases}/${run.totalCases}`,
      },
      {
        id: 'actions',
        label: t('agent.eval.actions'),
        width: 230,
        renderCell: (run) => (
          <Flex direction="row" gap={4} wrap="wrap">
            <Button
              actionId={`evaluation.open-run.${run.runId}`}
              data-pt-evaluation-open-run={run.runId}
              density="compact"
              onActivate={(event) => {
                returnFocusRef.current = event.currentTarget;
                setSelectedRunId(run.runId);
                void refreshRun(run.runId);
              }}
            >
              {t('agent.eval.detail')}
            </Button>
            {run.status === EvaluationRunStatus.PENDING && (
              <Button
                actionId={`evaluation.start-run.${run.runId}`}
                data-pt-evaluation-start-run={run.runId}
                emphasis="primary"
                execution={mutationPending(
                  pendingMutations,
                  `evaluation:run:start:${run.runId}:`,
                ) ? 'pending' : 'idle'}
                density="compact"
                onActivate={() => performAction(() => startRun(run))}
              >
                {t('agent.eval.start')}
              </Button>
            )}
            {canCancelRun(run) && (
              <Button
                actionId={`evaluation.cancel-run.${run.runId}`}
                data-pt-evaluation-cancel-run={run.runId}
                tone="danger"
                execution={mutationPending(
                  pendingMutations,
                  `evaluation:run:cancel:${run.runId}:`,
                ) ? 'pending' : 'idle'}
                density="compact"
                onActivate={() => performAction(() => cancelRun(run))}
              >
                {t('agent.eval.cancel')}
              </Button>
            )}
            {canDeleteRun(run) && (
              <Popconfirm
                actionId={`evaluation.delete-run.${run.runId}`}
                title={t('agent.eval.deleteRunConfirm')}
                confirmLabel={t('agent.eval.delete')}
                cancelLabel={t('agent.eval.cancel')}
                onConfirm={() => performAction(() => deleteRun(run))}
              >
                <Button
                  actionId={`evaluation.delete-run-trigger.${run.runId}`}
                  aria-label={t('agent.eval.delete')}
                  data-pt-evaluation-delete-run={run.runId}
                  tone="danger"
                  leading={<Trash2 size={13} />}
                  execution={mutationPending(
                    pendingMutations,
                    `evaluation:run:delete:${run.runId}:`,
                  ) ? 'pending' : 'idle'}
                  density="compact"
                />
              </Popconfirm>
            )}
          </Flex>
        ),
      },
    ],
    [
      cancelRun,
      deleteRun,
      datasets,
      pendingMutations,
      performAction,
      refreshRun,
      startRun,
      t,
    ],
  );

  if (selectedRun) {
    return (
      <EvaluationRunDetail
        detail={detail}
        pendingMutations={pendingMutations}
        run={selectedRun}
        cases={detail?.cases ?? []}
        onBack={closeRunDetail}
        onCancel={(run) => performAction(() => cancelRun(run))}
        onDelete={async (run) => {
          const deleted = await performAction(() => deleteRun(run));
          if (deleted) closeRunDetail();
        }}
        onRetry={async (run, caseIds) => {
          const child = await performAction(() => retryCases(run, caseIds));
          if (child) setSelectedRunId(child.runId);
        }}
        onStart={(run) => performAction(() => startRun(run))}
      />
    );
  }

  const createRunPending = mutationPending(
    pendingMutations,
    'evaluation:create:run:',
  );
  const createRunUnavailable = datasets.length === 0 || agents.length === 0;

  return (
    <Flex data-pt-evaluation-runs gap={16}>
      <Flex direction="row" align="center" justify="space-between">
        <Text tone="secondary">
          {t('agent.eval.runCount', { count: runs.length })}
        </Text>
        <Button
          ref={createRunButtonRef}
          actionId="evaluation.create-run"
          data-pt-evaluation-create-run
          emphasis="primary"
          leading={<Plus size={14} />}
          availability={createRunUnavailable
            ? { kind: 'disabled', reason: t('agent.eval.targetUnavailable') }
            : undefined}
          onActivate={() => setNewRunOpen(true)}
        >
          {t('agent.eval.createRun')}
        </Button>
      </Flex>

      {runs.length === 0 ? (
        <Empty
          icon={<FlaskConical size={24} />}
          description={t('agent.eval.noRuns')}
          data-pt-evaluation-empty="runs"
          style={{ padding: '48px 16px' }}
        />
      ) : (
        <DataTable
          data-pt-evaluation-run-list
          columns={runColumns}
          rows={runs}
          rowKey="runId"
          emptyLabel={t('agent.eval.noRuns')}
          rowAttributes={(run) => ({
            'data-pt-evaluation-run': run.runId,
          } as HTMLAttributes<HTMLTableRowElement>)}
        />
      )}

      <Dialog
        open={newRunOpen}
        title={t('agent.eval.createRun')}
        onDismiss={() => setNewRunOpen(false)}
        footer={(
          <>
            <Button
              actionId="evaluation.create-run.cancel"
              emphasis="secondary"
              onActivate={() => setNewRunOpen(false)}
            >
              {t('agent.eval.cancel')}
            </Button>
            <Button
              actionId="evaluation.create-run.submit"
              data-pt-evaluation-create-run-submit=""
              emphasis="primary"
              execution={createRunPending ? 'pending' : 'idle'}
              onActivate={() => void submitRun()}
            >
              {t('agent.settings.save')}
            </Button>
          </>
        )}
      >
        <Form controller={form}>
          <Flex gap={12}>
            <FormField
              name="datasetId"
              label={t('agent.eval.selectDataset')}
              rules={[{ required: true, message: t('agent.eval.selectDataset') }]}
              required
            >
              <Select
                data-pt-evaluation-dataset
                options={datasets.map((dataset) => ({
                  label: dataset.name,
                  value: dataset.datasetId,
                }))}
              />
            </FormField>
            <FormField
              name="agentId"
              label={t('agent.eval.selectAgent')}
              rules={[{ required: true, message: t('agent.eval.selectAgent') }]}
              required
            >
              <Select
                data-pt-evaluation-target-agent
                options={agents.map((agent) => {
                  const readiness = readinessByAgentId[agent.id];
                  return {
                    availability: !readiness?.snapshotId
                      ? { kind: 'disabled' as const, reason: t('agent.eval.targetUnavailable') }
                      : undefined,
                    label: agent.title || agent.name,
                    value: agent.id,
                  };
                })}
              />
            </FormField>
          </Flex>
        </Form>
      </Dialog>
    </Flex>
  );
});

EvaluationRunList.displayName = 'EvaluationRunList';
