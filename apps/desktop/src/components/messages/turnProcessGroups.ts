import type { ToolCallInfo, ToolCallStatus } from '../../store/chat';
import type { OrderedTurnReadingRow } from '../../store/streaming/orderedTurnReading';

/**
 * Pure projection for the compact Turn process timeline.
 *
 * The ordered reading stream is a flat event sequence (text / tool_call /
 * tool_result / external_activity). This module groups ADJACENT rows of the
 * same process category into ordered presentation blocks. It is intentionally
 * free of React and i18n so the grouping/collapse policy is unit-testable;
 * the component layer owns labels and keeps every original row node (with its
 * data-pt-agent-ordered-reading-* hooks) inside the group body.
 */

export type TurnProcessGroupCategory = 'reading' | 'files' | 'command' | 'activity';

// The source row union models tool_call/tool_result as one member whose kind is
// the 'tool_call' | 'tool_result' union, so Extract on a single literal kind
// would collapse to never; intersect to narrow the kind instead.
type TurnProcessToolRows = Extract<OrderedTurnReadingRow, { kind: 'tool_call' | 'tool_result' }>;
export type TurnProcessToolCallRow = TurnProcessToolRows & { kind: 'tool_call' };
export type TurnProcessToolResultRow = TurnProcessToolRows & { kind: 'tool_result' };

// The source tool member carries a union-valued kind, which does not narrow
// through a plain === check in this TS configuration; explicit guards keep the
// paired call/result row types precise.
function isToolCallRow(row: OrderedTurnReadingRow): row is TurnProcessToolCallRow {
  return row.kind === 'tool_call';
}

function isToolResultRow(row: OrderedTurnReadingRow): row is TurnProcessToolResultRow {
  return row.kind === 'tool_result';
}

/**
 * Statuses whose decision cards are owned by the outer TurnPresentation
 * intervention block. Process groups filter those cards out to avoid rendering
 * the same approval/denial twice; the row itself stays in the flat sequence.
 */
export const TURN_PROCESS_ACTIONABLE_STATUSES: readonly ToolCallStatus[] = [
  'approval_required',
  'denied',
  'expired',
  'unknown_side_effect',
];

const FAILED_TOOL_STATUSES: readonly ToolCallStatus[] = [
  'error',
  'cancelled',
  'denied',
  'expired',
  'unknown_side_effect',
];

const RUNNING_TOOL_STATUSES: readonly ToolCallStatus[] = ['queued', 'pending', 'approved'];

const FAILED_ACTIVITY_STATUSES = new Set(['failed', 'declined', 'cancelled']);

const FILE_TOOL_EXACT = new Set([
  'local_file_write',
  'local_file_edit',
  'local_file_patch',
]);

const COMMAND_TOOL_EXACT = new Set([
  'local_shell_exec',
  'local_shell_safe',
]);

const READ_TOOL_EXACT = new Set([
  'local_file_read',
  'local_workspace_list',
  'local_workspace_search',
  'web_fetch',
  'web_search',
  'read',
  'list',
  'glob',
  'grep',
  'search',
  'fetch',
  'find',
  'webfetch',
  'websearch',
]);

// File mutations require a file/workspace context so task tools such as
// todo_write are not misclassified as file changes.
const FILE_TOOL_PATTERN = /(?:^|[_-])(?:file|fs|workspace)[_-](?:write|edit|patch|create|delete|remove|rename|move|mkdir|touch)(?:[_-]|$)|(?:write|edit|patch|create|delete|remove|rename|move)[_-]?(?:file|path|dir|directory)(?:$|[_-])/;

const COMMAND_TOOL_PATTERN = /(?:shell|exec|execute|command|terminal|bash|zsh|powershell|cmd)(?:$|[_-])/;

const READ_TOOL_PATTERN = /(?:^|[_-])(?:read|list|ls|glob|grep|rg|search|find|fetch|cat|view|web)(?:$|[_-])/;

/** Classify a tool by its event/projection name using the opencode taxonomy. */
export function classifyTurnProcessToolName(toolName: string): TurnProcessGroupCategory {
  const name = toolName.trim().toLowerCase();
  if (!name) return 'activity';
  if (FILE_TOOL_EXACT.has(name) || FILE_TOOL_PATTERN.test(name)) return 'files';
  if (COMMAND_TOOL_EXACT.has(name) || COMMAND_TOOL_PATTERN.test(name)) return 'command';
  if (READ_TOOL_EXACT.has(name) || READ_TOOL_PATTERN.test(name)) return 'reading';
  return 'activity';
}

/** Native activity rows only join the command lane for real command executions. */
export function classifyExternalActivityKind(activityKind: string): TurnProcessGroupCategory {
  return activityKind.trim().toLowerCase() === 'command_execution' ? 'command' : 'activity';
}

export interface TurnProcessToolMember {
  callId: string;
  /** Event-truth tool name; the resolved projection may carry a display name. */
  toolName: string;
  tool?: ToolCallInfo;
  callRow?: TurnProcessToolCallRow;
  resultRow?: TurnProcessToolResultRow;
  /** All stream rows owned by this call, in original order. */
  rows: OrderedTurnReadingRow[];
  status?: ToolCallStatus;
  running: boolean;
  failed: boolean;
  approval: boolean;
  actionable: boolean;
}

export interface TurnProcessActivityMember {
  row: Extract<OrderedTurnReadingRow, { kind: 'external_activity' }>;
  running: boolean;
  failed: boolean;
}

export interface TurnProcessGroupCounts {
  tools: number;
  activities: number;
  succeeded: number;
  running: number;
  failed: number;
  approval: number;
}

export interface TurnProcessGroup {
  kind: 'group';
  /** Stable React key derived from category and the first row sequence. */
  id: string;
  category: TurnProcessGroupCategory;
  /** Sequence of the first row in the run; keeps group ordering stable. */
  sequence: number;
  /** Every original row in the run, in stream order. */
  rows: OrderedTurnReadingRow[];
  toolMembers: TurnProcessToolMember[];
  activityMembers: TurnProcessActivityMember[];
  /** Distinct tool names in first-seen order, for neutral header rendering. */
  toolNames: string[];
  counts: TurnProcessGroupCounts;
  /** Failure/approval attention forces the group body open. */
  forceExpanded: boolean;
  /** Read/search runs start folded; the component owns the user override. */
  defaultCollapsed: boolean;
}

export interface TurnProcessTextBlock {
  kind: 'text';
  id: string;
  row: Extract<OrderedTurnReadingRow, { kind: 'text' }>;
}

export type TurnProcessBlock = TurnProcessTextBlock | TurnProcessGroup;

export interface GroupTurnProcessRowsInput {
  rows: readonly OrderedTurnReadingRow[];
  /** Resolved projections (ReturnType<typeof resolveToolCallProjection>). */
  tools?: readonly ToolCallInfo[];
  /** Override the actionable status set; defaults to the Turn reader contract. */
  actionableStatuses?: readonly ToolCallStatus[];
}

interface GroupBuilder {
  category: TurnProcessGroupCategory;
  sequence: number;
  rows: OrderedTurnReadingRow[];
  toolMembers: Map<string, TurnProcessToolMember>;
  activityMembers: TurnProcessActivityMember[];
}

function toolState(tool: ToolCallInfo | undefined) {
  const status = tool?.status;
  return {
    status,
    running: status ? RUNNING_TOOL_STATUSES.includes(status) : Boolean(tool?.pending),
    failed: status ? FAILED_TOOL_STATUSES.includes(status) : false,
    approval: status === 'approval_required',
  };
}

function buildGroup(builder: GroupBuilder): TurnProcessGroup {
  const toolMembers = [...builder.toolMembers.values()];
  const activityMembers = builder.activityMembers;
  const counts: TurnProcessGroupCounts = {
    tools: toolMembers.length,
    activities: activityMembers.length,
    succeeded: toolMembers.filter(member => member.status === 'success').length,
    running: toolMembers.filter(member => member.running).length
      + activityMembers.filter(member => member.running).length,
    failed: toolMembers.filter(member => member.failed).length
      + activityMembers.filter(member => member.failed).length,
    approval: toolMembers.filter(member => member.approval).length,
  };
  const forceExpanded = counts.failed > 0 || counts.approval > 0;
  return {
    kind: 'group',
    id: `${builder.category}-${builder.sequence}`,
    category: builder.category,
    sequence: builder.sequence,
    rows: builder.rows,
    toolMembers,
    activityMembers,
    toolNames: [...new Set(toolMembers.map(member => member.toolName))],
    counts,
    forceExpanded,
    defaultCollapsed: builder.category === 'reading',
  };
}

/**
 * Project the flat process rows into ordered text blocks and adjacent category
 * groups. Order is preserved: text rows never join a tool group, and a category
 * change starts a new run even when no text row separates the activities.
 */
export function groupTurnProcessRows(input: GroupTurnProcessRowsInput): TurnProcessBlock[] {
  const { rows, tools = [] } = input;
  const actionableStatuses = new Set<ToolCallStatus>(
    input.actionableStatuses ?? TURN_PROCESS_ACTIONABLE_STATUSES,
  );
  const toolsById = new Map<string, ToolCallInfo>(tools.map(tool => [tool.id, tool]));
  const blocks: TurnProcessBlock[] = [];
  let builder: GroupBuilder | null = null;

  const flush = () => {
    if (!builder) return;
    blocks.push(buildGroup(builder));
    builder = null;
  };

  for (const row of rows) {
    if (row.kind === 'text') {
      flush();
      blocks.push({ kind: 'text', id: `turn-process-text-${row.sequence}`, row });
      continue;
    }

    const category = row.kind === 'external_activity'
      ? classifyExternalActivityKind(row.activityKind)
      : classifyTurnProcessToolName(row.toolName);

    if (!builder || builder.category !== category) {
      flush();
      builder = {
        category,
        sequence: row.sequence,
        rows: [],
        toolMembers: new Map(),
        activityMembers: [],
      };
    }
    builder.rows.push(row);

    if (row.kind === 'external_activity') {
      builder.activityMembers.push({
        row,
        running: row.status === 'running',
        failed: FAILED_ACTIVITY_STATUSES.has(row.status),
      });
      continue;
    }

    const existingMember = builder.toolMembers.get(row.callId);
    const member: TurnProcessToolMember = existingMember ?? {
      callId: row.callId,
      toolName: row.toolName,
      rows: [],
      running: false,
      failed: false,
      approval: false,
      actionable: false,
    };
    if (!existingMember) builder.toolMembers.set(row.callId, member);
    member.rows.push(row);
    if (isToolCallRow(row)) member.callRow = row;
    else if (isToolResultRow(row)) member.resultRow = row;

    const tool = toolsById.get(row.callId);
    member.tool = tool;
    member.toolName = tool?.name || row.toolName;
    const state = toolState(tool);
    member.status = state.status;
    member.running = state.running;
    member.failed = state.failed;
    member.approval = state.approval;
    member.actionable = Boolean(state.status && actionableStatuses.has(state.status));
  }

  flush();
  return blocks;
}
