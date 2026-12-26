import { useMemo } from 'react';
import { Empty, Tag, Text, Flex} from '@peers-touch/ui';
import { Activity, Loader2, CheckCircle2, XCircle, Clock } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { useChatStore, type ChatOperation } from '../../../store/chat';
import type { OperationStatus } from '../../../store/streaming/types';

function statusIcon(status: OperationStatus) {
  switch (status) {
    case 'running':
    case 'waiting_for_approval':
      return Loader2;
    case 'completed':
      return CheckCircle2;
    case 'failed':
      return XCircle;
    case 'cancelled':
      return Clock;
    default:
      return Clock;
  }
}

function statusColor(status: OperationStatus): string {
  switch (status) {
    case 'running':
    case 'waiting_for_approval':
      return 'var(--pt-primary)';
    case 'completed':
      return 'var(--pt-success)';
    case 'failed':
      return 'var(--pt-danger)';
    case 'cancelled':
      return 'var(--pt-muted)';
    default:
      return 'var(--pt-secondary)';
  }
}

function statusTone(status: OperationStatus): 'info' | 'success' | 'danger' | 'neutral' {
  switch (status) {
    case 'running':
    case 'waiting_for_approval':
      return 'info';
    case 'completed':
      return 'success';
    case 'failed':
      return 'danger';
    default:
      return 'neutral';
  }
}

function statusLabel(status: OperationStatus, t: (key: string) => string): string {
  switch (status) {
    case 'running':
    case 'waiting_for_approval':
      return t('agent.working.operationRunning');
    case 'completed':
      return t('agent.working.operationComplete');
    case 'failed':
      return t('agent.working.operationFailed');
    case 'cancelled':
      return t('agent.working.operationCancelled');
    default:
      return status;
  }
}

function formatDuration(startedAt: number, endedAt?: number): string {
  const end = endedAt || Date.now();
  const durationMs = end - startedAt;
  if (durationMs < 1000) return `${durationMs}ms`;
  if (durationMs < 60_000) return `${(durationMs / 1000).toFixed(1)}s`;
  return `${Math.floor(durationMs / 60_000)}m ${Math.floor((durationMs % 60_000) / 1000)}s`;
}

export function WorkingProgressView() {
  const { t } = useTranslation('agent');
  const operations = useChatStore((s) => s.operations);

  const sortedOperations = useMemo<ChatOperation[]>(() => {
    return Object.values(operations).sort((a, b) => b.startedAt - a.startedAt);
  }, [operations]);

  if (sortedOperations.length === 0) {
    return (
      <Flex align="center" justify="center" style={{ height: '100%', padding: 32 }}>
        <Empty icon={<Activity size={24} />} description={t('agent.working.noOperations')} />
      </Flex>
    );
  }

  return (
    <Flex gap={8}>
      {sortedOperations.map((op) => {
        const IconComponent = statusIcon(op.status);
        const color = statusColor(op.status);

        return (
          <Flex
            key={op.id}
            gap={6}
            style={{
              padding: '10px 12px',
              borderRadius: 'var(--pt-radius-sm)',
              background: 'var(--pt-raised)',
            }}
          >
            <Flex direction="row" align="center" gap={8}>
              <IconComponent
                size={16}
                color={color}
                className={op.status === 'running' ? 'spin-animation' : undefined}
              />
              <Text style={{ fontSize: 13, fontWeight: 500, flex: 1 }}>
                {op.type}
              </Text>
              <Tag
                tone={statusTone(op.status)}
                style={{ fontSize: 11, margin: 0 }}
              >
                {statusLabel(op.status, t)}
              </Tag>
            </Flex>
            <Flex direction="row" align="center" gap={12}>
              <Text tone="secondary" style={{ fontSize: 11 }}>
                {formatDuration(op.startedAt, op.endedAt)}
              </Text>
              {op.error && (
                <Text tone="danger" truncate style={{ fontSize: 11, flex: 1 }}>
                  {op.error.message}
                </Text>
              )}
            </Flex>
          </Flex>
        );
      })}
    </Flex>
  );
}
