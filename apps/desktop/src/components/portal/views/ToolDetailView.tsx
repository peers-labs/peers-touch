import { useSyncExternalStore } from 'react';
import { Tag, Text, Flex} from '@peers-touch/ui';
import { useTranslation } from 'react-i18next';

import {
  resolveToolCallProjection,
  toolRuntime,
} from '../../../runtimes/toolRuntime';
import type { ToolCallInfo } from '../../../store/chat';

interface ToolDetailViewProps {
  toolCall: ToolCallInfo;
}

export function ToolDetailView({ toolCall }: ToolDetailViewProps) {
  const { t } = useTranslation(['chat', 'agent']);
  const projection = useSyncExternalStore(
    toolRuntime.subscribe,
    () => toolRuntime.getProjection(toolCall.id),
    () => undefined,
  );
  const projected = resolveToolCallProjection(toolCall, projection);
  const error = projected.error?.startsWith('agent.')
    ? t(projected.error, { ns: 'agent' })
    : projected.error;

  const statusTone = {
    success: 'success',
    error: 'danger',
    pending: 'info',
    cancelled: 'neutral',
    queued: 'neutral',
    approved: 'success',
    denied: 'danger',
    approval_required: 'warning',
    expired: 'warning',
    unknown_side_effect: 'warning',
  } as const;

  return (
    <Flex gap={16}>
      <Flex direction="row" align="center" gap={8}>
        <Text strong style={{ fontSize: 15 }}>
          {projected.name}
        </Text>
        {projected.status && (
          <Tag tone={statusTone[projected.status] || 'neutral'}>
            {t(`chat.message.toolCall.status.${projected.status}`)}
          </Tag>
        )}
      </Flex>

      {projected.serverName && (
        <Section
          label={t('chat.message.toolCall.server')}
          content={projected.serverName}
        />
      )}

      {projected.args && (
        <Section
          label={t('chat.message.toolCall.arguments')}
          content={projected.args}
          mono
        />
      )}

      {projected.result && (
        <Section
          label={t('chat.message.toolCall.result')}
          content={projected.result}
          mono
        />
      )}

      {error && (
        <Section
          label={t('chat.message.diagnostics.error')}
          content={error}
        />
      )}

      {projected.approvalActor && (
        <Flex gap={4}>
          <Text tone="secondary" style={{ fontSize: 12 }}>
            {t('chat.message.toolCall.approval')}
          </Text>
          <Text style={{ fontSize: 13 }}>
            {projected.status === 'denied'
              ? t('chat.message.toolCall.deniedBy', {
                  actor: projected.approvalActor,
                })
              : t('chat.message.toolCall.approvedBy', {
                  actor: projected.approvalActor,
                })}
            {projected.approvedAt && ` · ${projected.approvedAt}`}
          </Text>
        </Flex>
      )}

      {projected.progress && (
        <Section
          label={t('chat.message.toolCall.progress')}
          content={projected.progress}
        />
      )}
    </Flex>
  );
}

function Section({ label, content, mono }: {
  label: string;
  content: string;
  mono?: boolean;
}) {
  return (
    <Flex gap={4}>
      <Text tone="secondary" style={{ fontSize: 12 }}>
        {label}
      </Text>
      <pre
        style={{
          margin: 0,
          padding: 10,
          borderRadius: 'var(--pt-radius-sm)',
          background: 'var(--pt-subtle)',
          fontSize: 12,
          lineHeight: 1.5,
          fontFamily: mono ? 'var(--font-mono, monospace)' : 'inherit',
          whiteSpace: 'pre-wrap',
          wordBreak: 'break-word',
          maxHeight: 300,
          overflow: 'auto',
        }}
      >
        {content}
      </pre>
    </Flex>
  );
}
