import { useState } from 'react';
import {
  Alert, Collapsible, FileTypeGlyph, Flex, Icon, IconButton, Markdown, Tag, Text,
} from '@peers-touch/ui';
import { makeTranslate, usePrefs, type Translate } from '../../prefs';
import { ToolCallView } from './ToolCallView';
import { ThinkingView } from './ThinkingView';
import { TurnAttributionView } from './TurnAttributionView';
import { ResultView } from './ResultView';
import { TurnTimeline } from './TurnTimeline';
import { OutputCollection } from './OutputCollection';
import type { ConversationMessage, SourceFeedbackAction } from './types';

/**
 * One conversation row. User and assistant legs share the reading column
 * but keep distinct surfaces: user input is an ink-tinted flat panel,
 * assistant output is a neutral surface with Markdown, folded reasoning,
 * tool cards, attribution and typed-error recovery.
 */
export function MessageBubble({
  message,
  onClarificationAnswered,
  onFork,
  onRetry, onFeedback, onFollowUp,
  onOpenLocation,
  onSourceFeedback,
}: {
  message: ConversationMessage;
  onClarificationAnswered?: (toolId: string, answer: string) => void;
  onFork?: () => void;
  onRetry?: () => void;
  onFeedback?: (value: 'up' | 'down' | undefined) => void;
  onFollowUp?: (text: string) => void;
  onOpenLocation?: (path: string) => void;
  onSourceFeedback?: SourceFeedbackAction;
}) {
  if (message.role === 'user') return <UserBubble message={message} onFork={onFork} />;
  if (message.role === 'system') return <SystemNotice message={message} />;
  return (
    <AssistantBubble
      message={message}
      onClarificationAnswered={onClarificationAnswered}
      onFork={onFork} onRetry={onRetry} onFeedback={onFeedback} onFollowUp={onFollowUp}
      onOpenLocation={onOpenLocation}
      onSourceFeedback={onSourceFeedback}
    />
  );
}

function UserBubble({ message, onFork }: { message: ConversationMessage; onFork?: () => void }) {
  const { t } = usePrefsTranslation();
  return (
    <div
      className="pa-msg pa-msg--user"
      data-pt-agent-message="user"
      data-pt-agent-message-id={message.id}
      data-pt-agent-delivery={message.amended ? 'amended' : undefined}
    >
      <Flex direction="row" align="center" gap={8} className="pa-msg__meta">
        <Text tone="muted" className="pa-msg__time">{message.timestamp}</Text>
        {onFork && <IconButton actionId={`agent.message.fork.${message.id}`} iconId="git-branch"
          iconSize={14} emphasis="quiet" density="compact" label={t('agent.wb.branches.fromMessage')}
          onActivate={onFork} />}
        {message.queuePosition !== undefined && (
          <Tag tone="info" data-pt-agent-turn-queue={message.queuePosition}>
            {t('agent.queue.position', { position: message.queuePosition })}
          </Tag>
        )}
        {message.amended && (
          <Tag tone="warning" data-pt-agent-delivery-amended>
            {t('agent.delivery.amended')}
          </Tag>
        )}
      </Flex>
      <div className="pa-msg__bubble pa-msg__bubble--user">
        {message.attachments && message.attachments.length > 0 && (
          <div className="pa-msg__attachments">
            {message.attachments.map((attachment) => (
              <span key={attachment.id} className="pa-attachment">
                <FileTypeGlyph
                  filename={attachment.name}
                  mimeType={attachment.kind === 'image' ? 'image/png' : 'text/markdown'}
                  size={16}
                />
                <Text tone="secondary" truncate className="pa-attachment__name">
                  {attachment.name}
                </Text>
                <Text tone="muted" className="pa-attachment__size">
                  {attachment.sizeLabel}
                </Text>
              </span>
            ))}
          </div>
        )}
        <Text className="pa-msg__text">{message.content}</Text>
      </div>
    </div>
  );
}

function AssistantBubble({
  message,
  onClarificationAnswered,
  onFork, onRetry, onFeedback, onFollowUp,
  onOpenLocation,
  onSourceFeedback,
}: {
  message: ConversationMessage;
  onClarificationAnswered?: (toolId: string, answer: string) => void;
  onFork?: () => void;
  onRetry?: () => void;
  onFeedback?: (value: 'up' | 'down' | undefined) => void;
  onFollowUp?: (text: string) => void;
  onOpenLocation?: (path: string) => void;
  onSourceFeedback?: SourceFeedbackAction;
}) {
  const { t } = usePrefsTranslation();
  const streaming = message.status === 'streaming';
  const toolViews = message.tools?.map(tool => <ToolCallView key={tool.id} tool={tool}
    onClarificationAnswered={onClarificationAnswered} onOpenLocation={onOpenLocation}
    onRecovery={onFollowUp} onSourceFeedback={onSourceFeedback} />);
  const completedTools = message.tools?.length && message.tools.every(tool => tool.status === 'completed');
  const [detailsOpen, setDetailsOpen] = useState(false);
  return (
    <div
      className="pa-msg pa-msg--assistant"
      data-pt-agent-message="assistant"
      data-pt-agent-message-id={message.id}
      data-pt-agent-operation-status={message.status}
    >
      <Flex direction="row" align="center" gap={8} className="pa-msg__meta">
        <Icon iconId="bot" size={15} label="Agent" />
        {message.model && <Text tone="muted" className="pa-msg__model">{message.model}</Text>}
        <Text tone="muted" className="pa-msg__time">{message.timestamp}</Text>
        <StatusTag status={message.status} t={t} />
      </Flex>

      <div className="pa-msg__bubble pa-msg__bubble--assistant">
        {!message.parts && message.attribution && (
          <TurnAttributionView entries={message.attribution} />
        )}

        {!message.parts && message.thinking && (
          <ThinkingView thinking={message.thinking} done={!!message.thinkingDone} />
        )}

        {!message.parts && message.tools && message.tools.length > 0 && (
          <div className="pa-msg__tools" data-pt-agent-tool-call-group>
            {message.tools.length === 1 ? toolViews : <Collapsible keepMounted={false} motion="height" density="compact" appearance="inline"
              open={!completedTools || detailsOpen} onOpenChange={setDetailsOpen}
              title={t('agent.result.executionDetails', { count: message.tools.length })}
              triggerProps={{ 'data-pt-result-details': message.id, 'aria-disabled': !completedTools || undefined } as React.ButtonHTMLAttributes<HTMLButtonElement>}>
              {toolViews}
            </Collapsible>}
          </div>
        )}

        {message.parts && <TurnTimeline parts={message.parts} onClarificationAnswered={onClarificationAnswered}
          onOpenLocation={onOpenLocation} onRecovery={onFollowUp} onSourceFeedback={onSourceFeedback} />}

        {!message.parts && message.content && (
          <Markdown content={message.content} className="pa-msg__markdown" />
        )}

        {streaming && !message.content && message.thinkingDone && (
          <Text tone="muted" className="pa-msg__pending">{t('agent.message.streaming')}</Text>
        )}

        {message.typedError && (
          <Alert
            tone={message.status === 'cancelled' ? 'warning' : 'danger'}
            title={t(message.status === 'cancelled' ? 'agent.message.stoppedTitle' : 'agent.message.failedTitle')}
            description={message.typedError.text}
            data-pt-agent-message-error={message.typedError.errorType}
          />
        )}

        {message.outputs && <OutputCollection outputs={message.outputs} />}

        <ResultView message={message} onFork={onFork} onRetry={onRetry}
          onFeedback={onFeedback} onFollowUp={onFollowUp} />
      </div>
    </div>
  );
}

function SystemNotice({ message }: { message: ConversationMessage }) {
  return (
    <div className="pa-msg pa-msg--system" role="status">
      <Text tone="muted" className="pa-msg__system-text">{message.content}</Text>
    </div>
  );
}

function StatusTag({ status, t }: { status: ConversationMessage['status']; t: Translate }) {
  switch (status) {
    case 'queued':
      return <Tag tone="info">{t('agent.status.queued')}</Tag>;
    case 'streaming':
      return <Tag tone="info">{t('agent.status.streaming')}</Tag>;
    case 'failed':
      return <Tag tone="danger">{t('agent.status.failed')}</Tag>;
    case 'cancelled':
      return <Tag tone="warning">{t('agent.status.cancelled')}</Tag>;
    case 'completed':
      return <Tag tone="success">{t('agent.status.completed')}</Tag>;
  }
}

function usePrefsTranslation() {
  const prefs = usePrefs();
  return { t: makeTranslate(prefs.locale) };
}
