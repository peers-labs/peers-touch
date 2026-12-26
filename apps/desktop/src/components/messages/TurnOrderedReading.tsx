import './turn-process-timeline.css';
import { Button, Link, ReelViewport, findMarkdownMentions, type MarkdownMention } from '@peers-touch/ui';
import {
  Download, ExternalLink, FileText, Play,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useMemo, useSyncExternalStore, type ReactNode } from 'react';
import type { ChatMessage, ToolCallStatus } from '../../store/chat';
import { useChatStore } from '../../store/chat';
import { nativeCaptureKey, useChatArtifactStore } from '../../store/chatArtifacts';
import { splitTurnReading, type OrderedTurnReadingRow, type TurnReadingRecord } from '@peers-touch/client-chat-core';
import { AgentMarkdown as Markdown } from './AgentMarkdown';
import { NativeActivityRecordSurface } from '@peers-touch/ui-composite/agent';
import { AgentFilesChangedSurface, aggregateFileChanges } from '@peers-touch/ui-composite/agent-result';
import { ToolCallsBlock } from './ToolCallCard';
import { TurnAttribution } from './TurnAttribution';
import { TurnThinking } from './ThinkingBlock';
import { TurnPresentation } from './TurnPresentation';
import { TurnArtifactBar, openTurnArtifact, turnArtifactHref } from './TurnArtifactBar';
import { turnFileReferences } from './turnFileReferences';
import { openToolFileLocation } from '../../services/workbenchLocations';
import { readToolFileChanges } from '../../services/toolFileChanges';
import { formatTurnDuration } from './turnDuration';
import { isRunnableCodeLanguage, isTextLikeCodeLanguage } from './codeLanguage';
import { resolveToolCallProjection, toolRuntime } from '../../runtimes/toolRuntime';

const EMPTY_ARTIFACTS: never[] = [];

/**
 * Statuses whose decision cards are owned by the outer TurnPresentation
 * intervention block. Their rows stay in the flat timeline but never render a
 * second ToolCall card inside the process record.
 */
const ACTIONABLE_TOOL_STATUSES: ReadonlySet<ToolCallStatus> = new Set([
  'approval_required',
  'denied',
  'expired',
  'unknown_side_effect',
]);

/**
 * Single source of truth for whether a turn renders an expandable process
 * record (and therefore a disclosure line). The desktop message header uses
 * the same predicate to decide whether its identity metadata merges into that
 * disclosure line instead of leaving a lone duration/chevron row.
 */
export function turnReadingHasProcess(input: {
  legacy: boolean;
  record: TurnReadingRecord | undefined;
  message: ChatMessage;
  processDetails?: ReactNode;
}): boolean {
  const { process } = splitTurnReading(input.legacy ? [] : input.record?.rows ?? []);
  return process.length > 0
    || !!input.message.thinking
    || !!input.message.turnAttribution
    || (input.legacy && (input.message.toolCalls?.length ?? 0) > 0)
    || !!input.processDetails;
}

export function TurnOrderedReading({
  record, message, onRequestAgain, onExportCode, onRunCode, motionActive = false, legacy = false, processDetails, durationSeconds, metaLeading, modelMeta, recordLabelOverride,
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
  /**
   * Identity metadata (avatar/name/model/time) supplied by the message shell.
   * When a process record exists it shares the disclosure line with the
   * duration and chevron, matching the prototype so those never occupy a row
   * by themselves.
   */
  metaLeading?: ReactNode;
  /** Provider/model summary rendered inside the expanded process record. */
  modelMeta?: ReactNode;
  /** Accessible disclosure name override, e.g. the failure title. */
  recordLabelOverride?: string;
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
  // Actionable decisions stay in the outer intervention block; timeline rows
  // filter the same ids so approval/denial cards are never rendered twice.
  const actionable = tools.filter(tool =>
    tool.status !== undefined && ACTIONABLE_TOOL_STATUSES.has(tool.status));
  const toolCallIds = useMemo(() => new Set(tools.map(tool => tool.id)), [tools]);
  // Turn-level files-changed summary from applied write/edit receipts, using
  // the shared aggregation policy promoted from the prototype ResultView.
  const fileChangeAgg = useMemo(() => aggregateFileChanges(
    (message.toolCalls ?? []).flatMap(tool => {
      const change = readToolFileChanges(tool);
      return change?.path ? [{ ...change, toolCallId: tool.id }] : [];
    }),
  ), [message.toolCalls]);
  // Flat prototype grammar: every ordered row renders in stream order inside
  // its own <li>. Tool calls own their card and result receipt; the separate
  // tool_result event only keeps a quiet fallback while the call projection
  // has not arrived yet.
  const renderProcessRow = (row: OrderedTurnReadingRow): ReactNode => {
    if (row.kind === 'text') return markdown(row.text);
    if (row.kind === 'external_activity') {
      return <NativeActivityRow row={row} turnId={message.turnId} terminal={!!record?.terminal} />;
    }
    if (row.kind === 'tool_call') {
      const callTools = tools.filter((tool) => tool.id === row.callId
        && !actionable.some(item => item.id === tool.id));
      if (callTools.length === 0) return null;
      return <ToolCallsBlock
        toolCalls={callTools}
        messageId={message.id}
        turnId={message.turnId}
        onRequestAgain={onRequestAgain}
        motionActive={motionActive}
      />;
    }
    if (toolCallIds.has(row.callId)) return null;
    return <small className="sc-process-result">{t('chat.orderedReading.tool_result', { tool: row.toolName })}</small>;
  };
  const hasProcess = turnReadingHasProcess({ legacy, record, message, processDetails });
  const mergedMeta = hasProcess ? metaLeading : undefined;
  return (
    <>
    <TurnPresentation recordLabel={recordLabelOverride ?? t('chat.turnRecord.label')}
      duration={formatTurnDuration(t, durationSeconds)}
      leading={mergedMeta}
      className={mergedMeta ? 'sc-turn-transcript--merged-meta' : undefined}
      turnId={message.turnId} phase={phase} attemptId={record?.attemptId}
      revealProcessKey={revealProcessKey}
      live={motionActive}
      process={hasProcess ? <ReelViewport live={!!message.loading} maxHeight={460} className="sc-process-reel">
      {modelMeta}
      <TurnThinking done={!motionActive} thinking={message.thinking} />
      {processDetails}
      {legacy && tools.length > 0 && <ToolCallsBlock
        toolCalls={tools.filter(tool => !actionable.some(item => item.id === tool.id))}
        messageId={message.id} turnId={message.turnId} onRequestAgain={onRequestAgain} motionActive={motionActive} />}
      <ol className="sc-process-rows" data-pt-turn-timeline
        aria-label={t('chat.orderedReading.label')}>
        {process.map(row => (
          <ProcessRow key={row.sequence} row={row}>
            {renderProcessRow(row)}
          </ProcessRow>
        ))}
      </ol>
      <AgentFilesChangedSurface
        turnId={message.turnId}
        files={fileChangeAgg.files}
        totals={fileChangeAgg.totals}
        labels={{
          filesChanged: count => t('chat.message.result.filesChanged', { count }),
          lineCounts: t('chat.message.result.lineCounts'),
          partialCounts: t('chat.message.result.partialCounts'),
          openFile: t('chat.message.result.openFile'),
        }}
        onOpenFile={path => {
          const file = fileChangeAgg.files.find(item => item.path === path);
          if (file?.toolCallId) openFile(file.toolCallId, path);
        }}
      />
      <TurnAttribution projection={message.turnAttribution} />
      </ReelViewport> : undefined}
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

function ProcessRow({ row, children }: {
  row: OrderedTurnReadingRow;
  children: ReactNode;
}) {
  return (
    <li
      data-pt-agent-ordered-reading-kind={row.kind}
      data-pt-agent-ordered-reading-sequence={row.sequence}
      data-pt-agent-ordered-reading-last-sequence={row.lastSequence}
      data-pt-agent-ordered-reading-call={
        row.kind === 'tool_call' || row.kind === 'tool_result' ? row.callId : undefined
      }
      data-pt-agent-message-anchor={row.kind === 'text' ? row.messageId : undefined}
      tabIndex={row.kind === 'text' && row.messageId ? -1 : undefined}
    >
      {children}
    </li>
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
