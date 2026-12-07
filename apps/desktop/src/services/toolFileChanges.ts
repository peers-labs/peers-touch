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

/** Only actual applied file results can establish change counts. */
export function readToolFileChanges(tool: ToolCallInfo): ToolFileChanges | undefined {
  if (tool.name !== 'local_file_write' && tool.name !== 'local_file_edit'
    && tool.name !== 'local_file_patch') return undefined;
  let args: Record<string, unknown> = {};
  let output: Record<string, unknown> = {};
  try { args = object(JSON.parse(tool.args || '{}')); } catch { /* Partial streaming arguments. */ }
  try {
    const result = JSON.parse(tool.result || '{}');
    const envelope = object(result);
    output = object(envelope.output ?? envelope);
  } catch { /* No receipt yet. */ }
  if (tool.name === 'local_file_patch') {
    const files = Array.isArray(output.files) ? output.files.map(object) : [];
    const planned = Array.isArray(args.files) ? args.files.map(object) : [];
    const path = (files.length ? files : planned)
      .map((file) => typeof file.path === 'string' ? file.path : '').filter(Boolean).join(', ');
    const value: ToolFileChanges = { path };
    if (tool.pending || !['success', 'error', 'cancelled'].includes(tool.status || '')) return value;
    const applied = files.filter((file) => file.status === 'applied');
    if (!applied.length) return value;
    let added = 0;
    let deleted = 0;
    for (const file of applied) {
      const stats = object(file.diff_stats);
      if (!validCount(stats.added) || !validCount(stats.deleted)) return value;
      added += stats.added;
      deleted += stats.deleted;
    }
    if (validCount(added) && validCount(deleted)) {
      value.added = added;
      value.deleted = deleted;
    }
    return value;
  }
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

function validCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/** Locations come from applied original receipts, never a comma-joined label. */
export function readToolFileLocations(tool: ToolCallInfo): string[] {
  if (tool.pending || !tool.result) return [];
  let envelope: Record<string, unknown>;
  try { envelope = object(JSON.parse(tool.result)); } catch { return []; }
  if ((envelope.callId !== undefined && envelope.callId !== tool.id)
    || (envelope.toolName !== undefined && envelope.toolName !== tool.name)) return [];
  const output = object(envelope.output ?? envelope);
  if (tool.name === 'local_file_patch' && ['success', 'error', 'cancelled'].includes(tool.status ?? '')) {
    return Array.isArray(output.files) ? output.files.map(object)
      .filter(file => file.status === 'applied' && typeof file.path === 'string' && file.path)
      .map(file => file.path as string) : [];
  }
  if (!['local_file_write', 'local_file_edit'].includes(tool.name) || tool.status !== 'success') return [];
  return typeof output.path === 'string' && output.path ? [output.path] : [];
}
