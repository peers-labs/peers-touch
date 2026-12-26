import {
  matchesBlacklist,
  type AgentInterventionDecision,
  type DiffStat,
  type GrantScope,
  type InterventionRequest,
  type PermissionMode,
} from '@peers-touch/ui-composite/agent-intervention';
import { ToolExecutionOwner } from '../../gen/proto/domain/agent/agent_pb';
import type { ToolCallInfo } from '../../store/chat';

/**
 * Feature gate for the v2 numbered intervention surface inside the real
 * ToolCallCard. Defaults OFF so production behavior is unchanged until the
 * scope/grant vertical (P5) is wired end-to-end. Operators can enable it in a
 * dev build via localStorage `pt:tool-permission-v2=1`.
 */
const FLAG_KEY = 'pt:tool-permission-v2';

export function isToolPermissionV2Enabled(storage?: Storage | null): boolean {
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined);
    return store?.getItem(FLAG_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * Scopes whose persistence semantics are verified in the live desktop path,
 * keyed by tool family. SESSION grants bind to the approving conversation.
 * File calls additionally offer folder-level WORKSPACE: Station binds the
 * shared permission_grant_id folder identity and covers every file tool/target
 * under it. Shell WORKSPACE is intentionally withheld here: shell grants keep
 * the exact argv fingerprint, so a "whole folder" wording would be misleading.
 */
const PERSISTED_SCOPES_BY_FAMILY: Record<
  InterventionRequest['family'],
  readonly GrantScope[]
> = {
  file: ['SESSION', 'WORKSPACE'],
  shell: ['SESSION'],
};

/**
 * Model-supplied edit arguments in priority order. `old_string`/`new_string`
 * are the canonical local_file_edit fields (see WorkspaceFileCard); the
 * `oldContent`/`newContent` aliases cover other connectors. Empty strings are
 * legitimate values (an insertion/deletion), so these readers do not trim.
 */
const OLD_CONTENT_KEYS = ['old_string', 'old_str', 'oldText', 'oldContent', 'old_content'] as const;
const NEW_CONTENT_KEYS = ['new_string', 'new_str', 'newText', 'newContent', 'new_content'] as const;
const WRITE_CONTENT_KEYS = ['content', 'newContent', 'new_content', 'new_string', 'newText', 'new_str'] as const;

function parseArgs(raw?: string): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/** First present string field, including an empty string. */
function stringField(args: Record<string, unknown>, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = args[key];
    if (typeof value === 'string') return value;
  }
  return undefined;
}

function firstNonEmptyString(args: Record<string, unknown>, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = args[key];
    if (typeof value === 'string' && value.length > 0) return value;
  }
  return undefined;
}

function splitBreadcrumb(path: string | undefined): string[] | undefined {
  if (!path) return undefined;
  const parts = path.split(/[/\\]+/).filter(Boolean);
  return parts.length > 1 ? parts : undefined;
}

function inferAdapter(source: string | undefined, toolName: string): InterventionRequest['adapter'] {
  const haystack = `${source ?? ''} ${toolName}`.toLowerCase();
  if (haystack.includes('trae')) return 'trae';
  if (haystack.includes('claude')) return 'claude';
  if (haystack.includes('codex')) return 'codex';
  if (haystack.includes('cursor')) return 'cursor';
  if (haystack.includes('opencode')) return 'opencode';
  return 'direct-model';
}

/**
 * Runtime owner is the authoritative execution signal: when the original CLI
 * executes the tool (NATIVE_AGENT) the card must show the CLI badge even if
 * `source` is generic. STATION/CLIENT_CAPABILITY are Peers-owned channels and
 * render the DM badge. UNSPECIFIED/unknown values fall back to source-based
 * inference and otherwise default to the conservative DM posture.
 */
function resolveRuntime(
  executionOwner: ToolCallInfo['executionOwner'],
  source: string | undefined,
  toolName: string,
): InterventionRequest['runtime'] {
  const owner = normalizeExecutionOwner(executionOwner);
  if (owner === 'native_agent') return 'EXTERNAL_CLI';
  if (owner === 'station' || owner === 'client_capability') return 'DIRECT_MODEL';
  return inferAdapter(source, toolName) === 'direct-model' ? 'DIRECT_MODEL' : 'EXTERNAL_CLI';
}

function normalizeExecutionOwner(
  owner: ToolExecutionOwner | string | undefined | null,
): 'station' | 'client_capability' | 'native_agent' | undefined {
  if (owner === undefined || owner === null) return undefined;
  if (typeof owner === 'number') {
    if (owner === ToolExecutionOwner.STATION) return 'station';
    if (owner === ToolExecutionOwner.CLIENT_CAPABILITY) return 'client_capability';
    if (owner === ToolExecutionOwner.NATIVE_AGENT) return 'native_agent';
    return undefined;
  }
  if (typeof owner === 'string') {
    const normalized = owner
      .trim()
      .toLowerCase()
      .replace(/^tool_execution_owner_/, '')
      .replace(/^execution_owner_/, '');
    if (normalized === 'station') return 'station';
    if (normalized === 'client_capability' || normalized === 'client') return 'client_capability';
    if (normalized === 'native_agent' || normalized === 'native') return 'native_agent';
  }
  return undefined;
}

function countCodePoints(value: string): number {
  // Code points match the user-visible "characters" wording for non-ASCII.
  return [...value].length;
}

/**
 * Line-level LCS between the old and new snippet. This is a computed diff of
 * the replacement itself (not a file diff): the starting line in the target
 * file is unknown, so the hunk header intentionally carries no fabricated
 * `@@ -a,b +c,d @@` numbers. When the snippet pair is too large for the DP
 * table, fall back to a whole-block replacement, which stays truthful.
 */
function replacementDiff(oldText: string, newText: string): DiffStat {
  const oldLines = splitContentLines(oldText);
  const newLines = splitContentLines(newText);
  const cells = oldLines.length * newLines.length;
  const lines: DiffStat['hunks'][number]['lines'] =
    cells <= 200_000 ? lcsLines(oldLines, newLines) : blockReplacementLines(oldLines, newLines);
  let added = 0;
  let removed = 0;
  for (const line of lines) {
    if (line.type === 'add') added += 1;
    else if (line.type === 'del') removed += 1;
  }
  return { added, removed, hunks: [{ header: '', lines }] };
}

function splitContentLines(value: string): string[] {
  // An empty snippet means zero lines; "\n" is one blank line.
  if (value.length === 0) return [];
  const normalized = value.replace(/\r\n?/g, '\n');
  return (normalized.endsWith('\n') ? normalized.slice(0, -1) : normalized).split('\n');
}

function lcsLines(oldLines: string[], newLines: string[]): DiffStat['hunks'][number]['lines'] {
  const rows = oldLines.length;
  const cols = newLines.length;
  const table: number[][] = Array.from({ length: rows + 1 }, () => new Array<number>(cols + 1).fill(0));
  for (let i = rows - 1; i >= 0; i -= 1) {
    for (let j = cols - 1; j >= 0; j -= 1) {
      table[i][j] =
        oldLines[i] === newLines[j]
          ? table[i + 1][j + 1] + 1
          : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }
  const lines: DiffStat['hunks'][number]['lines'] = [];
  let i = 0;
  let j = 0;
  while (i < rows && j < cols) {
    if (oldLines[i] === newLines[j]) {
      lines.push({ type: 'ctx', text: oldLines[i] });
      i += 1;
      j += 1;
    } else if (table[i + 1][j] >= table[i][j + 1]) {
      lines.push({ type: 'del', text: oldLines[i] });
      i += 1;
    } else {
      lines.push({ type: 'add', text: newLines[j] });
      j += 1;
    }
  }
  while (i < rows) {
    lines.push({ type: 'del', text: oldLines[i] });
    i += 1;
  }
  while (j < cols) {
    lines.push({ type: 'add', text: newLines[j] });
    j += 1;
  }
  return lines;
}

function blockReplacementLines(
  oldLines: string[],
  newLines: string[],
): DiffStat['hunks'][number]['lines'] {
  return [
    ...oldLines.map((text) => ({ type: 'del' as const, text })),
    ...newLines.map((text) => ({ type: 'add' as const, text })),
  ];
}

/**
 * Parse a real unified diff (`@@` headers + +/−/space lines) emitted by patch
 * tools. Returns undefined when the payload is not a recognizable unified
 * diff so the caller can degrade to a plain preview without inventing hunks.
 */
function parseUnifiedDiff(patch: string): DiffStat | undefined {
  const rawLines = patch.replace(/\r\n?/g, '\n').split('\n');
  const hunks: DiffStat['hunks'] = [];
  let current: DiffStat['hunks'][number] | undefined;
  let added = 0;
  let removed = 0;
  for (const raw of rawLines) {
    if (raw.startsWith('@@')) {
      current = { header: raw.trim(), lines: [] };
      hunks.push(current);
      continue;
    }
    if (!current) continue;
    if (raw.startsWith('+++') || raw.startsWith('---')) continue;
    if (raw.startsWith('\\')) continue;
    if (raw.startsWith('+')) {
      current.lines.push({ type: 'add', text: raw.slice(1) });
      added += 1;
    } else if (raw.startsWith('-')) {
      current.lines.push({ type: 'del', text: raw.slice(1) });
      removed += 1;
    } else if (raw.startsWith(' ') || raw === '') {
      current.lines.push({ type: 'ctx', text: raw.startsWith(' ') ? raw.slice(1) : '' });
    }
  }
  if (hunks.length === 0 || hunks.every((hunk) => hunk.lines.length === 0)) return undefined;
  return { added, removed, hunks };
}

function previewLines(content: string): string[] | undefined {
  if (content.length === 0) return undefined;
  return splitContentLines(content);
}

/**
 * Explicit multi-match signals only. We cannot count matches of old_string
 * inside the target file at approval time (the file content is not part of the
 * call), so an inferred count from the snippet itself would be meaningless.
 */
function inferMatchCount(args: Record<string, unknown>): number | undefined {
  const numericKeys = [
    'matchCount',
    'match_count',
    'matchesCount',
    'matches_count',
    'occurrenceCount',
    'occurrence_count',
  ];
  for (const key of numericKeys) {
    const value = args[key];
    if (typeof value === 'number' && Number.isInteger(value) && value >= 0) return value;
  }
  const arrayKeys = ['matches', 'matchResults', 'occurrences'];
  for (const key of arrayKeys) {
    const value = args[key];
    if (Array.isArray(value)) return value.length;
  }
  return undefined;
}

function positiveNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value;
  if (typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value.trim())) {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
  }
  return undefined;
}

function parseDurationToSeconds(value: string): number | undefined {
  const match = /^(\d+(?:\.\d+)?)\s*(ms|s|m|h)?$/.exec(value.trim());
  if (!match) return undefined;
  const amount = Number(match[1]);
  if (!Number.isFinite(amount) || amount <= 0) return undefined;
  const unit = match[2] ?? 'ms';
  switch (unit) {
    case 'ms':
      return amount / 1000;
    case 's':
      return amount;
    case 'm':
      return amount * 60;
    case 'h':
      return amount * 3600;
    default:
      return undefined;
  }
}

/**
 * Timeout normalization to the composite's seconds field. Unit-suffixed
 * fields are authoritative: Peers shell/process tools contractually use
 * `timeout_ms`, while scheduled overrides use `timeout_sec`. A bare `timeout`
 * follows the agent-CLI convention (Claude Code / OpenCode pass milliseconds);
 * a duration string (`30s`, `5m`) is parsed explicitly.
 */
function resolveTimeoutSec(args: Record<string, unknown>): number | undefined {
  const milliseconds = positiveNumber(
    args.timeout_ms ?? args.timeoutMs ?? args.timeoutMillis ?? args.timeout_millis,
  );
  if (milliseconds !== undefined) return Math.max(1, Math.round(milliseconds / 1000));

  const seconds = positiveNumber(
    args.timeout_sec ?? args.timeoutSec ?? args.timeout_seconds ?? args.timeoutSeconds,
  );
  if (seconds !== undefined) return seconds;

  const bare = args.timeout;
  const bareNumber = positiveNumber(bare);
  if (bareNumber !== undefined) return Math.max(1, Math.round(bareNumber / 1000));
  if (typeof bare === 'string') {
    const parsed = parseDurationToSeconds(bare);
    if (parsed !== undefined) return Math.max(1, Math.round(parsed));
  }
  return undefined;
}

interface ContentProjection {
  charCount?: number;
  preview?: string[];
  diff?: DiffStat;
}

/**
 * Project edit/write arguments onto the composite's existing preview/diff
 * contract. Unknown shapes degrade to a plain preview; line numbers are never
 * fabricated for snippet replacements.
 */
function projectContent(args: Record<string, unknown>, body: InterventionRequest['body']): ContentProjection {
  const oldText = stringField(args, OLD_CONTENT_KEYS);
  const newText = stringField(args, NEW_CONTENT_KEYS);

  if (oldText !== undefined && newText !== undefined) {
    if (oldText.length === 0 && newText.length === 0) return {};
    const diff = replacementDiff(oldText, newText);
    return { charCount: countCodePoints(newText), diff };
  }

  const patch = asString(args.patch);
  if (patch !== undefined) {
    const parsed = parseUnifiedDiff(patch);
    if (parsed) return { diff: parsed };
    // Not a parseable unified diff: show the raw patch text, do not invent hunks.
    return { preview: previewLines(patch) };
  }

  const contentKeys = body === 'edit' ? [...NEW_CONTENT_KEYS, 'content'] : WRITE_CONTENT_KEYS;
  const content = firstNonEmptyString(args, contentKeys);
  if (content !== undefined) {
    return { charCount: countCodePoints(content), preview: previewLines(content) };
  }

  // Old text without a new side is not a complete edit; show it as a preview
  // rather than claiming a replacement diff we cannot compute.
  if (oldText !== undefined) {
    return { preview: previewLines(oldText) };
  }

  return {};
}

/**
 * Map a live desktop ToolCallInfo to the composite's normalized request.
 * This is a best-effort, defensive projection: malformed/unknown args never
 * throw and fall back to a generic file/read classification. The authoritative
 * boundary decision remains the Station/Rust kernel (P1/P3). Model-supplied
 * cwd/root fields are never treated as the workspace fence: ToolCallInfo does
 * not carry a host-known canonical root, so `root` stays empty and the
 * composite hides the root chip; out-of-root risk is only set when a trusted
 * structured field proves it (none is available on this surface yet).
 */
export function toolCallToInterventionRequest(
  tool: ToolCallInfo,
  options: { grantScopePersisted?: boolean } = {},
): InterventionRequest {
  const args = parseArgs(tool.args);
  const name = tool.name ?? '';
  const command = asString(args.command) ?? asString(args.cmd);
  const path =
    asString(args.path) ?? asString(args.file_path) ?? asString(args.filePath) ?? asString(args.filename);

  const isShell = name === 'local_shell_exec' || name.includes('shell') || Boolean(command);
  const isEdit =
    name.includes('edit') ||
    name.includes('patch') ||
    stringField(args, OLD_CONTENT_KEYS) !== undefined ||
    stringField(args, NEW_CONTENT_KEYS) !== undefined ||
    Boolean(args.patch);
  const isWrite =
    name.includes('write') ||
    Boolean(args.content) ||
    stringField(args, NEW_CONTENT_KEYS) !== undefined;
  const body: InterventionRequest['body'] = isShell
    ? 'shell'
    : isEdit
      ? 'edit'
      : isWrite
        ? 'write'
        : 'read';
  const family: InterventionRequest['family'] = isShell ? 'shell' : 'file';

  const adapter = inferAdapter(tool.source, name);
  const runtime = resolveRuntime(tool.executionOwner, tool.source, name);

  const grantScopePersisted = options.grantScopePersisted ?? true;
  const persistedScopes = grantScopePersisted ? PERSISTED_SCOPES_BY_FAMILY[family] : [];
  const scopeOptions: InterventionRequest['scopeOptions'] = ['ONCE', ...persistedScopes];

  const content = family === 'file' ? projectContent(args, body) : {};
  const matchCount = family === 'file' ? inferMatchCount(args) : undefined;
  const timeoutSec = family === 'shell' ? resolveTimeoutSec(args) : undefined;

  const request: InterventionRequest = {
    id: tool.id,
    batchId: '',
    ordinal: 0,
    capability: name,
    family,
    toolLabel: name,
    body,
    runtime,
    adapter,
    source: tool.source?.includes('mcp') ? 'mcp' : tool.source?.includes('cli') ? 'cli_builtin' : 'peers_capability',
    root: '',
    ...(path ? { path, breadcrumb: splitBreadcrumb(path) } : {}),
    ...(command ? { command } : {}),
    ...(content.charCount !== undefined ? { charCount: content.charCount } : {}),
    ...(content.preview ? { preview: content.preview } : {}),
    ...(content.diff ? { diff: content.diff } : {}),
    ...(matchCount !== undefined ? { matchCount } : {}),
    ...(timeoutSec !== undefined ? { timeoutSec } : {}),
    risk: 'normal',
    scopeOptions,
    // Remember is only offered when the scope can actually be persisted and
    // the call is not an absolute-boundary/blacklist action.
    rememberable: persistedScopes.length > 0,
  };

  const blacklistRule = matchesBlacklist(request);
  if (blacklistRule) {
    request.risk = 'blacklist';
    request.blacklistRule = blacklistRule;
    request.rememberable = false;
  }
  return request;
}

export interface InterventionApprovalIntent {
  approved: boolean;
  answer?: string;
  choice: AgentInterventionDecision['choice'];
}

/**
 * Translate a composite decision into the existing agent_submit_tool_decision
 * intent. Reject reason rides the supported `answer` field; allow-once is a
 * plain approval. A remember decision carries the mapper-supported grant scope.
 */
export function interventionDecisionToApproval(
  decision: AgentInterventionDecision,
): InterventionApprovalIntent {
  if (decision.choice === 'reject') {
    return { approved: false, answer: decision.reason || undefined, choice: 'reject' };
  }
  return { approved: true, choice: decision.choice };
}

/** Default mode for the flagged surface until a persisted mode store is wired. */
export const DEFAULT_INTERVENTION_MODE: PermissionMode = 'ask';
