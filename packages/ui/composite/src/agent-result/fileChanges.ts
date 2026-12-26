/**
 * Framework-free turn-level file-change aggregation promoted from the
 * ui-system ResultView resultFileChanges/totals logic. Hosts map their own
 * applied-write receipts into FileChangeInput[]; this module owns dedupe by
 * path and the additive +/− totals so every runtime shares one policy.
 */

export interface FileChangeInput {
  path: string;
  added?: number;
  deleted?: number;
  /** Owning tool call, used by the host to open the file location. */
  toolCallId?: string;
}

export interface AggregatedFileChange {
  path: string;
  name: string;
  added?: number;
  deleted?: number;
  toolCallId?: string;
  /** True when any receipt lacked exact counts (rendered with a leading ≥). */
  partial: boolean;
}

export interface FileChangeTotals {
  added: number;
  deleted: number;
  partial: boolean;
  fileCount: number;
}

function baseName(path: string): string {
  const normalized = path.replace(/\\/g, '/');
  return normalized.split('/').filter(Boolean).pop() ?? path;
}

/**
 * Merge receipts by path (last receipt wins for counts, but a missing count
 * on any receipt marks the aggregate partial). Path order is first-seen.
 */
export function aggregateFileChanges(input: readonly FileChangeInput[]): {
  files: AggregatedFileChange[];
  totals: FileChangeTotals;
} {
  const byPath = new Map<string, AggregatedFileChange>();
  for (const entry of input) {
    const path = entry.path?.trim();
    if (!path) continue;
    const existing = byPath.get(path);
    if (!existing) {
      byPath.set(path, {
        path,
        name: baseName(path),
        added: entry.added,
        deleted: entry.deleted,
        toolCallId: entry.toolCallId,
        partial: entry.added === undefined || entry.deleted === undefined,
      });
    } else {
      // Sum churn across receipts for the same path (e.g. two edits); a missing
      // count on any receipt makes the row partial.
      existing.added = (existing.added ?? 0) + (entry.added ?? 0);
      existing.deleted = (existing.deleted ?? 0) + (entry.deleted ?? 0);
      if (entry.added === undefined || entry.deleted === undefined) existing.partial = true;
    }
  }
  const files = [...byPath.values()];
  const totals: FileChangeTotals = { added: 0, deleted: 0, partial: false, fileCount: files.length };
  for (const file of files) {
    if (file.added !== undefined) totals.added += file.added;
    if (file.deleted !== undefined) totals.deleted += file.deleted;
    if (file.partial) totals.partial = true;
  }
  return { files, totals };
}
