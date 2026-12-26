import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Empty, LoadingLine, Tag, Text, Flex} from '@peers-touch/ui';
import { AlertTriangle, Download, RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import type { ExportTurnDiagnosticsResponse } from '../../../gen/proto/domain/agent/agent_pb';
import { ToolCallStatus } from '../../../gen/proto/domain/agent/agent_pb';
import { loadAgentTurnDiagnostics } from '../../../diagnostics/agentTurnEvidence';

function diagnosticJson(value: ExportTurnDiagnosticsResponse): string {
  return JSON.stringify(value, (_key, item) => (
    typeof item === 'bigint' ? item.toString() : item
  ), 2);
}

export function acceptTurnDiagnostics(
  expectedTurnId: string,
  response: ExportTurnDiagnosticsResponse,
): ExportTurnDiagnosticsResponse {
  if (response.replay?.turnId !== expectedTurnId) {
    throw new Error('agent.error.turnDiagnosticsIdentityMismatch');
  }
  return response;
}

export function turnDiagnosticsExportFilename(
  diagnostics: ExportTurnDiagnosticsResponse,
): string {
  const turnId = diagnostics.replay?.turnId;
  if (!turnId) {
    throw new Error('agent.error.turnDiagnosticsIdentityMissing');
  }
  return `turn-${turnId}-diagnostics.json`;
}

export function TurnDetailsView({ turnId, onAbandonUnknownReceipts }: {
  turnId: string;
  onAbandonUnknownReceipts?: () => Promise<void>;
}) {
  const { t } = useTranslation('chat');
  const [diagnostics, setDiagnostics] = useState<ExportTurnDiagnosticsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [abandoning, setAbandoning] = useState(false);
  const [abandonError, setAbandonError] = useState(false);
  const loadRequestRef = useRef(0);

  const load = useCallback(async () => {
    const requestId = ++loadRequestRef.current;
    setLoading(true);
    setError(false);
    try {
      const response = await loadAgentTurnDiagnostics(turnId);
      if (requestId !== loadRequestRef.current) return;
      setDiagnostics(acceptTurnDiagnostics(turnId, response));
    } catch {
      if (requestId !== loadRequestRef.current) return;
      setDiagnostics(null);
      setError(true);
    } finally {
      if (requestId === loadRequestRef.current) {
        setLoading(false);
      }
    }
  }, [turnId]);

  useEffect(() => {
    void load();
    return () => {
      loadRequestRef.current += 1;
    };
  }, [load]);

  const sources = useMemo(() => {
    const values = new Map<string, { id: string; type: number }>();
    for (const ledger of diagnostics?.replay?.contextLedgers ?? []) {
      for (const segment of ledger.segments) {
        for (const sourceRef of segment.sourceRefs) {
          values.set(`${segment.type}:${sourceRef}`, { id: sourceRef, type: segment.type });
        }
      }
    }
    return [...values.values()];
  }, [diagnostics]);

  const exportDiagnostics = useCallback(() => {
    if (!diagnostics) return;
    const blob = new Blob([diagnosticJson(diagnostics)], { type: 'application/json' });
    const href = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = href;
    anchor.download = turnDiagnosticsExportFilename(diagnostics);
    anchor.click();
    URL.revokeObjectURL(href);
  }, [diagnostics]);

  const abandon = async () => {
    if (!onAbandonUnknownReceipts) return;
    setAbandoning(true);
    setAbandonError(false);
    try {
      await onAbandonUnknownReceipts();
      await load();
    } catch {
      setAbandonError(true);
    } finally {
      setAbandoning(false);
    }
  };

  if (loading) {
    return <LoadingLine data-turn-details-state="loading" />;
  }

  if (error || !diagnostics?.replay) {
    return (
      <Flex data-turn-details data-turn-details-state="error">
        <Empty
          icon={<AlertTriangle size={24} />}
          description={t('chat.message.turnDetails.loadFailed')}
          action={(
            <Button
              actionId="turn-details.retry"
              density="compact"
              leading={<RefreshCw size={14} />}
              onActivate={() => void load()}
            >
              {t('chat.message.turnDetails.retry')}
            </Button>
          )}
        />
      </Flex>
    );
  }

  const replay = diagnostics.replay;
  const usage = replay.attempts[replay.attempts.length - 1]?.usage;
  const unknownReceipts = replay.toolCalls.filter(
    (tool) => tool.status === ToolCallStatus.UNKNOWN_SIDE_EFFECT,
  );

  return (
    <Flex data-turn-details data-turn-details-state="ready" gap={16}>
      <Flex direction="row" align="center" justify="space-between" gap={12}>
        <Text tone="secondary">
          {t('chat.message.turnDetails.turnId', { id: replay.turnId })}
        </Text>
        <Button
          actionId="turn-details.export"
          density="compact"
          leading={<Download size={14} />}
          data-turn-diagnostics-export
          onActivate={exportDiagnostics}
        >
          {t('chat.message.turnDetails.export')}
        </Button>
      </Flex>

      {unknownReceipts.length > 0 && (
        <Flex gap={8}>
          <Text strong>{t('chat.message.action.inspectReceipt')}</Text>
          {unknownReceipts.map((tool) => (
            <Flex
              key={tool.toolCallId}
              data-turn-details-receipt={tool.toolCallId}
              data-turn-details-receipt-status="unknown_side_effect"
              data-turn-details-receipt-result-id={tool.resultId || undefined}
              gap={6}
            >
              <Flex direction="row" gap={8} align="center">
                <Text strong>{tool.toolName}</Text>
                <Tag tone="warning">{t('chat.message.toolCall.status.unknown_side_effect')}</Tag>
              </Flex>
              <Text
                tone="secondary"
                data-turn-details-receipt-abandoned={tool.unknownReceiptAbandonedAt ? 'true' : undefined}
              >
                {t(tool.unknownReceiptAbandonedAt
                  ? 'chat.message.unknownReceiptEnded'
                  : 'chat.message.unknownReceiptPaused')}
              </Text>
              <Text as="code">{tool.toolCallId}</Text>
              {tool.redactedArguments && (
                <Text>{tool.redactedArguments}</Text>
              )}
              {!tool.resultId && (
                <Text>{t('chat.message.turnDetails.receiptNoResult')}</Text>
              )}
            </Flex>
          ))}
          {onAbandonUnknownReceipts && unknownReceipts.some((tool) => !tool.unknownReceiptAbandonedAt) && (
            <Button
              actionId="turn-details.abandon-unknown"
              density="compact"
              execution={abandoning ? 'pending' : 'idle'}
              data-turn-details-abandon-unknown
              onActivate={() => void abandon()}
            >
              {t('chat.message.unknownReceiptEndAction')}
            </Button>
          )}
          {abandonError && (
            <Text tone="danger" data-turn-details-abandon-error>
              {t('chat.message.unknownReceiptEndFailed')}
            </Text>
          )}
        </Flex>
      )}

      <Flex gap={8}>
        <Text strong>{t('chat.message.turnDetails.usage')}</Text>
        <Flex
          gap={6}
          style={{
            border: '1px solid var(--pt-border)',
            borderRadius: 'var(--pt-radius-md)',
            padding: 12,
          }}
        >
          <Text>{t('chat.message.turnDetails.inputTokens', { count: Number(usage?.inputTokens ?? 0n) })}</Text>
          <Text>{t('chat.message.turnDetails.outputTokens', { count: Number(usage?.outputTokens ?? 0n) })}</Text>
          <Text>{t('chat.message.turnDetails.toolCalls', { count: replay.toolCalls.length })}</Text>
        </Flex>
      </Flex>

      <Flex gap={8}>
        <Text strong>{t('chat.message.turnDetails.sources')}</Text>
        {sources.length === 0 ? (
          <Text tone="secondary">{t('chat.message.diagnostics.none')}</Text>
        ) : (
          <Flex data-turn-details-sources direction="row" gap={6} wrap="wrap">
            {sources.map((source) => (
              <Tag data-source-badge="context" data-source-id={source.id} key={`${source.type}:${source.id}`}>
                {source.id}
              </Tag>
            ))}
          </Flex>
        )}
      </Flex>

      {replay.terminalReason && (
        <Flex gap={4}>
          <Text strong>{t('chat.message.turnDetails.terminalReason')}</Text>
          <Text tone="secondary">{replay.terminalReason}</Text>
        </Flex>
      )}
    </Flex>
  );
}
