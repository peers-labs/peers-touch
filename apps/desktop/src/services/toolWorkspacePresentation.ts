import type { ToolCallInfo } from '../store/chat';

function object(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined;
}

function json(raw?: string): Record<string, unknown> | undefined {
  try { return object(JSON.parse(raw ?? '')); } catch { return undefined; }
}

export type WorkspaceToolPresentation =
  | { kind: 'read'; path: string; content?: string; missing: boolean; error: string;
      truncated: boolean; bytesRead?: number }
  | { kind: 'list'; path: string; entries: { name: string; path: string; kind: 'file' | 'directory'; size: number }[] };

/** Present only the original builtin receipt. Unknown shapes keep their raw view. */
export function readWorkspaceToolPresentation(tool: ToolCallInfo): WorkspaceToolPresentation | undefined {
  const receipt = json(tool.result);
  if (!receipt || (receipt.toolName !== undefined && receipt.toolName !== tool.name)
    || (receipt.callId !== undefined && receipt.callId !== tool.id)) return undefined;
  const output = object(receipt.output) ?? receipt;
  if (typeof output.path !== 'string' || !output.path) return undefined;
  if (tool.name === 'local_file_read') {
    if (output.exists === false && typeof output.error === 'string') {
      return { kind: 'read', path: output.path, missing: true, error: output.error, truncated: false };
    }
    if (typeof output.content !== 'string' || typeof output.truncated !== 'boolean'
      || !Number.isSafeInteger(output.bytesRead) || Number(output.bytesRead) < 0) return undefined;
    return { kind: 'read', path: output.path, content: output.content, missing: false,
      error: '', truncated: output.truncated, bytesRead: Number(output.bytesRead) };
  }
  if (tool.name !== 'local_workspace_list' || !Array.isArray(output.entries) || output.entries.length > 200) {
    return undefined;
  }
  const entries: Extract<WorkspaceToolPresentation, { kind: 'list' }>['entries'] = [];
  for (const value of output.entries) {
    const entry = object(value);
    if (!entry || typeof entry.name !== 'string' || typeof entry.path !== 'string'
      || !['file', 'directory'].includes(String(entry.kind))
      || !Number.isSafeInteger(entry.size) || Number(entry.size) < 0) return undefined;
    entries.push({ name: entry.name, path: entry.path, kind: entry.kind as 'file' | 'directory', size: Number(entry.size) });
  }
  return { kind: 'list', path: output.path, entries };
}

export function isWorkspaceSearch(tool: ToolCallInfo): boolean {
  if (tool.name !== 'local_shell_exec') return false;
  const command = json(tool.args)?.command;
  if (typeof command !== 'string') return false;
  return ['find', 'grep', 'rg'].includes(command.split(/[/\\]/).pop()?.replace(/\.exe$/i, '') ?? '');
}

export function workspaceToolSummary(tool: ToolCallInfo): string | undefined {
  const args = json(tool.args);
  if (tool.name === 'local_file_read' || tool.name === 'local_workspace_list') {
    const path = readWorkspaceToolPresentation(tool)?.path ?? args?.path;
    return typeof path === 'string' ? path : undefined;
  }
  if (!isWorkspaceSearch(tool)) return undefined;
  const words = Array.isArray(args?.args) ? args.args.filter((value): value is string => typeof value === 'string') : [];
  return [String(args?.command ?? ''), ...words].join(' ');
}

/** A tool locator never grants access; it can only address the current root. */
export function workspaceRelativeToolPath(root: string, locator: string, resourceRoot?: string): string {
  const normalizedRoot = root.replace(/\\/g, '/').replace(/\/+$/, '');
  const normalized = locator.replace(/\\/g, '/');
  if (normalizedRoot && resourceRoot && /^wks-[0-9a-f]{64}$/.test(resourceRoot)
    && (normalized === resourceRoot || normalized.startsWith(resourceRoot + '/'))) {
    const relative = normalized === resourceRoot ? '' : normalized.slice(resourceRoot.length + 1);
    if (relative && (relative.split('/').some((part) => !part || part === '.' || part === '..') || relative.includes('\0'))) {
      throw new Error('chat.message.toolCall.workspace.outsideRoot');
    }
    return relative;
  }
  if (!normalizedRoot || !normalized.startsWith(`${normalizedRoot}/`)) {
    if (normalizedRoot && normalized === normalizedRoot) return '';
    throw new Error('chat.message.toolCall.workspace.outsideRoot');
  }
  const relative = normalized.slice(normalizedRoot.length + 1);
  if (relative.split('/').some((part) => !part || part === '.' || part === '..') || relative.includes('\0')) {
    throw new Error('chat.message.toolCall.workspace.outsideRoot');
  }
  return relative;
}
