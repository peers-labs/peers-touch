import { Button, CodeBlock, CodeDiff, Icon, TerminalSurface, summarizeCodeDiff } from '@peers-touch/ui';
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
  onSelect: (entry: MobileAgentProcessRecord, trigger: HTMLElement) => void;
}

/** Public narrative and operation entrances only; details belong to the existing layer host. */
export function MobileAgentProcess({ records, sample, onSelect }: MobileAgentProcessProps) {
  return <div className="ptc-mobile-agent-process" data-mobile-agent-process>
    <div className="ptc-mobile-agent-process-summary">
      <span>{mobileAgentProcessSummary(records)}</span>{sample && <small>原型样例</small>}
    </div>
    {records.length ? <ol className="ptc-mobile-agent-process-list">
      {records.map(entry => <li key={entry.id} className="ptc-mobile-agent-process-entry"
        data-mobile-agent-message={entry.messageId || undefined}
        data-process-id={entry.id} data-process-kind={entry.kind} data-process-status={entry.status}>
        {entry.kind === 'note' ? <div className="ptc-mobile-agent-process-narrative">
          <p>{entry.text}</p>
          {entry.status !== 'complete' && <small data-status={entry.status}>{mobileAgentProcessStatus[entry.status]}</small>}
          {entry.truncation && <small>{entry.truncation}</small>}
        </div> : <Button actionId={`agent.process.${entry.id}`} emphasis="quiet" density="comfortable" fullWidth contentAlign="start"
          className="ptc-mobile-agent-process-operation" aria-haspopup="dialog"
          aria-label={`${entry.title} · ${mobileAgentProcessStatus[entry.status]} · 查看详情`}
          title={entry.title} onActivate={event => onSelect(entry, event.currentTarget)}>
          <Icon iconId={icons[entry.kind]} size={16} />
          <span className="ptc-mobile-agent-process-caption">{entry.title}</span>
          {entry.status !== 'complete' && <small data-status={entry.status}>{mobileAgentProcessStatus[entry.status]}</small>}
          <Icon iconId="chevron-right" size={14} />
        </Button>}
      </li>)}
    </ol> : <p>暂无执行记录。</p>}
  </div>;
}

/** Mounted only for the selected original record, never for every list row. */
export function MobileAgentProcessDetail({ entry, onSelect }: {
  entry: MobileAgentProcessRecord;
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
      <CodeBlock code={entry.command} language="bash" label="命令" style={boundedContent}
        copyLabel="复制命令" copiedLabel="命令已复制" />
      {entry.cwd && <p className="ptc-mobile-agent-process-path">工作目录：<code>{entry.cwd}</code></p>}
      <TerminalSurface lines={entry.lines} status={entry.status === 'running' ? 'running'
        : entry.status === 'stopped' ? 'killed' : entry.status === 'waiting' ? 'unknown'
          : entry.exitCode !== undefined ? 'exited' : 'unknown'}
        exitCode={entry.exitCode} runningLabel="进行中" exitedLabel="已退出" killedLabel="已停止"
        unknownLabel="执行状态未提供" exitLabel="退出码" emptyLabel="尚无输出" maxHeight={220} />
    </>}
    {entry.kind === 'file-read' && <>
      <p className="ptc-mobile-agent-process-path"><code>{entry.path}</code></p>
      {entry.content !== undefined ? <CodeBlock code={entry.content} language={entry.language}
        style={boundedContent} label="文件快照" copyLabel="复制文件内容" copiedLabel="内容已复制" lineNumbers />
        : <p>未提供文件快照。</p>}
    </>}
    {entry.kind === 'file-write' && <>
      <p className="ptc-mobile-agent-process-path"><code>{entry.path}</code></p>
      {entry.unifiedDiff !== undefined
        ? <CodeBlock code={entry.unifiedDiff} language="diff" label="原文件差异" style={boundedContent}
            copyLabel="复制差异" copiedLabel="差异已复制" />
        : entry.before !== undefined && entry.after !== undefined
          ? <CodeDiff before={entry.before} after={entry.after} beforeLabel="修改前" afterLabel="修改后" style={boundedContent} />
          : <p>未提供文件差异。请从本轮成果查看确切版本。</p>}
      {entry.after !== undefined && <CodeBlock code={entry.after} label="修改后内容"
        copyLabel="复制修改后内容" copiedLabel="内容已复制" style={boundedContent} />}
    </>}
    {entry.kind === 'browser' && <>
      {entry.pageTitle && <p>{entry.pageTitle}</p>}
      {entry.url && <p className="ptc-mobile-agent-process-path">{entry.url}</p>}
      <p className="ptc-mobile-agent-process-path">原浏览器会话：<code>{entry.sessionId}</code>
        {entry.generation && <> · 快照 {entry.generation}</>}</p>
      {entry.text !== undefined ? <CodeBlock code={entry.text} label="已记录的页面快照" style={boundedContent}
        copyLabel="复制快照" copiedLabel="快照已复制" /> : <p>未提供页面快照。截图请从本轮成果打开。</p>}
    </>}
    {entry.kind === 'terminal' && <>
      <p className="ptc-mobile-agent-process-path">原终端会话：<code>{entry.sessionId}</code></p>
      <TerminalSurface lines={entry.text === undefined ? [] : [{ id: entry.id, stream: 'stdout', text: entry.text }]}
        status={entry.exitCode !== undefined ? 'exited' : 'unknown'} exitCode={entry.exitCode}
        runningLabel="进行中" exitedLabel="已退出" killedLabel="已停止" unknownLabel="执行状态未提供"
        exitLabel="退出码" emptyLabel="尚无已记录的输出" maxHeight={220} />
    </>}
    {entry.kind === 'tool' && <>
      <p className="ptc-mobile-agent-process-path">工具：<code>{entry.name}</code></p>
      {entry.arguments !== undefined && <CodeBlock code={entry.arguments} language="json" style={boundedContent}
        label="工具参数" copyLabel="复制参数" copiedLabel="参数已复制" />}
      {entry.result !== undefined ? <CodeBlock code={entry.result} label="工具结果" style={boundedContent}
        copyLabel="复制结果" copiedLabel="结果已复制" />
        : <p>{entry.status === 'running' || entry.status === 'waiting' ? '尚无结果。' : '未提供结果。'}</p>}
      {!!entry.children?.length && <MobileAgentProcess records={entry.children} onSelect={onSelect} />}
    </>}
    {entry.truncation && <p className="ptc-mobile-agent-process-truncation">{entry.truncation}</p>}
    {entry.reason && <p role="status">{entry.reason}</p>}
  </section>;
}
