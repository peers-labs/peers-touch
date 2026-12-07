import { Button, CodeBlock, Collapsible, Empty, Flex, ListRow, Text } from '@peers-touch/ui';
import type { HookManagementActions, HookRun, HookTranslate } from './types';

export function HookRunList({ runs, busy, onDecide, t }: {
  runs: readonly HookRun[];
  busy: string;
  onDecide: HookManagementActions['decide'];
  t: HookTranslate;
}) {
  if (!runs.length) return <Empty description={t('hooks.noRuns')} />;
  return <Flex direction="column" gap={8}>
    {runs.map(run => {
      const call = run.toolCall;
      const waiting = run.status === 'started' && call?.status === 'waiting_approval';
      const expired = Boolean(call?.expiresAt && Date.parse(call.expiresAt) <= Date.now());
      return <Collapsible key={run.id} appearance="inline" density="compact" defaultOpen={waiting}
        data-pt-hook-run={run.id} title={<Flex direction="row" align="center" justify="space-between" gap={8}>
          <Text>{run.event}</Text>
          <Text tone={waiting ? 'warning' : run.error ? 'danger' : 'muted'}>
            {t(`hooks.status.${waiting ? 'waiting_approval' : run.status}`)}
          </Text>
        </Flex>}>
        <Flex direction="column" gap={8}>
          {call && <ListRow label={call.name} description={t(`hooks.toolStatus.${call.status}`)}
            control={waiting ? <Flex direction="row" gap={8}>
              <Button actionId={`hooks.approve.${run.id}`} label={t('hooks.approve')} emphasis="primary"
                execution={busy === `decision:${call.id}` ? 'pending' : 'idle'}
                availability={expired || !!busy ? { kind: 'disabled', reason: t(expired ? 'hooks.expired' : 'hooks.pending') } : undefined}
                onActivate={() => { void onDecide(call, true); }} />
              <Button actionId={`hooks.reject.${run.id}`} label={t('hooks.reject')} emphasis="quiet" tone="danger"
                availability={expired || !!busy ? { kind: 'disabled', reason: t(expired ? 'hooks.expired' : 'hooks.pending') } : undefined}
                onActivate={() => { void onDecide(call, false); }} />
            </Flex> : undefined} />}
          {call?.arguments && <CodeBlock code={call.arguments} />}
          {call?.expiresAt && <Text tone="muted">{t('hooks.expiresAt')} · {call.expiresAt}</Text>}
          {(run.error || call?.error) && <Text tone="danger">{t('hooks.runFailure')}</Text>}
          <Collapsible title={t('hooks.technicalDetails')} appearance="inline" density="compact">
            <Flex direction="column" gap={4}>
              <Text tone="muted">{t('hooks.ruleVersion')} · {run.hookId} / {run.hookVersion}</Text>
              <Text tone="muted">{t('hooks.conversation')} · {run.conversationId}</Text>
              <Text tone="muted">{t('hooks.session')} · {run.sessionId}</Text>
              {run.turnId && <Text tone="muted">{t('hooks.turn')} · {run.turnId}</Text>}
              <Text tone="muted">{t('hooks.executionLocation')} · {run.executionLocation}</Text>
              <Text tone="muted">{run.startedAt}</Text>
              {call && <Text tone="muted">{t('hooks.executionOwner')} · {call.executionOwner}</Text>}
              {call?.approvalId && <Text tone="muted">{t('hooks.approvalIdentity')} · {call.approvalId} / {call.decisionRevision}</Text>}
              {(run.error || call?.error) && <Text tone="danger">{run.error || call?.error}</Text>}
            </Flex>
          </Collapsible>
        </Flex>
      </Collapsible>;
    })}
  </Flex>;
}
