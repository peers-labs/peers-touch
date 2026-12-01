import type { ToolCallInfo } from '../store/chat';

export interface ToolFileChanges {
  path: string;
  added?: number;
  deleted?: number;
}

function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
}

/** Only successful worker receipts can establish file change counts. */
export function readToolFileChanges(tool: ToolCallInfo): ToolFileChanges | undefined {
  if (tool.name !== 'local_file_write' && tool.name !== 'local_file_edit') return undefined;
  let args: Record<string, unknown> = {};
  let output: Record<string, unknown> = {};
  try { args = object(JSON.parse(tool.args || '{}')); } catch { /* Partial streaming arguments. */ }
  try {
    const result = JSON.parse(tool.result || '{}');
    const envelope = object(result);
    output = object(envelope.output ?? envelope);
  } catch { /* No receipt yet. */ }
  const path = typeof args.path === 'string' ? args.path
    : typeof output.path === 'string' ? output.path : '';
  const value: ToolFileChanges = { path };
  if (tool.pending || tool.status !== 'success') return value;
  const stats = object(output.diff_stats);
  if (typeof stats.added === 'number' && Number.isSafeInteger(stats.added) && stats.added >= 0
    && typeof stats.deleted === 'number' && Number.isSafeInteger(stats.deleted) && stats.deleted >= 0) {
    value.added = stats.added;
    value.deleted = stats.deleted;
  }
  return value;
}
