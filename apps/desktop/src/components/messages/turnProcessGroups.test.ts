import { describe, expect, it } from 'vitest';
import type { ToolCallInfo, ToolCallStatus } from '../../store/chat';
import type { OrderedTurnReadingRow } from '../../store/streaming/orderedTurnReading';
import {
  classifyExternalActivityKind,
  classifyTurnProcessToolName,
  groupTurnProcessRows,
  type TurnProcessGroup,
} from './turnProcessGroups';

function toolCallRow(callId: string, toolName: string, sequence: number): OrderedTurnReadingRow {
  return { kind: 'tool_call', callId, toolName, sequence, lastSequence: sequence };
}

function toolResultRow(callId: string, toolName: string, sequence: number): OrderedTurnReadingRow {
  return { kind: 'tool_result', callId, toolName, sequence, lastSequence: sequence };
}

function textRow(text: string, sequence: number): OrderedTurnReadingRow {
  return { kind: 'text', text, sequence, lastSequence: sequence };
}

function activityRow(
  activityKind: string,
  status: string,
  sequence: number,
  itemId = `activity-${sequence}`,
): OrderedTurnReadingRow {
  return {
    kind: 'external_activity', itemId, attemptId: 'attempt-1', activityKind,
    status, title: activityKind, originalEventSeq: sequence, capturePending: false,
    sequence, lastSequence: sequence,
  };
}

function tool(
  id: string,
  name: string,
  status: ToolCallStatus = 'success',
  extra: Partial<ToolCallInfo> = {},
): ToolCallInfo {
  return { id, name, status, ...extra };
}

function asGroup(block: unknown): TurnProcessGroup {
  if (!block || typeof block !== 'object' || (block as { kind?: string }).kind !== 'group') {
    throw new Error(`expected a group block, got ${JSON.stringify(block)}`);
  }
  return block as TurnProcessGroup;
}

describe('classifyTurnProcessToolName', () => {
  it('maps read/search tools to the reading lane', () => {
    for (const name of [
      'local_file_read', 'local_workspace_list', 'local_workspace_search',
      'read', 'list', 'glob', 'grep', 'search', 'web_fetch', 'web_search',
      'webfetch', 'rg', 'find',
    ]) {
      expect(classifyTurnProcessToolName(name), name).toBe('reading');
    }
  });

  it('maps file mutation tools to the files lane', () => {
    for (const name of ['local_file_write', 'local_file_edit', 'local_file_patch', 'write_file', 'edit_file']) {
      expect(classifyTurnProcessToolName(name), name).toBe('files');
    }
  });

  it('maps command execution tools to the command lane', () => {
    for (const name of ['local_shell_exec', 'local_shell_safe', 'shell', 'exec_command', 'run_terminal']) {
      expect(classifyTurnProcessToolName(name), name).toBe('command');
    }
  });

  it('keeps task, question and unknown tools in the activity lane', () => {
    for (const name of ['ask_user', 'todo_write', 'todo_update', 'mcp_tool_call', 'collab_agent_tool_call', 'whatever_unknown']) {
      expect(classifyTurnProcessToolName(name), name).toBe('activity');
    }
  });

  it('classifies only native command_execution activities as command', () => {
    expect(classifyExternalActivityKind('command_execution')).toBe('command');
    expect(classifyExternalActivityKind('file_change')).toBe('activity');
    expect(classifyExternalActivityKind('todo_list')).toBe('activity');
    expect(classifyExternalActivityKind('mcp_tool_call')).toBe('activity');
  });
});

describe('groupTurnProcessRows', () => {
  it('returns no blocks for an empty process', () => {
    expect(groupTurnProcessRows({ rows: [] })).toEqual([]);
    expect(groupTurnProcessRows({ rows: [], tools: [] })).toEqual([]);
  });

  it('aggregates adjacent read call/result pairs into one collapsed reading group', () => {
    const rows = [
      toolCallRow('read-1', 'local_file_read', 1),
      toolResultRow('read-1', 'local_file_read', 2),
      toolCallRow('list-1', 'local_workspace_list', 3),
      toolResultRow('list-1', 'local_workspace_list', 4),
    ];
    const tools = [tool('read-1', 'local_file_read'), tool('list-1', 'local_workspace_list')];

    const blocks = groupTurnProcessRows({ rows, tools });

    expect(blocks).toHaveLength(1);
    const group = asGroup(blocks[0]);
    expect(group.category).toBe('reading');
    expect(group.id).toBe('reading-1');
    expect(group.rows.map(row => row.sequence)).toEqual([1, 2, 3, 4]);
    expect(group.toolMembers.map(member => member.callId)).toEqual(['read-1', 'list-1']);
    expect(group.toolMembers[0].callRow?.sequence).toBe(1);
    expect(group.toolMembers[0].resultRow?.sequence).toBe(2);
    expect(group.toolMembers[1].callRow?.sequence).toBe(3);
    expect(group.toolNames).toEqual(['local_file_read', 'local_workspace_list']);
    expect(group.counts).toMatchObject({ tools: 2, activities: 0, succeeded: 2, running: 0, failed: 0, approval: 0 });
    expect(group.defaultCollapsed).toBe(true);
    expect(group.forceExpanded).toBe(false);
  });

  it('keeps text rows as independent blocks and splits groups around them', () => {
    const rows = [
      toolCallRow('read-1', 'local_file_read', 1),
      toolResultRow('read-1', 'local_file_read', 2),
      textRow('核对说明甲：批次内容', 3),
      toolCallRow('shell-1', 'local_shell_exec', 4),
      toolResultRow('shell-1', 'local_shell_exec', 5),
      textRow('最终结论', 6),
    ];
    const tools = [tool('read-1', 'local_file_read'), tool('shell-1', 'local_shell_exec')];

    const blocks = groupTurnProcessRows({ rows, tools });

    expect(blocks.map(block => block.kind)).toEqual(['group', 'text', 'group', 'text']);
    expect(asGroup(blocks[0]).category).toBe('reading');
    expect(blocks[1]).toMatchObject({ kind: 'text', id: 'turn-process-text-3', row: { text: '核对说明甲：批次内容' } });
    expect(asGroup(blocks[2]).category).toBe('command');
    expect(asGroup(blocks[2]).defaultCollapsed).toBe(false);
    expect(blocks[3]).toMatchObject({ kind: 'text', row: { text: '最终结论' } });
  });

  it('starts a new group when adjacent rows change category', () => {
    const rows = [
      toolCallRow('read-1', 'local_file_read', 1),
      toolCallRow('write-1', 'local_file_write', 2),
      toolResultRow('write-1', 'local_file_write', 3),
    ];
    const tools = [tool('read-1', 'local_file_read'), tool('write-1', 'local_file_write')];

    const blocks = groupTurnProcessRows({ rows, tools });

    expect(blocks).toHaveLength(2);
    expect(asGroup(blocks[0]).category).toBe('reading');
    expect(asGroup(blocks[0]).rows.map(row => row.sequence)).toEqual([1]);
    const files = asGroup(blocks[1]);
    expect(files.category).toBe('files');
    expect(files.defaultCollapsed).toBe(false);
    expect(files.toolMembers.map(member => member.callId)).toEqual(['write-1']);
  });

  it('forces a failed reading group open and marks the failed member', () => {
    const rows = [
      toolCallRow('bad-read', 'local_file_read', 1),
      toolResultRow('bad-read', 'local_file_read', 2),
    ];
    const tools = [tool('bad-read', 'local_file_read', 'error', { error: 'boom' })];

    const group = asGroup(groupTurnProcessRows({ rows, tools })[0]);

    expect(group.category).toBe('reading');
    expect(group.defaultCollapsed).toBe(true);
    expect(group.forceExpanded).toBe(true);
    expect(group.counts.failed).toBe(1);
    expect(group.counts.succeeded).toBe(0);
    expect(group.toolMembers[0].failed).toBe(true);
  });

  it('forces an approval_required reading group open and flags the actionable member', () => {
    const rows = [toolCallRow('approve-read', 'local_file_read', 1)];
    const tools = [tool('approve-read', 'local_file_read', 'approval_required', { approvalId: 'approval-1' })];

    const group = asGroup(groupTurnProcessRows({ rows, tools })[0]);

    expect(group.forceExpanded).toBe(true);
    expect(group.counts.approval).toBe(1);
    expect(group.toolMembers[0].approval).toBe(true);
    expect(group.toolMembers[0].actionable).toBe(true);
  });

  it('counts running tools and activities in the same category run', () => {
    const rows = [
      toolCallRow('running-shell', 'local_shell_exec', 1),
      activityRow('command_execution', 'running', 2),
    ];
    const tools = [tool('running-shell', 'local_shell_exec', 'pending', { pending: true })];

    const group = asGroup(groupTurnProcessRows({ rows, tools })[0]);

    expect(group.category).toBe('command');
    expect(group.counts.running).toBe(2);
    expect(group.toolMembers[0].running).toBe(true);
    expect(group.activityMembers[0].running).toBe(true);
  });

  it('aggregates adjacent native command activities and splits around other activity kinds', () => {
    const adjacentCommands = [
      activityRow('command_execution', 'completed', 1, 'cmd-1'),
      activityRow('command_execution', 'completed', 2, 'cmd-2'),
    ];
    const merged = asGroup(groupTurnProcessRows({ rows: adjacentCommands })[0]);
    expect(merged.category).toBe('command');
    expect(merged.activityMembers).toHaveLength(2);
    expect(merged.counts.activities).toBe(2);

    const mixed = [
      activityRow('command_execution', 'completed', 1, 'cmd-1'),
      activityRow('todo_list', 'completed', 2, 'todo-1'),
      activityRow('command_execution', 'failed', 3, 'cmd-2'),
    ];
    const blocks = groupTurnProcessRows({ rows: mixed });
    expect(blocks.map(block => asGroup(block).category)).toEqual(['command', 'activity', 'command']);
    const failedCommand = asGroup(blocks[2]);
    expect(failedCommand.forceExpanded).toBe(true);
    expect(failedCommand.counts.failed).toBe(1);
  });

  it('groups tool rows by event name when no resolved projection is available', () => {
    const rows = [
      toolCallRow('orphan-1', 'local_file_edit', 1),
      toolResultRow('orphan-1', 'local_file_edit', 2),
    ];

    const group = asGroup(groupTurnProcessRows({ rows })[0]);

    expect(group.category).toBe('files');
    expect(group.toolMembers).toHaveLength(1);
    expect(group.toolMembers[0].tool).toBeUndefined();
    expect(group.counts).toMatchObject({ tools: 1, succeeded: 0, failed: 0, running: 0 });
    expect(group.forceExpanded).toBe(false);
  });
});
