import { useMemo, useRef, useState, useSyncExternalStore, type HTMLAttributes } from 'react';
import { Button, Collapsible, Text } from '@peers-touch/ui';
import {
  Loader2,
  CheckCircle2,
  Workflow,
  Globe,
  ListChecks,
  Circle,
  CircleDot,
  FilePenLine,
  FilePlus2,
  TerminalSquare,
} from 'lucide-react';
import type { ToolCallInfo, DelegationTaskInfo } from '../../store/chat';
import { ToolExecutionOwner } from '../../gen/proto/domain/agent/agent_pb';
import { useAgentCapabilityStore } from '../../store/agentCapabilities';
import {
  logToolDecisionFailure,
  logToolRecoveryFailure,
  reconnectAgentToolExecutor,
  resolveToolCallProjection,
  submitAgentToolDecision,
  continueAgentWithoutTool,
  toolRuntime,
} from '../../runtimes/toolRuntime';
import { useTranslation } from 'react-i18next';
import { ClarificationQuestion } from './ClarificationQuestion';
import { readToolExecutionFailure } from '../../services/toolExecutionFailure';
import { TurnArtifactBar } from './TurnArtifactBar';
import { readToolExecutionProgress } from '../../services/toolExecutionProgress';
import { readToolResultContents } from '../../services/toolResultContents';
import { ToolResultContentsView } from './ToolResultContentsView';
import { WorkspaceToolReadCard } from './WorkspaceToolReadCard';
import { isWorkspaceSearch, readWorkspaceToolPresentation, workspaceToolSummary } from '../../services/toolWorkspacePresentation';
import { parseDelegationResults } from '../../store/chat';
import { usePortalStore } from '../../store/portal';
import { readToolFileChanges, readToolFileLocations } from '../../services/toolFileChanges';
import { openAgentBrowserLocation, openToolFileLocation } from '../../services/workbenchLocations';
import { ToolCallPresentation } from './ToolCallPresentation';
import { toolCallLabels, type ToolCallAction } from '@peers-touch/ui-composite/agent-tool-call';
import { ToolInterventionBlock } from './ToolInterventionBlock';
import { isToolPermissionV2Enabled } from './interventionMapping';
import { ScheduledWakeDetails } from '../ScheduledWakeDetails';
import { scheduledToolPresentation } from '../../services/scheduledWakePresentation';

// Tag color values mapped to north-star status tones.
type ToolTagTone = 'neutral' | 'success' | 'error' | 'warning' | 'processing';

interface ToolTagProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: ToolTagTone;
}

function ToolTag({ tone = 'neutral', children, className = '', ...rest }: ToolTagProps) {
  return (
    <span {...rest} className={`sc-tool-tag is-${tone}${className ? ` ${className}` : ''}`}>
      {children}
    </span>
  );
}

function executionOwnerLocaleKey(owner: ToolExecutionOwner): string {
  if (owner === ToolExecutionOwner.STATION) return 'station';
  if (owner === ToolExecutionOwner.CLIENT_CAPABILITY) return 'clientCapability';
  return 'unknown';
}

function policyLocaleKey(policy: string): string {
  const normalized = policy.trim().toLowerCase();
  if (normalized === 'manual') return 'manual';
  if (normalized === 'allow_list') return 'allowList';
  if (normalized === 'auto') return 'auto';
  if (normalized === 'deny' || normalized === 'disabled') return 'deny';
  return 'unknown';
}

// --- Station builtin tool cards (web_fetch / todo) ---

type TodoCardItem = {
  id?: string;
  content: string;
  status?: string;
  position?: number;
};

function parseTodoPayload(raw: string | undefined): TodoCardItem[] | undefined {
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as { items?: TodoCardItem[] };
    if (!Array.isArray(parsed.items)) return undefined;
    return [...parsed.items].sort(
      (a, b) => (a.position ?? 0) - (b.position ?? 0),
    );
  } catch {
    return undefined;
  }
}

function TodoToolCard({ tool }: { tool: ToolCallInfo }) {
  const { t } = useTranslation('chat');
  const items =
    parseTodoPayload(tool.result) ?? parseTodoPayload(tool.args) ?? [];
  const doneCount = items.filter((item) => item.status === 'completed').length;

  return (
    <div className="sc-tool-stack sc-tool-subcard" data-pt-agent-tool="todo">
      <div className="sc-tool-row sc-tool-subcard__head">
        <ListChecks size={13} className="sc-tool-subcard__icon" />
        <span className="sc-tool-subcard__title">
          {t('chat.message.toolCall.todo.title')}
        </span>
        <ToolTag>
          {t('chat.message.toolCall.todo.progress', {
            done: doneCount,
            total: items.length,
          })}
        </ToolTag>
      </div>
      {items.length === 0 && (
        <span className="sc-tool-subcard__empty">
          {t('chat.message.toolCall.todo.empty')}
        </span>
      )}
      <div className="sc-tool-stack sc-tool-todo-list">
        {items.map((item, index) => {
          const completed = item.status === 'completed';
          const inProgress = item.status === 'in_progress';
          return (
            <div
              key={item.id || `${item.content}-${index}`}
              className={`sc-tool-todo-item${completed ? ' is-done' : ''}`}
            >
              {completed ? (
                <CheckCircle2 size={13} className="sc-tool-todo-item__icon is-success" />
              ) : inProgress ? (
                <CircleDot size={13} className="sc-tool-todo-item__icon is-processing" />
              ) : (
                <Circle size={13} className="sc-tool-todo-item__icon" />
              )}
              <span className="sc-tool-todo-item__text">{item.content}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function WebFetchToolCard({ tool }: { tool: ToolCallInfo }) {
  const { t } = useTranslation('chat');

  let requestedUrl = '';
  try {
    requestedUrl = (JSON.parse(tool.args || '{}') as { url?: string }).url || '';
  } catch {
    requestedUrl = '';
  }
  let fetched: {
    url?: string;
    status?: number;
    content_type?: string;
    truncated?: boolean;
  } = {};
  try {
    fetched = JSON.parse(tool.result || '{}') as typeof fetched;
  } catch {
    fetched = {};
  }
  const displayUrl = fetched.url || requestedUrl;

  return (
    <div className="sc-tool-stack sc-tool-subcard" data-pt-agent-tool="web-fetch">
      <div className="sc-tool-row sc-tool-subcard__head">
        <Globe size={13} className="sc-tool-subcard__icon" />
        <span className="sc-tool-subcard__title">
          {t('chat.message.toolCall.webFetch.title')}
        </span>
        {fetched.status ? (
          <ToolTag tone="success">
            {t('chat.message.toolCall.webFetch.status', { status: fetched.status })}
          </ToolTag>
        ) : null}
      </div>
      {displayUrl && (
        <a
          className="sc-tool-link"
          href={displayUrl}
          rel="noreferrer"
          onClick={event => {
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            event.preventDefault(); event.stopPropagation();
            void openAgentBrowserLocation(displayUrl);
          }}
          data-pt-tool-open-url={displayUrl}
        >
          {displayUrl}
        </a>
      )}
      {fetched.truncated && (
        <span className="sc-tool-subcard__empty">
          {t('chat.message.toolCall.webFetch.truncated')}
        </span>
      )}
    </div>
  );
}

function parseToolJSON(raw: string | undefined): Record<string, unknown> | undefined {
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object'
      ? (parsed as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function clientToolOutput(raw: string | undefined): Record<string, unknown> | undefined {
  const envelope = parseToolJSON(raw);
  if (envelope && typeof envelope.output === 'object' && envelope.output !== null) {
    return envelope.output as Record<string, unknown>;
  }
  return envelope;
}

// Renders the device-worker unified diff with add/del/hunk line tones driven
// by the north-star CSS tokens; line classification is identical to the
// task-workbench contract and keeps the data-pt-tool-diff e2e selector.
function DiffLines({ diff }: { diff: string }) {
  return (
    <pre className="sc-tool-diff" data-pt-tool-diff>
      {diff.split('\n').map((line, index) => {
        const isAdd = line.startsWith('+') && !line.startsWith('+++');
        const isDel = line.startsWith('-') && !line.startsWith('---');
        const isHunk = line.startsWith('@@');
        const toneClass = isAdd
          ? 'sc-tool-diff__line--add'
          : isDel
            ? 'sc-tool-diff__line--del'
            : isHunk
              ? 'sc-tool-diff__line--hunk'
              : undefined;
        return (
          <div key={`${index}-${line.slice(0, 16)}`} className={toneClass}>
            {line || ' '}
          </div>
        );
      })}
    </pre>
  );
}

function WorkspaceFileCard({ tool }: { tool: ToolCallInfo }) {
  const { t } = useTranslation('chat');
  const args = parseToolJSON(tool.args);
  const output = clientToolOutput(tool.result);
  const isEdit = tool.name === 'local_file_edit';
  const path = asString(args?.path) || asString(output?.path);
  // TW-D4: prefer the diff generated by the device worker from real
  // before/after bytes; only fall back to argument text when a legacy
  // result carries no diff.
  const artifact = Array.isArray(output?.artifacts)
    ? (output!.artifacts as unknown[])[0]
    : undefined;
  const artifactObj = artifact && typeof artifact === 'object'
    ? (artifact as Record<string, unknown>)
    : undefined;
  const realDiff =
    asString(output?.unified_diff) || asString(artifactObj?.unified_diff);
  const diffTruncated =
    output?.diff_truncated === true || artifactObj?.diff_truncated === true;
  const changeType =
    asString(output?.change_type) || asString(artifactObj?.change_type);
  const beforeSHA =
    asString(output?.before_hash) || asString(artifactObj?.before_sha256);
  const afterSHA = asString(output?.after_hash) || asString(artifactObj?.sha256);
  const oldText = asString(args?.old_string);
  const newText = asString(args?.new_string);
  const writeContent = asString(args?.content);

  return (
    <div className="sc-tool-stack sc-tool-subcard" data-pt-agent-tool="workspace-file">
      <div className="sc-tool-row sc-tool-subcard__head">
        {isEdit ? (
          <FilePenLine size={13} className="sc-tool-subcard__icon" />
        ) : (
          <FilePlus2 size={13} className="sc-tool-subcard__icon" />
        )}
        <span className="sc-tool-subcard__title">
          {t(
            isEdit
              ? 'chat.message.toolCall.workspace.edit'
              : 'chat.message.toolCall.workspace.write',
          )}
        </span>
        <span className="sc-tool-subcard__path">{path}</span>
        {changeType && (
          <ToolTag data-pt-tool-change-type={changeType}>
            {t(`chat.message.toolCall.workspace.changeType.${changeType}`, changeType)}
          </ToolTag>
        )}
      </div>
      {realDiff ? (
        <>
          <DiffLines diff={realDiff} />
          {diffTruncated && (
            <span className="sc-tool-warn" data-pt-tool-diff-truncated>
              {t('chat.message.toolCall.workspace.diffTruncated')}
            </span>
          )}
        </>
      ) : (
        <>
          {isEdit && oldText && (
            <pre className="sc-tool-pre sc-tool-pre--danger">{oldText}</pre>
          )}
          {(isEdit ? newText : writeContent) && (
            <pre className="sc-tool-pre sc-tool-pre--success">
              {isEdit ? newText : writeContent}
            </pre>
          )}
        </>
      )}
      {(beforeSHA || afterSHA) && (
        <div className="sc-tool-meta" data-pt-tool-digests>
          {beforeSHA && (
            <span title={beforeSHA}>
              {t('chat.message.toolCall.workspace.beforeDigest')}: {beforeSHA.slice(0, 12)}
            </span>
          )}
          {afterSHA && (
            <span title={afterSHA}>
              {t('chat.message.toolCall.workspace.afterDigest')}: {afterSHA.slice(0, 12)}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

function WorkspaceShellCard({ tool }: { tool: ToolCallInfo }) {
  const { t } = useTranslation('chat');
  const args = parseToolJSON(tool.args);
  const command = asString(args?.command);
  const argList = Array.isArray(args?.args)
    ? (args!.args as unknown[]).map((value) => asString(value)).filter(Boolean)
    : [];
  const output = clientToolOutput(tool.result);
  const exitCode =
    output && (typeof output.exit_code === 'number' ? output.exit_code : undefined);
  const cwd = asString(output?.cwd);
  const durationMs = typeof output?.duration_ms === 'number' ? output.duration_ms : undefined;
  const timedOut = output?.timed_out === true;
  const failureReason = asString(output?.failure_reason);
  const stdoutTruncated = output?.stdout_truncated === true;
  const stderrTruncated = output?.stderr_truncated === true;

  return (
    <div className="sc-tool-stack sc-tool-subcard" data-pt-agent-tool="workspace-shell">
      <div className="sc-tool-row sc-tool-subcard__head">
        <TerminalSquare size={13} className="sc-tool-subcard__icon" />
        <span className="sc-tool-subcard__title">
          {t(isWorkspaceSearch(tool) ? 'chat.message.toolCall.workspace.search' : 'chat.message.toolCall.workspace.shell')}
        </span>
        <code className="sc-tool-code">{[command, ...argList].join(' ')}</code>
        {typeof exitCode === 'number' && (
          <ToolTag tone={exitCode === 0 ? 'success' : 'error'} data-pt-tool-exit-code={exitCode}>
            {t('chat.message.toolCall.workspace.exit', { code: exitCode })}
          </ToolTag>
        )}
        {typeof durationMs === 'number' && (
          <span className="sc-tool-meta" data-pt-tool-duration>
            {t('chat.message.toolCall.workspace.duration', { ms: durationMs })}
          </span>
        )}
        {(timedOut || failureReason) && (
          <span
            className="sc-tool-warn"
            data-pt-tool-failure-reason={failureReason || 'timed_out'}
          >
            {timedOut
              ? t('chat.message.toolCall.workspace.timedOut')
              : failureReason}
          </span>
        )}
      </div>
      {cwd && (
        <div className="sc-tool-meta" data-pt-tool-cwd title={cwd}>
          {t('chat.message.toolCall.workspace.cwd')}: {cwd}
        </div>
      )}
      {typeof output?.stdout === 'string' && output.stdout && (
        <>
          <pre className="sc-tool-pre sc-tool-pre--tall" data-pt-tool-stdout>
            {output.stdout}
          </pre>
          {stdoutTruncated && (
            <span className="sc-tool-warn" data-pt-tool-stdout-truncated>
              {t('chat.message.toolCall.workspace.stdoutTruncated', {
                bytes: String(output.stdout_total_bytes ?? ''),
              })}
            </span>
          )}
        </>
      )}
      {typeof output?.stderr === 'string' && output.stderr && (
        <>
          <pre className="sc-tool-pre sc-tool-pre--danger" data-pt-tool-stderr>
            {output.stderr}
          </pre>
          {stderrTruncated && (
            <span className="sc-tool-warn">
              {t('chat.message.toolCall.workspace.stderrTruncated', {
                bytes: String(output.stderr_total_bytes ?? ''),
              })}
            </span>
          )}
        </>
      )}
    </div>
  );
}

// --- Delegation helpers ---

function delegationStatusTone(status: DelegationTaskInfo['status']): ToolTagTone {
  if (status === 'completed') return 'success';
  if (status === 'failed') return 'error';
  if (status === 'timeout') return 'warning';
  if (status === 'running') return 'processing';
  return 'neutral';
}

export function DelegationResultsBlock({ results, messageId, toolCallId }: {
  results: DelegationTaskInfo[]; messageId?: string; toolCallId?: string;
}) {
  const { t } = useTranslation('chat');

  return (
    <div className="sc-tool-stack sc-tool-subcard">
      <div className="sc-tool-row sc-tool-subcard__head">
        <Workflow size={13} className="sc-tool-subcard__icon" />
        <span className="sc-tool-subcard__title">
          {t('chat.message.delegation.title')}
        </span>
        <ToolTag>{t('chat.message.delegation.summary', { count: results.length })}</ToolTag>
      </div>
      <div className="sc-tool-stack">
        {results.map((result) => (
          <div key={result.taskId} className="sc-tool-delegation">
            <div className="sc-tool-row sc-tool-delegation__head">
              <span className="sc-tool-delegation__desc">{result.taskDescription}</span>
              <ToolTag tone={delegationStatusTone(result.status)}>
                {t(`chat.message.delegation.status.${result.status}`)}
              </ToolTag>
              {messageId && toolCallId && <Button actionId={`delegation.open.${toolCallId}.${result.taskId}`}
                label={t('chat.message.delegation.open')} density="compact" emphasis="quiet"
                availability={!result.childConversationId ? { kind: 'disabled',
                  reason: t('chat.message.delegation.unavailable') } : undefined}
                data-pt-agent-delegation-open={result.taskId}
                onActivate={(event) => {
                  event.stopPropagation();
                  usePortalStore.getState().openDelegatedExecution(messageId, toolCallId, result.taskId);
                }} />}
            </div>
            {result.childToolset.length > 0 && (
              <div className="sc-tool-delegation__meta">
                {t('chat.message.delegation.tools', { tools: result.childToolset.join(', ') })}
              </div>
            )}
            <div className="sc-tool-delegation__meta">
              {t('chat.message.delegation.iterations', { count: result.toolIterations })}
            </div>
            {result.resultSummary && (
              <pre
                className={`sc-tool-pre${result.status === 'failed' ? ' sc-tool-pre--danger' : ''}`}
              >
                {result.resultSummary}
              </pre>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

// --- Single tool call row ---

export function ToolCallItem({
  tool: sourceTool,
  messageId,
  turnId,
  onRequestAgain,
  groupOpen = true,
  single = false,
  motionActive = false,
}: {
  tool: ToolCallInfo;
  messageId?: string;
  turnId?: string;
  onRequestAgain?: () => Promise<void>;
  groupOpen?: boolean;
  single?: boolean;
  motionActive?: boolean;
}) {
  const [submittingDecision, setSubmittingDecision] = useState(false);
  const [reconnectingExecutor, setReconnectingExecutor] = useState(false);
  const [requestingAgain, setRequestingAgain] = useState(false);
  const { t, i18n } = useTranslation(['chat', 'agent']);
  const projection = useSyncExternalStore(
    toolRuntime.subscribe,
    () => toolRuntime.getProjection(sourceTool.id),
    () => undefined,
  );
  const projectedTool = useMemo(
    () => resolveToolCallProjection(sourceTool, projection),
    [sourceTool, projection],
  );
  // An exiting group owns the whole contraction. Keep its rows in their last
  // visible form until the group has finished closing.
  const [lastVisibleTool, setLastVisibleTool] = useState(projectedTool);
  if (groupOpen && lastVisibleTool !== projectedTool) setLastVisibleTool(projectedTool);
  const tool = groupOpen ? projectedTool : lastVisibleTool;
  const failed = isFailedTool(tool);
  // Open a newly failed receipt once, then retain the user's disclosure choice.
  const [previousFailed, setPreviousFailed] = useState(failed);
  const [expanded, setExpanded] = useState(
    sourceTool.name === 'local_shell_exec'
      || failed,
  );
  if (failed !== previousFailed) {
    setPreviousFailed(failed);
    if (failed) setExpanded(true);
  }
  const workspacePresentation = readWorkspaceToolPresentation(tool);
  const workspaceSummary = workspaceToolSummary(tool);
  const fileChanges = readToolFileChanges(tool);
  const fileLocations = readToolFileLocations(tool);
  const live = useRef(false);
  if (motionActive) live.current = true;
  const running = motionActive && tool.pending && (tool.status === 'pending' || tool.status === 'approved');
  const resultContents = readToolResultContents(tool.result, tool.name, tool.id);
  const contentResourceIds = resultContents?.items.flatMap(
    (item) => item.content.case === 'resource' ? [item.content.value.artifactId] : [],
  );
  const approvalRequired = tool.status === 'approval_required' && !!tool.approvalId;
  const executorUnavailable =
    approvalRequired
    && tool.error === 'agent.errors.executorUnavailable';
  const canSubmitDecision = approvalRequired &&
    tool.decisionRevision !== undefined &&
    !submittingDecision;
  const canApprove = canSubmitDecision && !executorUnavailable;
  // Flag-gated v2 numbered intervention surface. Default off; when enabled it
  // replaces the legacy approve/continue buttons for actionable approvals.
  const useV2Intervention =
    approvalRequired && tool.name !== 'ask_user' && isToolPermissionV2Enabled();
  const approvalDenied =
    tool.status === 'denied'
    && tool.error === 'agent.errors.toolApprovalDenied';
  const approvalExpired =
    tool.status === 'expired'
    && tool.error === 'agent.errors.toolApprovalExpired';
  const unknownSideEffect = tool.status === 'unknown_side_effect';
  const visibleExpanded =
    expanded
    || approvalRequired
    || approvalDenied
    || approvalExpired
    || unknownSideEffect;
  const disclosureLocked = approvalRequired || approvalDenied || approvalExpired || unknownSideEffect;
  const manifest = useAgentCapabilityStore((state) => {
    if (!tool.manifestId || !tool.manifestVersion) return undefined;
    return state.manifests.find(
      (item) =>
        item.capabilityId === tool.manifestId
        && item.version === tool.manifestVersion,
    );
  });
  const manifestName = manifest?.displayMetadata?.name;
  const toolDisplayName = manifestName === manifest?.sourceInstanceId
    && tool.name !== manifest?.sourceInstanceId
    ? tool.name
    : manifestName || tool.name;
  const target =
    tool.targetDeviceId
    || tool.serverName
    || manifest?.sourceInstanceId
    || '';
  const expiresAt = tool.expiresAt
    ? new Date(tool.expiresAt)
    : undefined;
  const expiresAtLabel =
    expiresAt && !Number.isNaN(expiresAt.getTime())
      ? new Intl.DateTimeFormat(i18n.language, {
          dateStyle: 'medium',
          timeStyle: 'short',
        }).format(expiresAt)
      : '';
  const executionFailure = readToolExecutionFailure(tool.result, tool.name, tool.id);
  const toolErrorMessage = executionFailure?.message || (tool.error
    ? (
        tool.error.startsWith('agent.')
          ? t(tool.error, { ns: 'agent' })
          : tool.error
      )
    : '');
  const status = tool.status || (tool.pending ? 'pending' : 'success');
  const executionProgress = readToolExecutionProgress(tool.executionProgress, tool.id);
  const outputProgress = executionProgress
    ? t('chat.message.toolCall.outputBytes', {
        stdout: executionProgress.stdoutTotalBytes.toLocaleString(i18n.language),
        stderr: executionProgress.stderrTotalBytes.toLocaleString(i18n.language),
      })
    : '';
  const statusColor = status === 'success' || status === 'approved'
    ? 'success'
    : status === 'error' || status === 'denied'
      ? 'error'
      : status === 'expired' || status === 'unknown_side_effect'
        ? 'warning'
      : status === 'cancelled'
        ? 'default'
        : status === 'approval_required'
          ? 'warning'
          : 'processing';

  const delegationResults = tool.name === 'delegate_task' && tool.result
    ? parseDelegationResults(tool.result) : tool.delegationResults ?? [];
  const copy = toolCallLabels(i18n.language);
  const schedulePreview = tool.name.startsWith('scheduled_job_')
    ? scheduledToolPresentation(tool.args || '{}', i18n.language, tool.name) : null;
  const technicalRows: { label: string; value: string }[] = [];
  const technical = (label: string, value: string | undefined) => {
    if (value) technicalRows.push({ label: t(`chat.message.toolCall.${label}`), value });
  };
  technical('capability', tool.manifestId ? `${tool.manifestId} @ ${tool.manifestVersion || '?'}` : undefined);
  technical('target', target);
  technical('authority', tool.executionOwner === undefined ? undefined
    : t(`chat.message.toolCall.executionOwner.${executionOwnerLocaleKey(tool.executionOwner)}`));
  technical('risk', manifest?.riskClass);
  technical('policy', tool.approvalPolicy ? t(`chat.message.toolCall.policy.${policyLocaleKey(tool.approvalPolicy)}`) : undefined);
  technical('decision', tool.decisionId ? `${tool.decisionId} · r${tool.decisionRevision ?? 0}` : undefined);
  technical('readiness', tool.readinessSnapshotId);
  technical('source', tool.source);
  const actions: ToolCallAction[] = [];
  const decisionReason = !canSubmitDecision ? submittingDecision ? copy.pending : copy.unavailable : undefined;
  const decide = (approved: boolean) => {
    setExpanded(true);
    setSubmittingDecision(true);
    void (approved ? submitAgentToolDecision(tool.id, true) : continueAgentWithoutTool(tool.id))
      .catch((error: unknown) => logToolDecisionFailure(tool.id, error))
      .finally(() => setSubmittingDecision(false));
  };
  if (approvalRequired && tool.name !== 'ask_user') actions.push(
    { kind: 'approve', label: t('chat.message.toolCall.approve'), busy: submittingDecision,
      disabledReason: !canApprove ? executorUnavailable ? t('agent.errors.executorUnavailable', { ns: 'agent' }) : decisionReason : undefined,
      activate: () => decide(true) },
    { kind: 'continue-without-tool', label: t('agent.recovery.continueWithoutTool', { ns: 'agent' }),
      busy: submittingDecision, disabledReason: decisionReason, activate: () => decide(false) },
  );
  if (executorUnavailable) actions.push({
    kind: 'reconnect-executor', label: t('agent.recovery.reconnectExecutor', { ns: 'agent' }),
    busy: reconnectingExecutor, activate: () => {
      setReconnectingExecutor(true);
      void reconnectAgentToolExecutor(tool.id)
        .catch((error: unknown) => logToolRecoveryFailure(tool.id, error))
        .finally(() => setReconnectingExecutor(false));
    },
  });
  if (approvalExpired && onRequestAgain) actions.push({
    kind: 'request-again', label: t('agent.recovery.requestAgain', { ns: 'agent' }),
    busy: requestingAgain, activate: () => {
      setRequestingAgain(true);
      void onRequestAgain().catch((error: unknown) => logToolRecoveryFailure(tool.id, error))
        .finally(() => setRequestingAgain(false));
    },
  });

  return (
    <ToolCallPresentation
      model={{
        id: tool.id, name: tool.name, turnId, messageId, single,
        receiptId: tool.decisionId && !tool.pending && !approvalRequired ? tool.id : undefined,
        title: fileChanges
          ? t(`chat.message.toolCall.workspace.${tool.name === 'local_file_write' ? 'write' : 'edit'}`)
          : tool.name === 'ask_user' ? t('chat.clarification.title') : toolDisplayName,
        path: fileChanges?.path, progressSummary: outputProgress,
        summary: outputProgress ? undefined : workspaceSummary || tool.args,
        changes: fileChanges ? { added: fileChanges.added, removed: fileChanges.deleted } : undefined,
        running: !!running, pending: !!tool.pending && !approvalRequired, animateNumbers: live.current,
        status, statusLabel: t(`chat.message.toolCall.status.${status}`),
        statusTone: statusColor === 'error' ? 'danger' : statusColor === 'warning' ? 'warning' : 'muted',
        question: tool.name === 'ask_user', approvalContext: tool.approvalContext,
        contextLabel: copy.context, expiresAtLabel, expiresLabel: t('chat.message.toolCall.expiresAt'),
        technicalDetailsLabel: t('chat.message.toolCall.technicalDetails'), technicalRows,
        actorLabel: tool.approvalActor ? t(`chat.message.toolCall.${tool.status === 'denied' ? 'deniedBy' : 'approvedBy'}`,
          { actor: tool.approvalActor }) : undefined,
        error: toolErrorMessage ? { code: tool.error, text: toolErrorMessage,
          hint: executionFailure?.recoveryHint } : undefined,
      }}
      open={visibleExpanded}
      onOpenChange={setExpanded}
      onTitleActivate={fileChanges ? () => {
        if (fileLocations.length === 1) void openToolFileLocation(tool.id, fileLocations[0]);
        else setExpanded(!visibleExpanded);
      } : undefined}
      locked={disclosureLocked}
      actions={useV2Intervention ? [] : actions}
      content={<>
          {useV2Intervention && <ToolInterventionBlock key={`intervention-${tool.id}`} tool={tool} />}
          {schedulePreview && <ScheduledWakeDetails {...schedulePreview} />}
          {fileLocations.length > 1 && <div className="sc-tool-stack">
            {fileLocations.map(path => <Button key={path} actionId={`tool.workspace.open.${tool.id}.${path}`}
              emphasis="quiet" density="compact" contentAlign="start" fullWidth
              label={path} data-pt-tool-open-location={path}
              onActivate={() => { void openToolFileLocation(tool.id, path); }} />)}
          </div>}
          {tool.name === 'ask_user' && <ClarificationQuestion key={tool.id} tool={tool} />}
          {(tool.name === 'todo_write' || tool.name === 'todo_update') && (
            <TodoToolCard key={tool.id} tool={tool} />
          )}
          {tool.name === 'web_fetch' && <WebFetchToolCard key={tool.id} tool={tool} />}
          {workspacePresentation && <WorkspaceToolReadCard key={tool.id} tool={tool} presentation={workspacePresentation} />}
          {(tool.name === 'local_file_write' || tool.name === 'local_file_edit') && (
            <WorkspaceFileCard key={tool.id} tool={tool} />
          )}
          {tool.name === 'local_shell_exec' && (
            <WorkspaceShellCard key={tool.id} tool={tool} />
          )}
          {tool.args && !schedulePreview && !workspacePresentation && tool.name !== 'ask_user' && tool.name !== 'todo_write' &&
            tool.name !== 'todo_update' && tool.name !== 'web_fetch' &&
            tool.name !== 'local_file_write' && tool.name !== 'local_file_edit' && tool.name !== 'local_file_patch' &&
            tool.name !== 'local_shell_exec' && (
            <div className="sc-tool-block">
              <div className="sc-tool-block__label">{t('chat.message.toolCall.arguments')}</div>
              <pre className="sc-tool-pre sc-tool-pre--tall">{tool.args}</pre>
            </div>
          )}
      </>}
      result={<>
          {delegationResults.length > 0 && (
            <DelegationResultsBlock results={delegationResults} messageId={messageId} toolCallId={tool.id} />
          )}
          {tool.result && !workspacePresentation && !resultContents && tool.name !== 'ask_user' && tool.name !== 'todo_write' &&
            tool.name !== 'todo_update' && tool.name !== 'web_fetch' &&
            tool.name !== 'local_file_write' && tool.name !== 'local_file_edit' && tool.name !== 'local_file_patch' &&
            tool.name !== 'local_shell_exec' && (
            <div className="sc-tool-block">
              <div className="sc-tool-block__label">{t('chat.message.toolCall.result')}</div>
              <pre className="sc-tool-pre">{tool.result}</pre>
            </div>
          )}
          {resultContents && turnId && (
            <ToolResultContentsView contents={resultContents} turnId={turnId} toolCallId={tool.id} />
          )}
          <TurnArtifactBar turnId={turnId} toolCallId={tool.id} kind="all" placement="tool" excludeArtifactIds={contentResourceIds} />
      </>}
    />
  );
}

// --- Collapsed tool calls block ---

function isFailedTool(tool: ToolCallInfo): boolean {
  return tool.status === 'error' || tool.status === 'cancelled'
    || tool.status === 'denied' || tool.status === 'expired';
}

function hasActionableToolState(
  toolCalls: readonly ToolCallInfo[],
): boolean {
  return toolCalls.some((toolCall) => {
    const status = toolCall.status;
    const error = toolCall.error;
    return (
      status === 'approval_required'
      && Boolean(toolCall.approvalId)
    ) || (
      status === 'denied'
      && error === 'agent.errors.toolApprovalDenied'
    ) || (
      status === 'expired'
      && error === 'agent.errors.toolApprovalExpired'
    ) || (
      status === 'unknown_side_effect'
    );
  });
}

export function ToolCallsBlock({
  toolCalls,
  messageId,
  turnId,
  onRequestAgain,
  motionActive = false,
}: {
  toolCalls: ToolCallInfo[];
  messageId?: string;
  turnId?: string;
  onRequestAgain?: () => Promise<void>;
  motionActive?: boolean;
}) {
  const projections = useSyncExternalStore(
    toolRuntime.subscribe,
    toolRuntime.getSnapshot,
    toolRuntime.getSnapshot,
  );
  const projectedToolCalls = toolCalls.map((toolCall) =>
    resolveToolCallProjection(toolCall, projections[toolCall.id]));
  const actionableToolState = hasActionableToolState(projectedToolCalls);
  // Fenced file/command tools carry auditable change facts; keep the group
  // expanded by default so diffs, digests and exit codes stay reviewable.
  const includesWorkspaceTool = toolCalls.some((toolCall) =>
    toolCall.name === 'local_file_write'
      || toolCall.name === 'local_file_edit'
      || toolCall.name === 'local_file_patch'
      || toolCall.name === 'local_shell_exec');
  const failedIds = projectedToolCalls.filter(isFailedTool).map((tool) => tool.id);
  const [previousFailedIds, setPreviousFailedIds] = useState(failedIds);
  const [expanded, setExpanded] = useState(includesWorkspaceTool || failedIds.length > 0);
  if (failedIds.length !== previousFailedIds.length
    || failedIds.some((id, index) => id !== previousFailedIds[index])) {
    setPreviousFailedIds(failedIds);
    if (failedIds.some((id) => !previousFailedIds.includes(id))) setExpanded(true);
  }
  const { t } = useTranslation('chat');
  const pendingCount = projectedToolCalls.filter((toolCall) =>
    toolCall.pending).length;
  const doneCount = projectedToolCalls.length - pendingCount;
  const disclosureLocked = actionableToolState || pendingCount > 0;
  const visibleExpanded =
    expanded || actionableToolState || pendingCount > 0;

  const summary = pendingCount > 0
    ? t('chat.message.toolCall.using', { count: toolCalls.length })
    : t('chat.message.toolCall.used', { count: doneCount });
  const triggerProps = {
    'data-pt-agent-tool-call-group-toggle': '',
    'aria-disabled': disclosureLocked || undefined,
    title: actionableToolState
      ? t(`chat.message.toolCall.status.${projectedToolCalls.find((tool) => hasActionableToolState([tool]))?.status}`)
      : disclosureLocked ? summary : undefined,
  };
  const singleTool = toolCalls.length === 1 ? toolCalls[0] : undefined;

  return (
    <div
      className="sc-tool-card"
      data-pt-agent-tool-call-group={turnId}
      data-pt-agent-tool-call-total={toolCalls.length}
      data-pt-agent-tool-call-pending={pendingCount}
    >
      {singleTool ? (
        <ToolCallItem
          tool={singleTool}
          messageId={messageId}
          turnId={turnId}
          onRequestAgain={onRequestAgain}
          single
          motionActive={motionActive}
        />
      ) : <Collapsible
        density="compact"
        appearance="inline"
        motion="height"
        keepMounted={false}
        open={visibleExpanded}
        onOpenChange={setExpanded}
        triggerProps={triggerProps}
        title={<span className="sc-tool-item__heading">
          <Text shimmer={motionActive && !actionableToolState && pendingCount > 0}>{summary}</Text>
          <span className="sc-tool-card__progress-slot" aria-hidden="true">
            {pendingCount > 0 && <Loader2 size={12} className="sc-tool-card__spinner is-spinning" />}
          </span>
        </span>}
      >
        <div className="sc-tool-card__items">
          {toolCalls.map((tc) => (
            <ToolCallItem
              key={tc.id}
              tool={tc}
              messageId={messageId}
              turnId={turnId}
              onRequestAgain={onRequestAgain}
              groupOpen={visibleExpanded}
              motionActive={motionActive}
            />
          ))}
        </div>
      </Collapsible>}
    </div>
  );
}
