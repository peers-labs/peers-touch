import { Button, CodeBlock, CodeDiff, Icon, ReelViewport, summarizeCodeDiff } from '@peers-touch/ui';
import { TerminalSurface } from '../transcript/terminal';
import type { CompositeTranslate } from '../i18n';
import type { MobileAgentProcessRecord } from './mobile-agent.types';
import { mobileAgentProcessDuration, mobileAgentProcessStatus, mobileAgentProcessSummary } from './mobile-agent-process';
import './mobile-agent-process.css';

const icons = {
  note: 'message-square', shell: 'terminal', 'file-read': 'file-text', 'file-write': 'file-pen-line', tool: 'wrench',
  browser: 'globe', terminal: 'terminal',
} as const;
const boundedContent = { maxHeight: 260, overflow: 'auto' as const };
interface MobileAgentProcessProps {
  records: readonly MobileAgentProcessRecord[];
  sample?: boolean;
  /**
   * Live streaming turn: the record list becomes a bounded auto-following reel
   * (stick to latest while pinned). Settled/export/detail hosts leave this off
   * so the list stays in normal document flow.
   */
  live?: boolean;
  t: CompositeTranslate;
  onSelect: (entry: MobileAgentProcessRecord, trigger: HTMLElement) => void;
}

/** Public narrative and operation entrances only; details belong to the existing layer host. */
export function MobileAgentProcess({ records, sample, live = false, t, onSelect }: MobileAgentProcessProps) {
  const list = records.length ? <ol className="ptc-mobile-agent-process-list">
      {records.map(entry => <li key={entry.id} className="ptc-mobile-agent-process-entry"
        data-mobile-agent-message={entry.messageId || undefined}
        data-process-id={entry.id} data-process-kind={entry.kind} data-process-status={entry.status}>
        {entry.kind === 'note' ? <div className="ptc-mobile-agent-process-narrative">
          <p>{entry.text}</p>
          {entry.status !== 'complete' && <small data-status={entry.status}>{mobileAgentProcessStatus[entry.status]}</small>}
          {entry.truncation && <small>{entry.truncation}</small>}
        </div> : <Button actionId={`agent.process.${entry.id}`} emphasis="quiet" density="comfortable" fullWidth contentAlign="start"
          className="ptc-mobile-agent-process-operation" aria-haspopup="dialog"
          aria-label={t('mobile.agent.ui.process.entryAria', { title: entry.title, status: mobileAgentProcessStatus[entry.status] })}
          title={entry.title} onActivate={event => onSelect(entry, event.currentTarget)}>
          <Icon iconId={icons[entry.kind]} size={16} />
          <span className="ptc-mobile-agent-process-caption">{entry.title}</span>
          {entry.status !== 'complete' && <small data-status={entry.status}>{mobileAgentProcessStatus[entry.status]}</small>}
          <Icon iconId="chevron-right" size={14} />
        </Button>}
      </li>)}
    </ol> : <p>{t('mobile.agent.ui.process.empty')}</p>;
  return <div className="ptc-mobile-agent-process" data-mobile-agent-process>
    <div className="ptc-mobile-agent-process-summary">
      <span>{mobileAgentProcessSummary(records)}</span>{sample && <small>{t('mobile.agent.ui.process.sampleBadge')}</small>}
    </div>
    {live && records.length ? (
      <ReelViewport live maxHeight="min(46vh, 340px)" className="ptc-mobile-agent-process-reel">
        {list}
      </ReelViewport>
    ) : list}
  </div>;
}

/** Mounted only for the selected original record, never for every list row. */
export function MobileAgentProcessDetail({ entry, t, onSelect }: {
  entry: MobileAgentProcessRecord;
  t: CompositeTranslate;
  onSelect: MobileAgentProcessProps['onSelect'];
}) {
  const diff = entry.kind === 'file-write' ? entry.diffStats
    ? { added: entry.diffStats.added, removed: entry.diffStats.deleted }
    : entry.before !== undefined && entry.after !== undefined ? summarizeCodeDiff(entry.before, entry.after) : undefined
    : undefined;
  return <section className="ptc-mobile-agent-process-detail" data-process-detail-id={entry.id}>
    <header className="ptc-mobile-agent-process-detail-heading">
      <Icon iconId={icons[entry.kind]} size={16} />
      <strong>{entry.title}</strong>
    </header>
    <div className="ptc-mobile-agent-process-meta">
      <span data-status={entry.status}>{mobileAgentProcessStatus[entry.status]}</span>
      {entry.durationMs !== undefined && <span>{mobileAgentProcessDuration(entry.durationMs)}</span>}
      {entry.batchLabel && <span>{entry.batchLabel}</span>}
      {diff && <span className="ptc-mobile-agent-process-delta">
        <span data-delta="added">+{diff.added}</span><span data-delta="removed">−{diff.removed}</span>
      </span>}
    </div>
    {entry.kind === 'note' && <p>{entry.text}</p>}
    {entry.kind === 'shell' && <>
      <CodeBlock code={entry.command} language="bash" label={t('mobile.agent.ui.process.command')} style={boundedContent}
        copyLabel={t('mobile.agent.ui.process.copyCommand')} copiedLabel={t('mobile.agent.ui.process.commandCopied')} />
      {entry.cwd && <p className="ptc-mobile-agent-process-path">{t('mobile.agent.ui.process.workingDir')}<code>{entry.cwd}</code></p>}
      <TerminalSurface lines={entry.lines} status={entry.status === 'running' ? 'running'
        : entry.status === 'stopped' ? 'killed' : entry.status === 'waiting' ? 'unknown'
          : entry.exitCode !== undefined ? 'exited' : 'unknown'}
        exitCode={entry.exitCode} runningLabel={t('mobile.agent.ui.process.running')} exitedLabel={t('mobile.agent.ui.process.exited')} killedLabel={t('mobile.agent.ui.process.killed')}
        unknownLabel={t('mobile.agent.ui.process.statusUnknown')} exitLabel={t('mobile.agent.ui.process.exitCode')} emptyLabel={t('mobile.agent.ui.process.emptyOutput')} maxHeight={220} />
    </>}
    {entry.kind === 'file-read' && <>
      <p className="ptc-mobile-agent-process-path"><code>{entry.path}</code></p>
      {entry.content !== undefined ? <CodeBlock code={entry.content} language={entry.language}
        style={boundedContent} label={t('mobile.agent.ui.process.fileSnapshot')} copyLabel={t('mobile.agent.ui.process.copyFileContent')} copiedLabel={t('mobile.agent.ui.process.contentCopied')} lineNumbers />
        : <p>{t('mobile.agent.ui.process.noFileSnapshot')}</p>}
    </>}
    {entry.kind === 'file-write' && <>
      <p className="ptc-mobile-agent-process-path"><code>{entry.path}</code></p>
      {entry.unifiedDiff !== undefined
        ? <CodeBlock code={entry.unifiedDiff} language="diff" label={t('mobile.agent.ui.process.diffOriginal')} style={boundedContent}
            copyLabel={t('mobile.agent.ui.process.copyDiff')} copiedLabel={t('mobile.agent.ui.process.diffCopied')} />
        : entry.before !== undefined && entry.after !== undefined
          ? <CodeDiff before={entry.before} after={entry.after} beforeLabel={t('mobile.agent.ui.process.beforeChange')} afterLabel={t('mobile.agent.ui.process.afterChange')} style={boundedContent} />
          : <p>{t('mobile.agent.ui.process.noDiff')}</p>}
      {entry.after !== undefined && <CodeBlock code={entry.after} label={t('mobile.agent.ui.process.afterContent')}
        copyLabel={t('mobile.agent.ui.process.copyAfterContent')} copiedLabel={t('mobile.agent.ui.process.contentCopied')} style={boundedContent} />}
    </>}
    {entry.kind === 'browser' && <>
      {entry.pageTitle && <p>{entry.pageTitle}</p>}
      {entry.url && <p className="ptc-mobile-agent-process-path">{entry.url}</p>}
      <p className="ptc-mobile-agent-process-path">{t('mobile.agent.ui.process.browserSession')}<code>{entry.sessionId}</code>
        {entry.generation && <>{t('mobile.agent.ui.process.snapshotGeneration', { generation: entry.generation })}</>}</p>
      {entry.text !== undefined ? <CodeBlock code={entry.text} label={t('mobile.agent.ui.process.recordedPageSnapshot')} style={boundedContent}
        copyLabel={t('mobile.agent.ui.process.copySnapshot')} copiedLabel={t('mobile.agent.ui.process.snapshotCopied')} /> : <p>{t('mobile.agent.ui.process.noPageSnapshot')}</p>}
    </>}
    {entry.kind === 'terminal' && <>
      <p className="ptc-mobile-agent-process-path">{t('mobile.agent.ui.process.terminalSession')}<code>{entry.sessionId}</code></p>
      <TerminalSurface lines={entry.text === undefined ? [] : [{ id: entry.id, stream: 'stdout', text: entry.text }]}
        status={entry.exitCode !== undefined ? 'exited' : 'unknown'} exitCode={entry.exitCode}
        runningLabel={t('mobile.agent.ui.process.running')} exitedLabel={t('mobile.agent.ui.process.exited')} killedLabel={t('mobile.agent.ui.process.killed')} unknownLabel={t('mobile.agent.ui.process.statusUnknown')}
        exitLabel={t('mobile.agent.ui.process.exitCode')} emptyLabel={t('mobile.agent.ui.process.emptyRecordedOutput')} maxHeight={220} />
    </>}
    {entry.kind === 'tool' && <>
      <p className="ptc-mobile-agent-process-path">{t('mobile.agent.ui.process.tool')}<code>{entry.name}</code></p>
      {entry.arguments !== undefined && <CodeBlock code={entry.arguments} language="json" style={boundedContent}
        label={t('mobile.agent.ui.process.toolArguments')} copyLabel={t('mobile.agent.ui.process.copyArguments')} copiedLabel={t('mobile.agent.ui.process.argumentsCopied')} />}
      {entry.result !== undefined ? <CodeBlock code={entry.result} label={t('mobile.agent.ui.process.toolResult')} style={boundedContent}
        copyLabel={t('mobile.agent.ui.process.copyResult')} copiedLabel={t('mobile.agent.ui.process.resultCopied')} />
        : <p>{entry.status === 'running' || entry.status === 'waiting' ? t('mobile.agent.ui.process.noResultPending') : t('mobile.agent.ui.process.noResult')}</p>}
      {!!entry.children?.length && <MobileAgentProcess records={entry.children} t={t} onSelect={onSelect} />}
    </>}
    {entry.truncation && <p className="ptc-mobile-agent-process-truncation">{entry.truncation}</p>}
    {entry.reason && <p role="status">{entry.reason}</p>}
  </section>;
}
