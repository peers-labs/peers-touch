import { Button, Link, findMarkdownMentions, type MarkdownMention } from '@peers-touch/ui';
import { Download, ExternalLink, FileText, Play } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useSyncExternalStore } from 'react';
import { useMemo, type ReactNode } from 'react';
import type { ChatMessage } from '../../store/chat';
import { useChatStore } from '../../store/chat';
import { nativeCaptureKey, useChatArtifactStore } from '../../store/chatArtifacts';
import type { OrderedTurnReadingRow, TurnReadingRecord } from '../../store/streaming/orderedTurnReading';
import { splitTurnReading } from '../../store/streaming/orderedTurnReading';
import { AgentMarkdown as Markdown } from './AgentMarkdown';
import { NativeActivityRecordSurface } from '@peers-touch/ui-composite/agent';
import { TurnArtifactBar } from './TurnArtifactBar';

import { ToolCallsBlock } from './ToolCallCard';
import { TurnAttribution } from './TurnAttribution';
import { TurnPresentation } from './TurnPresentation';
import { openTurnArtifact, turnArtifactHref } from './TurnArtifactBar';
import { turnFileReferences } from './turnFileReferences';
import { openToolFileLocation } from '../../services/workbenchLocations';
import { formatTurnDuration } from './turnDuration';
import { isRunnableCodeLanguage, isTextLikeCodeLanguage } from './codeLanguage';
import { resolveToolCallProjection, toolRuntime } from '../../runtimes/toolRuntime';

const EMPTY_ARTIFACTS: never[] = [];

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
  const actionable = tools.filter(tool => ['approval_required', 'denied', 'expired', 'unknown_side_effect'].includes(tool.status ?? ''));
  const hasProcess = process.length > 0 || !!message.turnAttribution || (legacy && tools.length > 0)
    || !!processDetails;
  return (
    <>
    <TurnPresentation recordLabel={t('chat.turnRecord.label')}
      duration={formatTurnDuration(t, durationSeconds)}
      turnId={message.turnId} phase={phase} attemptId={record?.attemptId}
      process={hasProcess ? <>
      {processDetails}
      {legacy && tools.length > 0 && <ToolCallsBlock
        toolCalls={tools.filter(tool => !actionable.some(item => item.id === tool.id))}
        messageId={message.id} turnId={message.turnId} onRequestAgain={onRequestAgain} motionActive={motionActive} />}
      <ol className="sc-turn-reading__rows" aria-label={t('chat.orderedReading.label')}>
        {process.map((row) => (
          <li
            key={row.sequence}
            data-pt-agent-ordered-reading-kind={row.kind}
            data-pt-agent-ordered-reading-sequence={row.sequence}
            data-pt-agent-ordered-reading-last-sequence={row.lastSequence}
            data-pt-agent-ordered-reading-call={row.kind === 'tool_call' || row.kind === 'tool_result' ? row.callId : undefined}
          >
            {row.kind === 'text' ? (
              markdown(row.text)
            ) : row.kind === 'external_activity' ? (
              <NativeActivityRow row={row} turnId={message.turnId} terminal={!!record?.terminal} />

            ) : row.kind === 'tool_call' ? (
              <ToolCallsBlock
                toolCalls={tools.filter((tool) => tool.id === row.callId && !actionable.some(item => item.id === tool.id))}
                messageId={message.id}
                turnId={message.turnId}
                onRequestAgain={onRequestAgain}
                motionActive={motionActive}
              />
            ) : (
              <small>{t('chat.orderedReading.tool_result', { tool: row.toolName })}</small>
            )}
          </li>
        ))}
      </ol>
      <TurnAttribution projection={message.turnAttribution} />
      </> : undefined}
      intervention={actionable.length ? <ToolCallsBlock toolCalls={actionable}
        messageId={message.id} turnId={message.turnId} onRequestAgain={onRequestAgain}
        motionActive={motionActive} /> : undefined}>
      {legacy ? message.content && markdown(message.content) : answer && <div
        data-pt-agent-ordered-reading-answer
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
