import { useState, type ReactNode } from 'react';
import { Alert, Button, CodeBlock, CodeDiff, Dialog, Flex, Icon, Tag, Text } from '@peers-touch/ui';
import { TerminalSurface } from '@peers-touch/ui-composite';
import { makeTranslate, usePrefs } from '../../prefs';
import { ClarificationView } from './ClarificationView';
import { OutputCollection } from './OutputCollection';
import { SourceFeedback } from './SourceFeedback';
import type { SourceFeedbackAction, ToolCallView as ToolModel } from './types';
import { ScheduledWakePrototype } from '../settings/sections/ScheduledWakePrototype';

/**
 * One tool call card. All production card families (shell / file / fetch /
 * todo / clarification / delegation) map onto peers-ui primitives; the new
 * TerminalSurface owns shell output and CodeDiff owns file changes.
 */
export function ToolCallBody({
  tool,
  onClarificationAnswered,
  onOpenLocation,
  onOpenUrl,
  onSourceFeedback,
  renderTool,
}: {
  tool: ToolModel;
  onClarificationAnswered?: (toolId: string, answer: string) => void;
  onOpenLocation?: (path: string) => void;
  onOpenUrl?: (url: string) => void;
  onSourceFeedback?: SourceFeedbackAction;
  renderTool?: (tool: ToolModel) => ReactNode;
}) {
  const { t } = usePrefsTranslation();
  const { locale } = usePrefs();
  return <>
      {tool.scheduledWake && <ScheduledWakePrototype locale={locale}
        name={tool.scheduledWake.name} schedule={tool.scheduledWake.schedule}
        timezone={tool.scheduledWake.timezone} prompt={tool.scheduledWake.prompt}
        conversation={tool.scheduledWake.conversation} action={tool.scheduledWake.action} confirmation />}
      {tool.kind === 'clarification' && tool.clarification && (
        <ClarificationView
          model={tool.clarification}
          onAnswered={(answer) => onClarificationAnswered?.(tool.id, answer)}
        />
      )}

      {tool.kind === 'shell' && (
        <ShellBody tool={tool} />
      )}

      {tool.kind === 'file-write' && (
        <FileWriteBody tool={tool} onSourceFeedback={onSourceFeedback} />
      )}

      {tool.kind === 'file-read' && <FileReadBody tool={tool} onOpenLocation={onOpenLocation} />}

      {tool.kind === 'web-fetch' && (
        <Button actionId={`tool.open-url.${tool.id}`} emphasis="quiet" density="compact"
          data-pt-tool-open-url={tool.path} onActivate={() => { if (tool.path) onOpenUrl?.(tool.path); }}>
          <Icon iconId="globe" size={14} />
          <Text tone="secondary" truncate>{tool.path}</Text>
          <Icon iconId="external-link" size={13} label={t('agent.tool.openSource')} />
        </Button>
      )}

      {tool.kind === 'todo' && !tool.scheduledWake && (
        <div className="pa-tool__row">
          <Icon iconId="list-checks" size={14} />
          <Text tone="secondary">{tool.path}</Text>
        </div>
      )}

      {tool.kind === 'delegation' && (
        <DelegationBody tool={tool} renderTool={renderTool} />
      )}

      {tool.resultText !== undefined && <CodeBlock code={tool.resultText} />}
      {tool.resources && <OutputCollection outputs={tool.resources} title={t('agent.tool.resources')} />}

  </>;
}

function FileReadBody({ tool, onOpenLocation }: {
  tool: ToolModel;
  onOpenLocation?: (path: string) => void;
}) {
  const { t } = usePrefsTranslation();
  return <Flex direction="column" gap={8} data-pt-tool-read-missing={String(!!tool.readMissing)}
    data-pt-tool-read-truncated={String(!!tool.readTruncated)}>
    <Flex direction="row" align="center" gap={8} className="pa-tool__read-head">
      <Icon iconId="file-text" size={14} />
      <Text tone="secondary" truncate className="pa-tool__read-path" title={tool.path}>{tool.path}</Text>
      {!tool.readMissing && tool.path && onOpenLocation && <Button
        actionId={`tool.workspace.open.${tool.id}`} emphasis="quiet" density="compact"
        label={t('agent.tool.openCurrent')} data-pt-tool-open-location={tool.path}
        onActivate={() => onOpenLocation(tool.path!)} />}
    </Flex>
    {tool.readContent !== undefined && <CodeBlock code={tool.readContent} data-pt-tool-read-content />}
    {tool.bytesRead !== undefined && <Text tone="muted">
      {t('agent.tool.bytesRead', { count: tool.bytesRead })}
    </Text>}
    {tool.readTruncated && <Alert variant="inline" tone="warning" title={t('agent.tool.readTruncated')} />}
  </Flex>;
}

function DelegationBody({ tool, renderTool }: {
  tool: ToolModel; renderTool?: (tool: ToolModel) => ReactNode;
}) {
  const { t } = usePrefsTranslation();
  const [open, setOpen] = useState(false);
  const child = tool.childExecution;
  return <Flex direction="column" gap={8}>
    <Text tone="secondary">{tool.delegationSummary}</Text>
    <Button actionId={`delegation.open.${tool.id}`} label={t('agent.tool.openChild')}
      emphasis="quiet" density="compact"
      availability={!child ? { kind: 'disabled', reason: t('agent.tool.childUnavailable') } : undefined}
      onActivate={() => setOpen(true)} />
    {open && child && <Dialog open title={t('agent.tool.childExecution')} width={920}
      closeLabel={t('agent.tool.returnAnswer')} onDismiss={() => setOpen(false)}
      footer={<Button actionId={`delegation.close.${tool.id}`} label={t('agent.tool.returnAnswer')}
        emphasis="quiet" onActivate={() => setOpen(false)} />}>
      <Flex direction="column" gap={12} data-pt-agent-delegated-execution={child.conversationId}>
        <Text tone="muted">{t('agent.tool.childTools', { tools: child.toolset.join(', '), count: child.iterations })}</Text>
        {child.messages.filter(message => message.turnId === child.turnId).map(message =>
          <Flex direction="column" gap={8} key={message.id} data-pt-agent-child-message={message.id}>
            <Text tone="muted">{t(message.role === 'user' ? 'agent.tool.childUser' : 'agent.tool.childAgent')} · {message.timestamp}</Text>
            {message.content && <CodeBlock code={message.content} />}
            {message.tools?.map(call => <div key={call.id}>{renderTool?.(call)}</div>)}
          </Flex>)}
      </Flex>
    </Dialog>}
  </Flex>;
}

function ShellBody({ tool }: { tool: ToolModel }) {
  const { t } = usePrefsTranslation();
  return (
    <div className="pa-tool__shell">
      <TerminalSurfaceShim tool={tool} />
      <div className="pa-tool__meta">
        {typeof tool.exitCode === 'number' && (
          <Tag tone={tool.exitCode === 0 ? 'success' : 'danger'}>
            {t('agent.tool.exitCode', { code: tool.exitCode })}
          </Tag>
        )}
        {typeof tool.durationMs === 'number' && (
          <Text tone="muted" className="pa-tool__duration">
            {(tool.durationMs / 1000).toFixed(1)}s
          </Text>
        )}
        {tool.stdoutTruncated && <Tag tone="warning">{t('agent.tool.stdoutTruncated')}</Tag>}
        {tool.stderrTruncated && <Tag tone="warning">{t('agent.tool.stderrTruncated')}</Tag>}
      </div>
    </div>
  );
}

function FileWriteBody({ tool, onSourceFeedback }: {
  tool: ToolModel;
  onSourceFeedback?: SourceFeedbackAction;
}) {
  const { t } = usePrefsTranslation();
  return (
    <div className="pa-tool__file">
      <div className="pa-tool__row">
        {tool.changeType && <Tag tone="info">{tool.changeType}</Tag>}
        <Text tone="secondary" truncate>{tool.path}</Text>
        {tool.diffTruncated && <Tag tone="warning">{t('agent.tool.diffTruncated')}</Tag>}
      </div>
      {tool.diffBefore !== undefined && tool.diffAfter !== undefined && (
        <CodeDiff
          before={tool.diffBefore}
          after={tool.diffAfter}
          beforeLabel={t('agent.tool.before')}
          afterLabel={t('agent.tool.after')}
        />
      )}
      <div className="pa-tool__meta pa-tool__digests">
        {tool.beforeDigest && <Text tone="muted" className="pa-tool__digest">{tool.beforeDigest}</Text>}
        {tool.afterDigest && <Text tone="muted" className="pa-tool__digest">{tool.afterDigest}</Text>}
      </div>
      {tool.status === 'completed' && tool.path && tool.diffBefore !== undefined
        && tool.diffAfter !== undefined && onSourceFeedback && <SourceFeedback
          key={tool.id} sourceId={tool.id} path={tool.path}
          before={tool.diffBefore} after={tool.diffAfter}
          beforeDigest={tool.beforeDigest} afterDigest={tool.afterDigest} onStage={onSourceFeedback} />}
    </div>
  );
}

function TerminalSurfaceShim({ tool }: { tool: ToolModel }) {
  return (
    <TerminalSurface
      lines={(tool.lines ?? []).map((line) => ({
        id: line.id,
        stream: line.stream,
        text: line.text,
      }))}
      status={tool.status === 'completed'
        ? 'exited'
        : tool.status === 'cancelled'
          ? 'killed'
          : tool.status === 'failed'
            ? 'exited'
            : 'running'}
      exitCode={tool.exitCode}
      command={tool.command}
      cwd={tool.cwd}
      maxHeight={200}
    />
  );
}

function usePrefsTranslation() {
  const prefs = usePrefs();
  return { t: makeTranslate(prefs.locale) };
}
