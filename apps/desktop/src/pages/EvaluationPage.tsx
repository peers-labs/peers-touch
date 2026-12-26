import { memo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { WindowDragRegion } from '../components/shell/WindowDragRegion';

import { PageColumn } from '../layout/PageColumn';
import {
  Alert,
  Button,
  Flex,
  Heading,
  LoadingLine,
  Segmented,
  Text,
} from '@peers-touch/ui';
import {
  ClipboardCheck,
  Database,
  RefreshCw,
} from 'lucide-react';

import { EvaluationDefinitionsPanel } from './evaluation/DefinitionsPanel';
import { EvaluationRunList } from './evaluation/RunList';
import { refreshEvaluationProjection } from '../runtimes/evaluationRuntime';
import { useEvaluationStore } from '../store/evaluation';

type TabKey = 'definitions' | 'runs';

export const EvaluationPage = memo(() => {
  const { t } = useTranslation('agent');
  const projectionPhase = useEvaluationStore((state) => state.projectionPhase);
  const error = useEvaluationStore((state) => state.error);
  const benchmarks = useEvaluationStore((state) => state.benchmarks);
  const datasets = useEvaluationStore((state) => state.datasets);
  const runs = useEvaluationStore((state) => state.runs);
  const clearError = useEvaluationStore((state) => state.clearError);
  const [activeTab, setActiveTab] = useState<TabKey>('definitions');

  const empty = (
    projectionPhase === 'ready'
    && benchmarks.length === 0
    && datasets.length === 0
    && runs.length === 0
  );
  const visibleState = projectionPhase === 'ready' && empty
    ? 'empty'
    : projectionPhase;

  return (
    <Flex
      data-pt-evaluation-page
      data-pt-evaluation-state={visibleState}
      style={{
        background: 'var(--pt-canvas)',
        height: '100%',
        overflow: 'auto',
        padding: '8px 0 24px',
      }}
    >
      <PageColumn tier="standard" style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <WindowDragRegion><Flex direction="row" align="center" justify="space-between" gap={16}>
        <Flex gap={2}>
          <Heading level={4} style={{ margin: 0 }}>
            {t('agent.eval.title')}
          </Heading>
          <Text tone="secondary">
            {t('agent.eval.authority')}
          </Text>
        </Flex>
        <Button
          actionId="evaluation.refresh"
          data-pt-evaluation-refresh
          leading={<RefreshCw size={14} />}
          execution={projectionPhase === 'loading' || projectionPhase === 'restoring' ? 'pending' : 'idle'}
          onActivate={() => void refreshEvaluationProjection()}
        >
          {t('agent.eval.refresh')}
        </Button>
      </Flex></WindowDragRegion>

      {projectionPhase === 'restoring' && (
        <Alert
          data-pt-evaluation-restoring
          title={t('agent.eval.restoring')}
          description={t('agent.eval.restoringDescription')}
          tone="info"
        />
      )}
      {projectionPhase === 'loading' && (
        <LoadingLine data-pt-evaluation-loading label={t('agent.eval.loading')} />
      )}
      {error && (
        <Alert
          data-pt-evaluation-error
          title={t('agent.eval.error')}
          description={t(error, { defaultValue: t('agent.eval.errorDescription') })}
          action={(
            <Button
              actionId="evaluation.retry"
              onActivate={() => {
                clearError();
                void refreshEvaluationProjection();
              }}
            >
              {t('agent.eval.retry')}
            </Button>
          )}
          tone="danger"
        />
      )}

      {projectionPhase !== 'loading' && (
        <>
          <Segmented<TabKey>
            value={activeTab}
            onValueChange={(value) => setActiveTab(value)}
            options={[
              {
                label: (
                  <span data-pt-evaluation-tab="definitions">
                    {t('agent.eval.definitions')}
                  </span>
                ),
                value: 'definitions',
                leading: <Database size={14} />,
              },
              {
                label: (
                  <span data-pt-evaluation-tab="runs">
                    {t('agent.eval.runs')}
                  </span>
                ),
                value: 'runs',
                leading: <ClipboardCheck size={14} />,
              },
            ]}
          />
          {activeTab === 'definitions'
            ? <EvaluationDefinitionsPanel />
            : <EvaluationRunList />}
        </>
      )}
      </PageColumn>
    </Flex>
  );
});

EvaluationPage.displayName = 'EvaluationPage';
