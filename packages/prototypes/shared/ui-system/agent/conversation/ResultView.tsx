import { useState } from 'react';
import { Alert, Button, CodeDiff, CopyButton, Dialog, Flex, Icon, IconButton, ListRow, ListSection, Link, Menu, Text, summarizeCodeDiff } from '@peers-touch/ui';
import { MessageActions } from '@peers-touch/ui-composite';
import { makeTranslate, usePrefs } from '../../prefs';
import { resultAnswerText, resultFileChanges, resultTurnExport, type ResultFileChange, type resultRetry } from './result-state';

import type { ConversationMessage } from './types';

/** A turn's deliverables and actions share its actual content and write receipts. */
export function ResultView({ message, onRetry, retryUnavailable, onFork, onFeedback, onFollowUp, onOpenLocation, onOpenThread, onForward, forwardTargets }: {
  message: ConversationMessage;
  onRetry?: () => void;
  retryUnavailable?: ReturnType<typeof resultRetry>['unavailable'];
  onFork?: () => void;
  onFeedback?: (value: 'up' | 'down' | undefined) => void;
  onFollowUp?: (text: string) => void;
  /** Open the topic thread surface for this conversation. */
  onOpenThread?: () => void;
  /** Forward this result into another topic; '__new__' creates one. Message id is implicit. */
  onForward?: (targetTopicId: string) => void;
  forwardTargets?: readonly { id: string; title: string }[];
  /** Open the file in the right Workbench File module instead of a preview Dialog. */
  onOpenLocation?: (path: string) => void;
}) {
  const prefs = usePrefs(), t = makeTranslate(prefs.locale);
  const [expanded, setExpanded] = useState(true);
  const [review, setReview] = useState<readonly ResultFileChange[] | null>(null);
  const [copyFailed, setCopyFailed] = useState(false);
  const [forwardOpen, setForwardOpen] = useState(false);
  const answer = resultAnswerText(message);
  const files = resultFileChanges(message.parts
    ? message.parts.flatMap(part => part.kind === 'tool' ? [part.tool] : [])
    : message.tools);
  const totals = files.reduce((sum, file) => {
    const counts = file.before !== undefined && file.after !== undefined
      ? summarizeCodeDiff(file.before, file.after) : { added: 0, removed: 0 };
    return { added: sum.added + counts.added, removed: sum.removed + counts.removed,
      partial: sum.partial || file.partial };
  }, { added: 0, removed: 0, partial: false });
  const stats = (file?: ResultFileChange) => {
    const counts = file ? file.before !== undefined && file.after !== undefined
      ? summarizeCodeDiff(file.before, file.after) : null : totals;
    const partial = file?.partial ?? totals.partial;
    return <Flex direction="row" gap={8} className="pa-result__stats" aria-label={t('agent.result.lineCounts')}>
      <Text tone="success">{counts ? `${partial ? '≥' : ''}+${counts.added}` : '—'}</Text>
      <Text tone="danger">{counts ? `${partial ? '≥' : ''}−${counts.removed}` : '—'}</Text>
    </Flex>;
  };
  const exportResult = () => {
    const content = resultTurnExport(message);
    const url = URL.createObjectURL(new Blob([content], { type: 'text/markdown;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = url; anchor.download = `agent-result-${message.id}.md`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  };
  const actionId = (name: string) => `agent.result.${name}.${message.id}`;
  return (
    <>
      {!!files.length && (
        <ListSection inset className="pa-result-files" data-pt-agent-result-files={message.id}
          toolbar={<Button actionId={actionId('collapse')} emphasis="quiet" contentAlign="start"
            aria-expanded={expanded} onActivate={() => setExpanded(value => !value)}>
            <Icon iconId="file-diff" size={20} />
            <Text strong>{t('agent.result.filesChanged', { count: files.length })}</Text>
            <Icon iconId={expanded ? 'chevron-up' : 'chevron-down'} size={14} />
          </Button>}
          actions={<Flex direction="row" align="center" gap={8}>
            {stats()}
            <IconButton actionId={actionId('review')} iconId="arrow-up-right" label={t('agent.result.reviewAll')}
              emphasis="quiet" density="compact" onActivate={() => setReview(files)} />
          </Flex>}>
          {expanded && files.map(file => {
            const name = file.path.split('/').pop()!;
            return <ListRow key={file.path} wrap="never" data-pt-result-file={file.path}
              label={<Link href={`computer:///${file.path.split('/').map(encodeURIComponent).join('/')}`}
                style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, width: '100%' }}
                title={file.path} onClick={event => {
                  event.preventDefault();
                  // Primary file access lives in the right Workbench File module;
                  // the diff Dialog remains available via "review all changes".
                  if (onOpenLocation) onOpenLocation(file.path);
                  else setReview([file]);
                }}>
                <Text tone={file.kind === 'added' ? 'success' : file.kind === 'deleted' ? 'danger' : 'warning'}>
                  <Icon iconId={file.kind === 'added' ? 'file-plus-corner' : 'file-diff'} size={16} />
                </Text>
                <Text truncate title={name} className="pa-result__filename">{name}</Text>
                <Text tone="muted" truncate title={file.path} className="pa-result__path">{file.path}</Text>

              </Link>}
              control={stats(file)} />;
          })}
          {totals.partial && <Text tone="muted" className="pa-result__note">{t('agent.result.partialCounts')}</Text>}
        </ListSection>
      )}
      {message.status !== 'streaming' && (
        <MessageActions className="pa-result-actions"
          role="group" aria-label={t('agent.result.actions')} data-pt-agent-result-actions={message.id}>
          {answer && <CopyButton actionId={actionId('copy')} text={answer}
            iconOnly copiedLabel={t('agent.result.copied')} aria-label={t('agent.result.copy')} title={t('agent.result.copy')}
            emphasis="quiet" density="compact" onCopyError={() => setCopyFailed(true)} />}
          {onRetry && <IconButton actionId={actionId('retry')} iconId="rotate-cw" label={t('agent.result.retry')}
            availability={retryUnavailable
              ? { kind: 'disabled', reason: t(`agent.result.retryUnavailable.${retryUnavailable}`) } : undefined}
            emphasis="quiet" density="compact" onActivate={onRetry} />}
          {onFork && <IconButton actionId={actionId('fork')} iconId="git-branch" label={t('agent.result.fork')}
            emphasis="quiet" density="compact" onActivate={onFork} />}
          {onOpenThread && <IconButton actionId={actionId('thread')} iconId="messages-square"
            label={t('agent.result.thread')} emphasis="quiet" density="compact" onActivate={onOpenThread} />}
          {onForward && <IconButton actionId={actionId('forward')} iconId="forward"
            label={t('agent.result.forward')} emphasis="quiet" density="compact"
            onActivate={() => setForwardOpen(true)} />}
          {onFeedback && (['up', 'down'] as const).map(value => <IconButton key={value}
            actionId={actionId(value)} iconId={value === 'up' ? 'thumbs-up' : 'thumbs-down'}
            label={t(value === 'up' ? 'agent.result.helpful' : 'agent.result.unhelpful')}
            aria-pressed={message.feedback === value} emphasis="quiet" density="compact"
            onActivate={() => onFeedback(message.feedback === value ? undefined : value)} />)}
          <Menu label={t('agent.result.more')} actions={[
            ...(files.length ? [{ id: actionId('reviewMore'), label: t('agent.result.reviewAll'), onActivate: () => setReview(files) }] : []),
            ...(onFollowUp ? [{ id: actionId('continue'), label: t('agent.result.continue'), onActivate: () => onFollowUp(t('agent.result.continuePrompt')) }] : []),
            { id: actionId('exportMore'), label: t('agent.result.export'), onActivate: exportResult },
          ]}>
            <IconButton actionId={actionId('more')} iconId="more-horizontal" label={t('agent.result.more')}
              emphasis="quiet" density="compact" />
          </Menu>
          {message.feedback && <Text tone="muted" role="status">{t('agent.result.feedbackSaved')}</Text>}
        </MessageActions>
      )}
      {copyFailed && <Alert tone="warning" title={t('agent.result.copyFailed')} />}
      {!!message.followUps?.length && onFollowUp && <Flex direction="row" gap={8} className="pa-msg__followups">
        {message.followUps.map(text => <Button key={text} actionId={`followup.${message.id}.${text}`}
          emphasis="quiet" density="compact" label={text} onActivate={() => onFollowUp(text)} />)}
      </Flex>}
      {review && <Dialog open title={review.length === 1 ? review[0].path : t('agent.result.filesChanged', { count: review.length })}
        width={900} closeLabel={t('agent.result.closeReview')} onDismiss={() => setReview(null)}>
        <Flex direction="column" gap={16} data-pt-agent-result-review={message.id}>
          {review.map(file => <section key={file.path}>
            <Text strong>{file.path}</Text>
            {file.partial && <Alert tone="warning" title={t('agent.result.partialDiff')} />}
            {file.before !== undefined && file.after !== undefined
              ? <CodeDiff before={file.before} after={file.after}
                beforeLabel={t('agent.tool.before')} afterLabel={t('agent.tool.after')} />
              : <Alert tone="warning" title={t('agent.result.diffUnavailable')} />}
          </section>)}
        </Flex>
      </Dialog>}
      {forwardOpen && onForward && <Dialog open title={t('agent.result.forwardTitle')} width={420}
        closeLabel={t('common.cancel')} onDismiss={() => setForwardOpen(false)}
        footer={<Button actionId={actionId('forwardCancel')} emphasis="quiet"
          label={t('common.cancel')} onActivate={() => setForwardOpen(false)} />}>
        <Flex direction="column" gap={4} data-pt-agent-forward-dialog={message.id}>
          <Button actionId={actionId('forwardNew')} emphasis="quiet" contentAlign="start"
            leading={<Icon iconId="plus" size={15} />}
            label={t('agent.result.forwardNew')}
            onActivate={() => { setForwardOpen(false); onForward('__new__'); }} />
          {forwardTargets && forwardTargets.length > 0
            ? forwardTargets.map(target => (
              <Button key={target.id} actionId={actionId(`forwardTarget.${target.id}`)} emphasis="quiet"
                contentAlign="start" leading={<Icon iconId="hash" size={15} />} label={target.title}
                onActivate={() => { setForwardOpen(false); onForward(target.id); }} />
            ))
            : <Text tone="muted">{t('agent.result.forwardEmpty')}</Text>}
        </Flex>
      </Dialog>}
    </>
  );
}
