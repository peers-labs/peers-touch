import './turn-process-timeline.css';
import { Button, Link, findMarkdownMentions, type MarkdownMention } from '@peers-touch/ui';
import {
  AlertCircle, ChevronRight, Download, ExternalLink, FilePenLine, FileText,
  Loader2, Play, Search, TerminalSquare, Wrench,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useId, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { ChatMessage } from '../../store/chat';
import { useChatStore } from '../../store/chat';
import { nativeCaptureKey, useChatArtifactStore } from '../../store/chatArtifacts';
import { splitTurnReading, type OrderedTurnReadingRow, type TurnReadingRecord } from '@peers-touch/client-chat-core';
import { AgentMarkdown as Markdown } from './AgentMarkdown';
import { NativeActivityRecordSurface } from '@peers-touch/ui-composite/agent';
import { ToolCallsBlock } from './ToolCallCard';
import { TurnAttribution } from './TurnAttribution';
import { TurnPresentation } from './TurnPresentation';
import { TurnArtifactBar, openTurnArtifact, turnArtifactHref } from './TurnArtifactBar';
import { turnFileReferences } from './turnFileReferences';
import {
  groupTurnProcessRows, TURN_PROCESS_ACTIONABLE_STATUSES,
  type TurnProcessBlock, type TurnProcessGroup, type TurnProcessGroupCategory,
} from './turnProcessGroups';
import { openToolFileLocation } from '../../services/workbenchLocations';
import { formatTurnDuration } from './turnDuration';
import { isRunnableCodeLanguage, isTextLikeCodeLanguage } from './codeLanguage';
import { resolveToolCallProjection, toolRuntime } from '../../runtimes/toolRuntime';

const EMPTY_ARTIFACTS: never[] = [];

const TURN_GROUP_ICONS: Record<TurnProcessGroupCategory, typeof Search> = {
  reading: Search,
  files: FilePenLine,
  command: TerminalSquare,
  activity: Wrench,
};

const NATIVE_ACTIVITY_KIND_KEYS = [
  'command_execution', 'file_change', 'todo_list', 'mcp_tool_call', 'collab_agent_tool_call',
] as const;

/**
 * Map known workspace/builtin tool names to existing localized kind labels.
 * Unknown tools fall back to their event/projection name (data, not copy).
 */
function turnGroupToolLabelKey(toolName: string): string | undefined {
  const name = toolName.trim().toLowerCase();
  if (name === 'local_file_read') return 'chat.message.toolCall.workspace.read';
  if (name === 'local_workspace_list') return 'chat.message.toolCall.workspace.list';
  if (name === 'local_workspace_search'
    || /(?:^|[_-])(?:search|grep|glob|rg)(?:$|[_-])/.test(name)) {
    return 'chat.message.toolCall.workspace.search';
  }
  if (name === 'web_fetch' || name === 'webfetch') return 'chat.message.toolCall.webFetch.title';
  if (name === 'web_search' || name === 'websearch') return 'chat.message.toolCall.workspace.search';
  if (name === 'local_file_write') return 'chat.message.toolCall.workspace.write';
  if (name === 'local_file_edit' || name === 'local_file_patch') {
    return 'chat.message.toolCall.workspace.edit';
  }
  if (name === 'local_shell_exec' || name === 'local_shell_safe'
    || /(?:shell|exec|execute|command|terminal)(?:$|[_-])/.test(name)) {
    return 'chat.message.toolCall.workspace.shell';
  }
  return undefined;
}

function turnGroupHeaderLabel(t: (key: string) => string, group: TurnProcessGroup): string {
  const labels: string[] = [];
  for (const toolName of group.toolNames) {
    const key = turnGroupToolLabelKey(toolName);
    labels.push(key ? t(key) : toolName);
  }
  for (const activity of group.activityMembers) {
    const kind = activity.row.activityKind;
    labels.push((NATIVE_ACTIVITY_KIND_KEYS as readonly string[]).includes(kind)
      ? t(`chat.nativeActivity.kind.${kind}`)
      : activity.row.title);
  }
  return [...new Set(labels)].slice(0, 3).join(' · ');
}

export function TurnOrderedReading({
  record, message, onRequestAgain, onExportCode, onRunCode, motionActive = false, legacy = false, processDetails, durationSeconds,
}: {
  record: TurnReadingRecord | undefined;
  message: ChatMessage;
  onRequestAgain: () => Promise<void>;
  onExportCode: (code: string, language: string) => void;
  onRunCode: (code: string, language: string) => void;
  motionActive?: boolean;
  legacy?: boolean;
  processDetails?: ReactNode;
  durationSeconds?: number;
}) {
  const { t } = useTranslation('chat');
  const phase = legacy ? 'legacy' : record?.phase ?? 'loading';
  const projections = useSyncExternalStore(toolRuntime.subscribe, () => toolRuntime.getSnapshot(), () => toolRuntime.getSnapshot());
  const { process, answer } = splitTurnReading(legacy ? [] : record?.rows ?? []);
  const conversationId = useChatStore((state) => state.currentSessionKey);
  const navigation = useChatStore((state) => state.messageNavigation);
  const revealProcessKey = navigation && navigation.conversationId === conversationId
    && navigation.turnId === message.turnId
    && process.some(row => row.kind === 'text' && row.messageId === navigation.messageId)
    ? navigation.requestId : undefined;
  const conversationArtifacts = useChatArtifactStore((state) =>
    message.turnId ? state.byConversationId[conversationId] ?? EMPTY_ARTIFACTS : EMPTY_ARTIFACTS);
  const tools = useMemo(() => (message.toolCalls ?? []).map(tool =>
    resolveToolCallProjection(tool, projections[tool.id])), [message.toolCalls, projections]);
  const files = useMemo(() => turnFileReferences(tools), [tools]);
  const answerText = legacy ? message.content : answer?.text ?? '';
  const fileMentions = useMemo(() => files.filter(file => !conversationArtifacts.some(artifact =>
    artifact.turnId === message.turnId && artifact.toolCallId === file.toolCallId)), [files, conversationArtifacts, message.turnId]);
  const openFile = (toolCallId: string, path: string) => {
    if (useChatStore.getState().currentSessionKey === conversationId) void openToolFileLocation(toolCallId, path);
  };
  // File navigation reuses original tool/artifact owners, including read/list receipts.
  const mentions = useMemo<MarkdownMention[]>(() => {
    const result: MarkdownMention[] = fileMentions.flatMap(file => [...new Set([file.name, file.path])].map(token => ({
      token, href: file.href, title: file.path,
      onOpen: () => {
        if (useChatStore.getState().currentSessionKey === conversationId) void openToolFileLocation(file.toolCallId, file.path);
      },
    })));
    for (const artifact of conversationArtifacts) {
      if (artifact.turnId !== message.turnId) continue;
      result.push({
        token: artifact.name,
        href: turnArtifactHref(artifact),
        title: t('chat.turnRecord.artifactLink', { name: artifact.name }),
        onOpen: () => openTurnArtifact(artifact),
      });
    }
    return result;
  }, [conversationArtifacts, fileMentions, conversationId, message.turnId, t]);
  const referencedHrefs = useMemo(() => new Set(findMarkdownMentions(answerText, mentions)
    .map(mention => mention.href)), [answerText, mentions]);
  const references = fileMentions.filter(file => referencedHrefs.has(file.href));
  const markdown = (text: string) => <div className="selectable">
    <Markdown content={text} streaming={!!message.loading} style={{ fontSize: 14 }} mentions={mentions}
      codeCopyLabel={(block) => isTextLikeCodeLanguage(block.language)
        ? t('chat.message.code.copyText')
        : t('chat.message.code.copy')}
      codeActions={(block) => {
        // Action set follows output type (opencode-style per-language actions):
        // plain-text fences (poems/notes/prose) are documents — copy/download
        // only, never a "Run safely" prompt. Real code keeps export + run.
        const textLike = isTextLikeCodeLanguage(block.language);
        return <span className="sc-code-actions">
          <Button actionId="code-block-export" emphasis="quiet" density="compact"
            leading={<Download size={14} />}
            label={textLike ? t('chat.message.code.exportText') : t('chat.message.code.export')}
            onActivate={() => onExportCode(block.code, block.language)} />
          {isRunnableCodeLanguage(block.language) && (
            <Button actionId="code-block-run" emphasis="quiet" density="compact"
              leading={<Play size={14} />} label={t('chat.message.code.run')}
              onActivate={() => onRunCode(block.code, block.language)} />
          )}
        </span>;
      }} />
  </div>;
  // Actionable decisions stay in the outer intervention block; process groups
  // filter the same ids so approval/denial cards are never rendered twice.
  const actionable = tools.filter(tool =>
    tool.status !== undefined && TURN_PROCESS_ACTIONABLE_STATUSES.includes(tool.status));
  // The projection is a small pure pass over the ordered rows; process is a
  // fresh array per split, so memoizing would not preserve identity anyway.
  const processBlocks = groupTurnProcessRows({ rows: process, tools });
  // Row content is the exact pre-grouping rendering; grouping only adds the
  // category shell and keeps every original row <li> with its reading hooks.
  const renderProcessRow = (row: OrderedTurnReadingRow): ReactNode => {
    if (row.kind === 'text') return markdown(row.text);
    if (row.kind === 'external_activity') {
      return <NativeActivityRow row={row} turnId={message.turnId} terminal={!!record?.terminal} />;
    }
    if (row.kind === 'tool_call') {
      return <ToolCallsBlock
        toolCalls={tools.filter((tool) => tool.id === row.callId && !actionable.some(item => item.id === tool.id))}
        messageId={message.id}
        turnId={message.turnId}
        onRequestAgain={onRequestAgain}
        motionActive={motionActive}
      />;
    }
    return <small className="sc-turn-group__result">{t('chat.orderedReading.tool_result', { tool: row.toolName })}</small>;
  };
  const hasProcess = process.length > 0 || !!message.turnAttribution || (legacy && tools.length > 0)
    || !!processDetails;
  return (
    <>
    <TurnPresentation recordLabel={t('chat.turnRecord.label')}
      duration={formatTurnDuration(t, durationSeconds)}
      turnId={message.turnId} phase={phase} attemptId={record?.attemptId}
      revealProcessKey={revealProcessKey}
      process={hasProcess ? <>
      {processDetails}
      {legacy && tools.length > 0 && <ToolCallsBlock
        toolCalls={tools.filter(tool => !actionable.some(item => item.id === tool.id))}
        messageId={message.id} turnId={message.turnId} onRequestAgain={onRequestAgain} motionActive={motionActive} />}
      <TurnProcessTimeline
        blocks={processBlocks}
        ariaLabel={t('chat.orderedReading.label')}
        renderRow={renderProcessRow}
      />
      <TurnAttribution projection={message.turnAttribution} />
      </> : undefined}
      intervention={actionable.length ? <ToolCallsBlock toolCalls={actionable}
        messageId={message.id} turnId={message.turnId} onRequestAgain={onRequestAgain}
        motionActive={motionActive} /> : undefined}>
      {legacy ? message.content && <div
        data-pt-agent-message-anchor={message.contentMessageId ?? message.id} tabIndex={-1}
      >{markdown(message.content)}</div> : answer && <div
        data-pt-agent-ordered-reading-answer
        data-pt-agent-message-anchor={answer.messageId}
        tabIndex={answer.messageId ? -1 : undefined}
        data-pt-agent-ordered-reading-kind="text"
        data-pt-agent-ordered-reading-sequence={answer.sequence}
        data-pt-agent-ordered-reading-last-sequence={answer.lastSequence}
      >{markdown(answer.text)}</div>}
      {phase !== 'ready' && phase !== 'legacy' && (
        <p role="status">{t(`chat.orderedReading.${phase}`)}</p>
      )}
    </TurnPresentation>
    {!!references.length && <div className="sc-artifacts" data-pt-agent-result-references={message.turnId}>
      <div className="sc-artifacts__card">
        {references.map(file => <div key={file.path} className="sc-artifacts__row">
          <FileText size={16} className="sc-artifacts__row-icon" />
          <Link href={file.href} className="sc-artifacts__link" title={file.path}
            data-pt-agent-file-reference={file.path}
            onClick={event => { event.preventDefault(); openFile(file.toolCallId, file.path); }}>
            <span className="sc-artifacts__link-name">{file.name}</span>
            <ExternalLink size={13} />
          </Link>
        </div>)}
      </div>
    </div>}
    </>
  );
}

function NativeActivityRow({ row, turnId, terminal }: {
  row: Extract<OrderedTurnReadingRow, { kind: 'external_activity' }>;
  turnId?: string;
  terminal: boolean;
}) {
  const { t } = useTranslation('chat');
  const conversationId = useChatStore(state => state.currentSessionKey);
  const input = { conversationId, turnId: turnId ?? '', attemptId: row.attemptId, originalEventSeq: row.originalEventSeq };
  const key = nativeCaptureKey(input);
  const capture = useChatArtifactStore(state => state.nativeCaptures[key]);
  const pending = capture?.pending ?? row.capturePending;
  const kinds = ['command_execution', 'file_change', 'todo_list', 'mcp_tool_call', 'collab_agent_tool_call'];
  const statuses = ['running', 'completed', 'failed', 'declined', 'cancelled', 'unknown'];
  return <NativeActivityRecordSurface id={row.itemId}
    title={kinds.includes(row.activityKind) ? t(`chat.nativeActivity.kind.${row.activityKind}`) : row.title}
    status={t(`chat.nativeActivity.status.${statuses.includes(row.status) ? row.status : 'unknown'}`)}
    detail={row.detail} pendingLabel={pending ? t('chat.nativeActivity.capturePending') : undefined}
    retryLabel={t('chat.nativeActivity.retry')} retryingLabel={t('chat.nativeActivity.retrying')}
    retrying={capture?.loading} retryUnavailable={!terminal ? t('chat.nativeActivity.waitForTurn') : undefined}
    error={capture?.error}
    onRetry={pending ? () => {
      if (useChatStore.getState().currentSessionKey !== conversationId || !turnId) return;
      void useChatArtifactStore.getState().retryNativeCapture(input).catch(() => undefined);
    } : undefined}>
    <TurnArtifactBar turnId={turnId} attemptId={row.attemptId}
      nativeItemId={row.itemId} kind="all" placement="tool" />
  </NativeActivityRecordSurface>;
}

/**
 * Compact grouped process timeline. The root keeps the historical
 * `.sc-turn-reading__rows` list contract; grouping is an additive shell so
 * existing row hooks and acceptance selectors still resolve every original
 * `li[data-pt-agent-ordered-reading-kind]` in stream order.
 */
function TurnProcessTimeline({ blocks, ariaLabel, renderRow }: {
  blocks: TurnProcessBlock[];
  ariaLabel: string;
  renderRow: (row: OrderedTurnReadingRow) => ReactNode;
}) {
  return (
    <ol className="sc-turn-reading__rows sc-turn-timeline" aria-label={ariaLabel}>
      {blocks.map(block => (
        block.kind === 'text'
          ? <ProcessRowListItem key={block.id} row={block.row} renderRow={renderRow} />
          : <TurnProcessGroupView key={block.id} group={block} renderRow={renderRow} />
      ))}
    </ol>
  );
}

/** One original reading row; all ordered-reading data hooks live on this li. */
function ProcessRowListItem({ row, renderRow }: {
  row: OrderedTurnReadingRow;
  renderRow: (row: OrderedTurnReadingRow) => ReactNode;
}) {
  return (
    <li
      data-pt-agent-ordered-reading-kind={row.kind}
      data-pt-agent-ordered-reading-sequence={row.sequence}
      data-pt-agent-ordered-reading-last-sequence={row.lastSequence}
      data-pt-agent-ordered-reading-call={row.kind === 'tool_call' || row.kind === 'tool_result' ? row.callId : undefined}
      data-pt-agent-message-anchor={row.kind === 'text' ? row.messageId : undefined}
      tabIndex={row.kind === 'text' && row.messageId ? -1 : undefined}
    >
      {renderRow(row)}
    </li>
  );
}

/**
 * One adjacent category run. Reading runs start folded (their header carries
 * the count and kind labels); files/command/activity start open. Failure and
 * approval signatures force the body open; the local toggle keeps user
 * precedence until the attention signature changes.
 */
function TurnProcessGroupView({ group, renderRow }: {
  group: TurnProcessGroup;
  renderRow: (row: OrderedTurnReadingRow) => ReactNode;
}) {
  const { t } = useTranslation('chat');
  const instanceId = useId();
  const [open, setOpen] = useState(() => group.forceExpanded || !group.defaultCollapsed);
  const attentionSignature = `${group.forceExpanded ? 1 : 0}:${group.counts.failed}:${group.counts.approval}`;
  // Follow the same render-phase state adjustment as ToolCallsBlock: when a
  // new failure/approval signature arrives, reopen the run. The local toggle
  // keeps user precedence until the attention signature changes again.
  const [previousAttentionSignature, setPreviousAttentionSignature] = useState(attentionSignature);
  if (attentionSignature !== previousAttentionSignature) {
    setPreviousAttentionSignature(attentionSignature);
    if (group.forceExpanded) setOpen(true);
  }

  const bodyId = `sc-turn-group-body-${instanceId}`;
  const collapsed = !open;
  const toneClass = group.counts.approval > 0
    ? 'is-approval'
    : group.counts.failed > 0 ? 'is-failed' : '';
  const GroupIcon = TURN_GROUP_ICONS[group.category];
  const memberCount = group.counts.tools + group.counts.activities;

  return (
    <li
      className={`sc-turn-group sc-turn-group--${group.category}${collapsed ? ' is-collapsed' : ''}${toneClass ? ` ${toneClass}` : ''}`}
      data-pt-agent-turn-group={group.id}
      data-pt-agent-turn-group-category={group.category}
      data-pt-agent-turn-group-open={open ? 'true' : 'false'}
    >
      <button
        type="button"
        className="sc-turn-group__head"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => setOpen(value => !value)}
      >
        <span className="sc-turn-group__icon" aria-hidden="true">
          <GroupIcon size={13} />
        </span>
        <span className="sc-turn-group__label">{turnGroupHeaderLabel(t, group)}</span>
        <span className="sc-turn-group__count">
          {t('chat.message.toolCall.used', { count: memberCount })}
        </span>
        {group.counts.running > 0 && (
          <span className="sc-turn-group__stat is-running" title={t('chat.message.toolCall.status.pending')}>
            <Loader2 size={11} className="is-spinning" aria-hidden="true" />
            {group.counts.running}
          </span>
        )}
        {group.counts.failed > 0 && (
          <span className="sc-turn-group__stat is-failed" title={t('chat.message.toolCall.status.error')}>
            <AlertCircle size={11} aria-hidden="true" />
            {group.counts.failed}
          </span>
        )}
        {group.counts.approval > 0 && (
          <span className="sc-turn-group__stat is-approval" title={t('chat.message.toolCall.status.approval_required')}>
            <AlertCircle size={11} aria-hidden="true" />
            {group.counts.approval}
          </span>
        )}
        <ChevronRight size={14} className="sc-turn-group__chevron" aria-hidden="true" />
      </button>
      <div className="sc-turn-group__body" id={bodyId}>
        <span className="sc-turn-group__rail" aria-hidden="true" />
        <ol className="sc-turn-group__rows">
          {group.rows.map(row => (
            <ProcessRowListItem key={row.sequence} row={row} renderRow={renderRow} />
          ))}
        </ol>
      </div>
    </li>
  );
}
