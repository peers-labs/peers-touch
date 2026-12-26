import { memo, useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Button,
  DataTable,
  Dialog,
  Empty,
  Flex,
  Form,
  FormField,
  Paragraph,
  Popconfirm,
  Select,
  Tag,
  Text,
  TextArea,
  TextField,
  createFormController,
  type TableColumn,
} from '@peers-touch/ui';
import { Database, Library, ListChecks, Pencil, Plus, Trash2 } from 'lucide-react';

import type {
  EvaluationBenchmark,
  EvaluationDataset,
  EvaluationTestCase,
} from '../../gen/proto/domain/agent/evaluation_pb';
import { useEvaluationStore } from '../../store/evaluation';
import { notifyError, notifySuccess } from '../../ui/feedback';
import { isFormValidationFailure, mutationPending } from './shared';

type DefinitionEditor =
  | { kind: 'benchmark'; value?: EvaluationBenchmark }
  | { kind: 'dataset'; benchmark: EvaluationBenchmark; value?: EvaluationDataset }
  | { kind: 'case'; dataset: EvaluationDataset; value?: EvaluationTestCase }
  | null;

interface DefinitionFormValues {
  name: string;
  description: string;
  rubric: string;
  input: string;
  expected: string;
  rubricOverride: string;
  tags: string;
}

function editorMutationPrefix(editor: DefinitionEditor): string {
  if (!editor) return 'evaluation:';
  if (editor.kind === 'benchmark') {
    return editor.value
      ? `evaluation:benchmark:update:${editor.value.benchmarkId}:`
      : 'evaluation:create:benchmark:';
  }
  if (editor.kind === 'dataset') {
    return editor.value
      ? `evaluation:dataset:update:${editor.value.datasetId}:`
      : `evaluation:create:dataset:${editor.benchmark.benchmarkId}:`;
  }
  return editor.value
    ? `evaluation:case:update:${editor.value.caseId}:`
    : `evaluation:create:case:${editor.dataset.datasetId}:`;
}

const EMPTY_FORM_VALUES: DefinitionFormValues = {
  name: '',
  description: '',
  rubric: 'exact_match',
  input: '',
  expected: '',
  rubricOverride: '',
  tags: '',
};

export const EvaluationDefinitionsPanel = memo(() => {
  const { t } = useTranslation('agent');
  const benchmarks = useEvaluationStore((state) => state.benchmarks);
  const datasets = useEvaluationStore((state) => state.datasets);
  const testCasesByDatasetId = useEvaluationStore(
    (state) => state.testCasesByDatasetId,
  );
  const pendingMutations = useEvaluationStore((state) => state.pendingMutations);
  const createBenchmark = useEvaluationStore((state) => state.createBenchmark);
  const updateBenchmark = useEvaluationStore((state) => state.updateBenchmark);
  const deleteBenchmark = useEvaluationStore((state) => state.deleteBenchmark);
  const createDataset = useEvaluationStore((state) => state.createDataset);
  const updateDataset = useEvaluationStore((state) => state.updateDataset);
  const deleteDataset = useEvaluationStore((state) => state.deleteDataset);
  const createTestCase = useEvaluationStore((state) => state.createTestCase);
  const updateTestCase = useEvaluationStore((state) => state.updateTestCase);
  const deleteTestCase = useEvaluationStore((state) => state.deleteTestCase);

  const [selectedBenchmarkId, setSelectedBenchmarkId] = useState('');
  const [selectedDatasetId, setSelectedDatasetId] = useState('');
  const [editor, setEditor] = useState<DefinitionEditor>(null);
  const [form] = useState(() => createFormController<DefinitionFormValues>(EMPTY_FORM_VALUES));
  const performAction = useCallback(async (action: () => Promise<unknown>) => {
    try {
      await action();
    } catch {
      notifyError(t('agent.eval.actionFailed'));
    }
  }, [t]);

  const selectedBenchmark = (
    benchmarks.find((item) => item.benchmarkId === selectedBenchmarkId)
    ?? benchmarks[0]
  );
  const scopedDatasets = datasets.filter(
    (item) => item.benchmarkId === selectedBenchmark?.benchmarkId,
  );
  const selectedDataset = (
    scopedDatasets.find((item) => item.datasetId === selectedDatasetId)
    ?? scopedDatasets[0]
  );
  const testCases = selectedDataset
    ? testCasesByDatasetId[selectedDataset.datasetId] ?? []
    : [];

  const openEditor = useCallback((next: Exclude<DefinitionEditor, null>) => {
    setEditor(next);
    if (next.kind === 'benchmark') {
      form.setValues({
        ...EMPTY_FORM_VALUES,
        name: next.value?.name ?? '',
        rubric: next.value?.rubric ?? 'exact_match',
      });
    } else if (next.kind === 'dataset') {
      form.setValues({
        ...EMPTY_FORM_VALUES,
        name: next.value?.name ?? '',
        description: next.value?.description ?? '',
      });
    } else {
      form.setValues({
        ...EMPTY_FORM_VALUES,
        input: next.value?.input ?? '',
        expected: next.value?.expected ?? '',
        rubricOverride: next.value?.rubricOverride ?? '',
        tags: next.value?.tags.join(', ') ?? '',
      });
    }
  }, [form]);

  const closeEditor = useCallback(() => {
    setEditor(null);
    form.reset(EMPTY_FORM_VALUES);
  }, [form]);

  const submitEditor = async () => {
    if (!editor) return;
    let values: DefinitionFormValues;
    try {
      values = await form.validate();
    } catch (error) {
      if (!isFormValidationFailure(error)) {
        notifyError(t('agent.eval.actionFailed'));
      }
      return;
    }
    try {
      if (editor.kind === 'benchmark') {
        if (editor.value) {
          await updateBenchmark(editor.value, {
            name: values.name,
            rubric: values.rubric,
          });
        } else {
          await createBenchmark(values.name, values.rubric);
        }
      } else if (editor.kind === 'dataset') {
        if (editor.value) {
          await updateDataset(editor.value, {
            name: values.name,
            description: values.description ?? '',
          });
        } else {
          await createDataset(
            editor.benchmark,
            values.name,
            values.description ?? '',
          );
        }
      } else {
        const caseValues = {
          input: values.input,
          expected: values.expected,
          rubricOverride: values.rubricOverride || undefined,
          tags: (values.tags ?? '')
            .split(',')
            .map((tag) => tag.trim())
            .filter(Boolean),
        };
        if (editor.value) {
          await updateTestCase(editor.value, caseValues);
        } else {
          await createTestCase(editor.dataset, caseValues);
        }
      }
      setEditor(null);
      form.reset(EMPTY_FORM_VALUES);
      notifySuccess(t('agent.eval.saved'));
    } catch {
      notifyError(t('agent.eval.actionFailed'));
    }
  };

  const caseColumns = useMemo<TableColumn<EvaluationTestCase>[]>(
    () => [
      {
        id: 'input',
        label: t('agent.eval.input'),
        value: 'input',
      },
      {
        id: 'expected',
        label: t('agent.eval.expected'),
        value: 'expected',
      },
      {
        id: 'tags',
        label: t('agent.eval.tags'),
        renderCell: (record) => (
          <Flex direction="row" wrap="wrap" gap={4}>
            {record.tags.map((tag) => <Tag key={tag}>{tag}</Tag>)}
          </Flex>
        ),
      },
      {
        id: 'actions',
        label: t('agent.eval.actions'),
        width: 110,
        renderCell: (record) => (
          <Flex direction="row" gap={4}>
            <Button
              actionId="evaluation.edit-case"
              aria-label={t('agent.eval.editCase')}
              data-pt-evaluation-edit-case={record.caseId}
              leading={<Pencil size={13} />}
              density="compact"
              onActivate={() => openEditor({
                kind: 'case',
                dataset: selectedDataset!,
                value: record,
              })}
            />
            <Popconfirm
              actionId={`evaluation.delete-case.${record.caseId}`}
              title={t('agent.eval.deleteConfirm')}
              confirmLabel={t('agent.eval.delete')}
              cancelLabel={t('agent.eval.cancel')}
              onConfirm={() => performAction(() => deleteTestCase(record))}
            >
              <Button
                actionId={`evaluation.delete-case-trigger.${record.caseId}`}
                aria-label={t('agent.eval.deleteCase')}
                data-pt-evaluation-delete-case={record.caseId}
                tone="danger"
                leading={<Trash2 size={13} />}
                density="compact"
              />
            </Popconfirm>
          </Flex>
        ),
      },
    ],
    [deleteTestCase, openEditor, performAction, selectedDataset, t],
  );

  const editorPending = mutationPending(
    pendingMutations,
    editorMutationPrefix(editor),
  );

  return (
    <Flex data-pt-evaluation-definitions gap={16}>
      <Flex direction="row" align="flex-end" gap={12} wrap="wrap">
        <Flex gap={4} style={{ minWidth: 240 }}>
          <Text tone="secondary">
            {t('agent.eval.benchmark')}
          </Text>
          <Select
            data-pt-evaluation-benchmark-select
            value={selectedBenchmark?.benchmarkId}
            options={benchmarks.map((benchmark) => ({
              label: benchmark.name,
              value: benchmark.benchmarkId,
            }))}
            placeholder={t('agent.eval.selectBenchmark')}
            onValueChange={(value) => {
              if (typeof value !== 'string') return;
              setSelectedBenchmarkId(value);
              setSelectedDatasetId('');
            }}
          />
        </Flex>
        <Button
          actionId="evaluation.create-benchmark"
          data-pt-evaluation-create-benchmark
          leading={<Plus size={14} />}
          onActivate={() => openEditor({ kind: 'benchmark' })}
        >
          {t('agent.eval.createBenchmark')}
        </Button>
        {selectedBenchmark && (
          <>
            <Button
              actionId="evaluation.edit-benchmark"
              data-pt-evaluation-edit-benchmark={selectedBenchmark.benchmarkId}
              leading={<Pencil size={14} />}
              onActivate={() => openEditor({
                kind: 'benchmark',
                value: selectedBenchmark,
              })}
            >
              {t('agent.eval.edit')}
            </Button>
            <Popconfirm
              actionId={`evaluation.delete-benchmark.${selectedBenchmark.benchmarkId}`}
              title={t('agent.eval.deleteConfirm')}
              confirmLabel={t('agent.eval.delete')}
              cancelLabel={t('agent.eval.cancel')}
              onConfirm={() => performAction(
                () => deleteBenchmark(selectedBenchmark),
              )}
            >
              <Button
                actionId={`evaluation.delete-benchmark-trigger.${selectedBenchmark.benchmarkId}`}
                data-pt-evaluation-delete-benchmark={selectedBenchmark.benchmarkId}
                tone="danger"
                leading={<Trash2 size={14} />}
              >
                {t('agent.eval.delete')}
              </Button>
            </Popconfirm>
          </>
        )}
      </Flex>

      {!selectedBenchmark ? (
        <Empty
          icon={<Library size={24} />}
          description={t('agent.eval.noBenchmarks')}
          data-pt-evaluation-empty="benchmarks"
          style={{ padding: '48px 16px' }}
        />
      ) : (
        <>
          <Paragraph tone="secondary" style={{ margin: 0 }}>
            {selectedBenchmark.rubric || t('agent.eval.noRubric')}
          </Paragraph>
          <Flex direction="row" align="flex-end" gap={12} wrap="wrap">
            <Flex gap={4} style={{ minWidth: 240 }}>
              <Text tone="secondary">
                {t('agent.eval.dataset')}
              </Text>
              <Select
                data-pt-evaluation-dataset-select
                value={selectedDataset?.datasetId}
                options={scopedDatasets.map((dataset) => ({
                  label: dataset.name,
                  value: dataset.datasetId,
                }))}
                placeholder={t('agent.eval.selectDataset')}
                onValueChange={(value) => {
                  if (typeof value === 'string') setSelectedDatasetId(value);
                }}
              />
            </Flex>
            <Button
              actionId="evaluation.create-dataset"
              data-pt-evaluation-create-dataset
              leading={<Plus size={14} />}
              onActivate={() => openEditor({
                kind: 'dataset',
                benchmark: selectedBenchmark,
              })}
            >
              {t('agent.eval.createDataset')}
            </Button>
            {selectedDataset && (
              <>
                <Button
                  actionId="evaluation.edit-dataset"
                  data-pt-evaluation-edit-dataset={selectedDataset.datasetId}
                  leading={<Pencil size={14} />}
                  onActivate={() => openEditor({
                    kind: 'dataset',
                    benchmark: selectedBenchmark,
                    value: selectedDataset,
                  })}
                >
                  {t('agent.eval.edit')}
                </Button>
                <Popconfirm
                  actionId={`evaluation.delete-dataset.${selectedDataset.datasetId}`}
                  title={t('agent.eval.deleteConfirm')}
                  confirmLabel={t('agent.eval.delete')}
                  cancelLabel={t('agent.eval.cancel')}
                  onConfirm={() => performAction(
                    () => deleteDataset(selectedDataset),
                  )}
                >
                  <Button
                    actionId={`evaluation.delete-dataset-trigger.${selectedDataset.datasetId}`}
                    data-pt-evaluation-delete-dataset={selectedDataset.datasetId}
                    tone="danger"
                    leading={<Trash2 size={14} />}
                  >
                    {t('agent.eval.delete')}
                  </Button>
                </Popconfirm>
              </>
            )}
          </Flex>
          {!selectedDataset ? (
            <Empty
              icon={<Database size={24} />}
              description={t('agent.eval.noDatasets')}
              data-pt-evaluation-empty="datasets"
              style={{ padding: '32px 16px' }}
            />
          ) : (
            <Flex gap={12}>
              <Flex direction="row" align="center" justify="space-between">
                <Text tone="secondary">
                  {t('agent.eval.caseCount', { count: testCases.length })}
                </Text>
                <Button
                  actionId="evaluation.create-case"
                  data-pt-evaluation-create-case
                  leading={<Plus size={14} />}
                  onActivate={() => openEditor({
                    kind: 'case',
                    dataset: selectedDataset,
                  })}
                >
                  {t('agent.eval.addItem')}
                </Button>
              </Flex>
              {testCases.length === 0 ? (
                <Empty
                  icon={<ListChecks size={24} />}
                  description={t('agent.eval.noCases')}
                  data-pt-evaluation-empty="cases"
                  style={{ padding: '32px 16px' }}
                />
              ) : (
                <DataTable
                  data-pt-evaluation-cases
                  columns={caseColumns}
                  rows={testCases}
                  rowKey="caseId"
                  emptyLabel={t('agent.eval.noCases')}
                />
              )}
            </Flex>
          )}
        </>
      )}

      <Dialog
        open={editor !== null}
        title={editor ? t(`agent.eval.editor.${editor.kind}`) : ''}
        onDismiss={closeEditor}
        footer={(
          <>
            <Button
              actionId="evaluation.editor.cancel"
              emphasis="secondary"
              onActivate={closeEditor}
            >
              {t('agent.eval.cancel')}
            </Button>
            <Button
              actionId="evaluation.editor.save"
              emphasis="primary"
              execution={editorPending ? 'pending' : 'idle'}
              onActivate={() => void submitEditor()}
            >
              {t('agent.settings.save')}
            </Button>
          </>
        )}
      >
        <Form controller={form}>
          <Flex gap={12}>
            {(editor?.kind === 'benchmark' || editor?.kind === 'dataset') && (
              <FormField
                name="name"
                label={t('agent.eval.datasetName')}
                rules={[{ required: true, message: t('agent.eval.datasetName') }]}
                required
              >
                <TextField />
              </FormField>
            )}
            {editor?.kind === 'benchmark' && (
              <FormField
                name="rubric"
                label={t('agent.eval.rubric')}
                rules={[{ required: true, message: t('agent.eval.rubric') }]}
                required
              >
                <Select
                  options={[
                    {
                      label: t('agent.eval.rubric.exactMatch'),
                      value: 'exact_match',
                    },
                    {
                      label: t('agent.eval.rubric.caseInsensitiveContains'),
                      value: 'case_insensitive_contains',
                    },
                  ]}
                />
              </FormField>
            )}
            {editor?.kind === 'dataset' && (
              <FormField name="description" label={t('agent.eval.description')}>
                <TextArea minimumRows={3} />
              </FormField>
            )}
            {editor?.kind === 'case' && (
              <>
                <FormField
                  name="input"
                  label={t('agent.eval.input')}
                  rules={[{ required: true, message: t('agent.eval.input') }]}
                  required
                >
                  <TextArea minimumRows={3} />
                </FormField>
                <FormField
                  name="expected"
                  label={t('agent.eval.expected')}
                  rules={[{ required: true, message: t('agent.eval.expected') }]}
                  required
                >
                  <TextArea minimumRows={3} />
                </FormField>
                <FormField
                  name="rubricOverride"
                  label={t('agent.eval.rubricOverride')}
                >
                  <Select
                    clearable
                    placeholder={t('agent.eval.rubric.inherit')}
                    options={[
                      {
                        label: t('agent.eval.rubric.exactMatch'),
                        value: 'exact_match',
                      },
                      {
                        label: t('agent.eval.rubric.caseInsensitiveContains'),
                        value: 'case_insensitive_contains',
                      },
                    ]}
                  />
                </FormField>
                <FormField name="tags" label={t('agent.eval.tags')}>
                  <TextField placeholder={t('agent.eval.tagsPlaceholder')} />
                </FormField>
              </>
            )}
          </Flex>
        </Form>
      </Dialog>
    </Flex>
  );
});

EvaluationDefinitionsPanel.displayName = 'EvaluationDefinitionsPanel';
