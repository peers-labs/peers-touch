import {
  AgentAvatar, Alert, FileTypeGlyph, Flex, Icon, IconButton, Link, Markdown, ReelViewport, Tag, Text, findMarkdownMentions,
} from '@peers-touch/ui';
import { makeTranslate, usePrefs } from '../../prefs';
import type { Translate } from '../../prefs';
import { ToolCallView } from './ToolCallView';
import { MessageProcessReel } from './MessageProcessReel';
import { TurnAttributionView } from './TurnAttributionView';
import { ResultView } from './ResultView';
import { TurnTimeline } from './TurnTimeline';
import { OutputCollection } from './OutputCollection';
import { TurnPresentation } from './TurnPresentation';
import type { ConversationMessage, SourceFeedbackAction } from './types';
import type { resultRetry } from './result-state';

type RetryUnavailable = ReturnType<typeof resultRetry>['unavailable'];

function formatTurnDuration(t: Translate, durationMs: number | undefined) {
  if (durationMs === undefined) return undefined;
  const totalSeconds = Math.max(0, Math.round(durationMs / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return minutes > 0
    ? t('agent.turn.workedMinutes', { minutes, seconds })
    : t('agent.turn.workedSeconds', { seconds });
}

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
  onRetry, retryUnavailable, onFeedback, onFollowUp,
  onOpenLocation,
  onOpenUrl,
  onSourceFeedback,
  onOpenThread,
  onForwardMessage,
  forwardTargets,
}: {
  message: ConversationMessage;
  onClarificationAnswered?: (toolId: string, answer: string) => void;
  onFork?: () => void;
  onRetry?: () => void;
  retryUnavailable?: RetryUnavailable;
  onFeedback?: (value: 'up' | 'down' | undefined) => void;
  onFollowUp?: (text: string) => void;
  onOpenLocation?: (path: string) => void;
  onOpenUrl?: (url: string) => void;
  onSourceFeedback?: SourceFeedbackAction;
  onOpenThread?: () => void;
  onForwardMessage?: (messageId: string, targetTopicId: string) => void;
  forwardTargets?: readonly { id: string; title: string }[];
}) {
  if (message.role === 'user') return <UserBubble message={message} onFork={onFork} onOpenUrl={onOpenUrl} />;
  if (message.role === 'system') return <SystemNotice message={message} />;
  return (
    <AssistantBubble
      message={message}
      onClarificationAnswered={onClarificationAnswered}
      onFork={onFork} onRetry={onRetry} retryUnavailable={retryUnavailable} onFeedback={onFeedback} onFollowUp={onFollowUp}
      onOpenLocation={onOpenLocation}
      onOpenUrl={onOpenUrl}
      onSourceFeedback={onSourceFeedback}
      onOpenThread={onOpenThread}
      onForwardMessage={onForwardMessage}
      forwardTargets={forwardTargets}
    />
  );
}

function UserBubble({ message, onFork, onOpenUrl }: {
  message: ConversationMessage;
  onFork?: () => void;
  onOpenUrl?: (url: string) => void;
}) {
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
        {!!message.requestDraft?.resources?.length && <Flex direction="row" gap={4} wrap="wrap">
          {message.requestDraft.resources.map(resource => <Tag key={resource.id} tone="neutral" title={resource.detail}
            data-pt-turn-resource={resource.id}>
            <Icon iconId={resource.kind === 'directory' ? 'folder' : 'file'} size={12} /> {resource.name}
          </Tag>)}
        </Flex>}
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
        {message.content && <Markdown content={message.content} className="pa-msg__markdown" onOpenLink={onOpenUrl} />}
      </div>
    </div>
  );
}

function AssistantBubble({
  message,
  onClarificationAnswered,
  onFork, onRetry, retryUnavailable, onFeedback, onFollowUp,
  onOpenLocation,
  onOpenUrl,
  onSourceFeedback,
  onOpenThread,
  onForwardMessage,
  forwardTargets,
}: {
  message: ConversationMessage;
  onClarificationAnswered?: (toolId: string, answer: string) => void;
  onFork?: () => void;
  onRetry?: () => void;
  retryUnavailable?: RetryUnavailable;
  onFeedback?: (value: 'up' | 'down' | undefined) => void;
  onFollowUp?: (text: string) => void;
  onOpenLocation?: (path: string) => void;
  onOpenUrl?: (url: string) => void;
  onSourceFeedback?: SourceFeedbackAction;
  onOpenThread?: () => void;
  onForwardMessage?: (messageId: string, targetTopicId: string) => void;
  forwardTargets?: readonly { id: string; title: string }[];
}) {
  const { t } = usePrefsTranslation();
  const streaming = message.status === 'streaming';
  const duration = formatTurnDuration(t, message.turnDurationMs);
  const tools = message.parts
    ? message.parts.flatMap(part => part.kind === 'tool' ? [part.tool] : [])
    : message.tools ?? [];
  const actionable = tools.filter(tool => tool.status === 'approval_required'
    || (tool.kind === 'clarification' && tool.status === 'running' && !tool.clarification?.answer)
    || (tool.status === 'failed' && !!tool.recoveryPrompt));
  const actionableIds = new Set(actionable.map(tool => tool.id));
  const renderTool = (tool: typeof tools[number]) => <ToolCallView key={tool.id} tool={tool}
    onClarificationAnswered={onClarificationAnswered} onOpenLocation={onOpenLocation} onOpenUrl={onOpenUrl}
    onRecovery={onFollowUp} onSourceFeedback={onSourceFeedback} />;
  const processTools = tools.filter(tool => !actionableIds.has(tool.id));
  const processParts = message.parts?.filter(part => (part.kind !== 'text' || part.phase !== 'answer')
    && (part.kind !== 'tool' || !actionableIds.has(part.tool.id)));
  const answerParts = message.parts?.filter(part => part.kind === 'text' && part.phase === 'answer');
  const fileRefs = tools.filter(tool => tool.status === 'completed' && tool.path
    && ['file-read', 'file-write'].includes(tool.kind) && !tool.readMissing);
  const mentions = fileRefs.flatMap(tool => [...new Set([tool.path!.split('/').pop()!, tool.path!])].map(token => ({
    token,
    title: tool.path!,
    href: `computer:///${tool.path!.replace(/^\/+/, '').split('/').map(encodeURIComponent).join('/')}`,
    onOpen: () => onOpenLocation?.(tool.path!),
  })));
  const referencedHrefs = new Set(findMarkdownMentions(
    message.content ?? answerParts?.map(part => part.kind === 'text' ? part.text : '').join('') ?? '', mentions,
  ).map(mention => mention.href));
  const referencedReads = fileRefs.filter(tool => tool.kind === 'file-read'
    && referencedHrefs.has(mentions.find(mention => mention.title === tool.path)!.href));
  const hasProcess = !!(processParts?.length || (!message.parts
    && (message.thinking || processTools.length || message.attribution?.length)));
  const isPartsTurn = !!message.parts;
  // Legacy fresh turns render the unified ContentReel directly in the message
  // flow; parts-based seeded turns keep TurnTimeline inside an auto-follow shell.
  const legacyProcess = hasProcess && !isPartsTurn;
  const partsProcess = hasProcess && isPartsTurn;
  // Metadata shares the turn disclosure line when a process record exists, so
  // the duration/chevron never sits on a separate row by itself.
  const metaHeader = (
    <Flex direction="row" align="center" gap={8} className="pa-msg__meta">
      <AgentAvatar size={32} aria-label="Agent" />
      <Text tone="muted" className="pa-msg__time">{message.timestamp}</Text>
      {message.forwardedFrom && (
        <Tag tone="neutral" data-pt-agent-forwarded-from={message.forwardedFrom}>
          <Icon iconId="forward" size={11} /> {t('agent.result.forwardedFrom', { name: message.forwardedFrom })}
        </Tag>
      )}
      <StatusTag status={message.status} t={t} />
    </Flex>
  );
  return (
    <div
      className="pa-msg pa-msg--assistant"
      data-pt-agent-message="assistant"
      data-pt-agent-message-id={message.id}
      data-pt-agent-operation-status={message.status}
    >
      {(!hasProcess || legacyProcess) && metaHeader}

      <div className="pa-msg__bubble pa-msg__bubble--assistant">
        {legacyProcess && (
          <div className="pa-reel-wrap" data-pt-message-reel>
            {message.attribution && (
              <TurnAttributionView entries={message.attribution} />
            )}
            <MessageProcessReel message={message} streaming={streaming} tools={processTools} />
          </div>
        )}
        <TurnPresentation recordLabel={t('agent.turn.recordName')}
          duration={duration}
          leading={partsProcess ? metaHeader : undefined}
          status={streaming ? t('agent.message.streaming') : undefined}
          process={partsProcess ? (
            <ReelViewport live={streaming} maxHeight={460} className="pa-process-reel">
              <TurnTimeline parts={processParts ?? []} onClarificationAnswered={onClarificationAnswered}
                onOpenLocation={onOpenLocation} onOpenUrl={onOpenUrl} onRecovery={onFollowUp} onSourceFeedback={onSourceFeedback} />
            </ReelViewport>
          ) : undefined}
          intervention={actionable.length ? <div className="pa-msg__tools" data-pt-agent-tool-intervention>
            {actionable.map(renderTool)}
          </div> : undefined}>
        {answerParts && <TurnTimeline parts={answerParts} onOpenUrl={onOpenUrl} mentions={mentions} />}
        {!message.parts && message.content && (
          <Markdown content={message.content} className={`pa-msg__markdown${streaming ? ' is-streaming' : ''}`} onOpenLink={onOpenUrl} mentions={mentions} />
        )}

        {streaming && !message.content && message.thinkingDone && (
          <Text tone="muted" className="pa-msg__pending">{t('agent.message.streaming')}</Text>
        )}
        </TurnPresentation>
        {!!referencedReads.length && <div data-pt-agent-result-references>
          {referencedReads.map(tool => <div key={tool.id}>
            <Link href={mentions.find(mention => mention.title === tool.path)!.href} title={tool.path}
              onClick={event => { event.preventDefault(); onOpenLocation?.(tool.path!); }}>
              <Icon iconId="file" size={14} /> {tool.path!.split('/').pop()}
            </Link>
          </div>)}
        </div>}

        {message.typedError && (
          <Alert
            tone={message.status === 'cancelled' ? 'warning' : 'danger'}
            title={t(message.status === 'cancelled' ? 'agent.message.stoppedTitle' : 'agent.message.failedTitle')}
            description={message.typedError.text}
            data-pt-agent-message-error={message.typedError.errorType}
          />
        )}

        {message.outputs && <OutputCollection outputs={message.outputs} />}

        <ResultView message={message} onFork={onFork} onRetry={onRetry} retryUnavailable={retryUnavailable}
          onFeedback={onFeedback} onFollowUp={onFollowUp} onOpenLocation={onOpenLocation}
          onOpenThread={onOpenThread} forwardTargets={forwardTargets}
          onForward={onForwardMessage ? (targetId) => onForwardMessage(message.id, targetId) : undefined} />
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
