import type { ReactNode } from 'react';
import { Alert, Button, Collapsible, Flex, Text } from '@peers-touch/ui';

/** Native observations have no Peers ToolCall or execution action. */
export function NativeActivityRecordSurface({
  id, title, status, detail, children, pendingLabel, retryLabel, retryingLabel,
  retrying = false, retryUnavailable, error, onRetry,
}: {
  id: string;
  title: string;
  status: string;
  detail?: string;
  children?: ReactNode;
  pendingLabel?: string;
  retryLabel?: string;
  retryingLabel?: string;
  retrying?: boolean;
  retryUnavailable?: string;
  error?: string;
  onRetry?: () => void;
}) {
  return <Collapsible data-pt-native-activity={id} keepMounted={false}
    title={<Flex direction="row" gap={8}>
      <Text truncate>{title}</Text><Text tone="muted">{status}</Text>
    </Flex>}>
    <Flex direction="column" gap={8}>
      {detail && <Text>{detail}</Text>}
      {children}
      {pendingLabel && <Alert variant="inline" tone="warning" title={pendingLabel} />}
      {onRetry && <Button actionId={`native-output.retry.${id}`} density="compact" emphasis="quiet"
        label={retrying ? retryingLabel : retryLabel}
        availability={retrying || retryUnavailable
          ? { kind: 'disabled', reason: retryUnavailable ?? retryingLabel ?? '' } : undefined}
        onActivate={onRetry} />}
      {error && <Alert variant="inline" tone="warning" title={error} />}
    </Flex>
  </Collapsible>;
}
