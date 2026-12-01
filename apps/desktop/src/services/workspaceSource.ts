import type { WorkspaceLineSelection } from './agentAttachments';

export interface WorkspaceDiffLine {
  text: string;
  oldLine?: number;
  newLine?: number;
}

/** Parse original hunk coordinates, never infer line numbers from +/- counts. */
export function workspaceDiffLines(diff: string): WorkspaceDiffLine[] {
  let oldLine = 0, newLine = 0, oldRemaining = 0, newRemaining = 0;
  return diff.split('\n').map((text) => {
    const hunk = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(text);
    if (hunk) {
      oldLine = Number(hunk[1]); newLine = Number(hunk[3]);
      oldRemaining = Number(hunk[2] ?? 1); newRemaining = Number(hunk[4] ?? 1);
      return { text };
    }
    if (text.startsWith('-') && oldRemaining > 0) {
      oldRemaining--; return { text, oldLine: oldLine++ };
    }
    if (text.startsWith('+') && newRemaining > 0) {
      newRemaining--; return { text, newLine: newLine++ };
    }
    if (text.startsWith(' ') && oldRemaining > 0 && newRemaining > 0) {
      oldRemaining--; newRemaining--; return { text, oldLine: oldLine++, newLine: newLine++ };
    }
    return { text };
  });
}

export function verifyWorkspaceDiffSelection(
  diff: string, content: string, side: 'worktree' | 'base', selection: WorkspaceLineSelection,
): void {
  const lines = content.split('\n');
  const selected = workspaceDiffLines(diff).filter((row) => {
    const line = side === 'base' ? row.oldLine : row.newLine;
    return line !== undefined && line >= selection.startLine && line <= selection.endLine;
  });
  if (!selected.length || selected.some((row) => {
    const line = side === 'base' ? row.oldLine : row.newLine;
    return lines[(line ?? 0) - 1] !== row.text.slice(1);
  })) throw new Error('chat.input.workspaceChanged');
}

/** Read a selection only inside the actual source code, excluding its toolbar. */
export function selectedCodeLines(container: HTMLElement): WorkspaceLineSelection | null {
  const selection = window.getSelection();
  const code = container.querySelector('pre code');
  if (!selection || selection.isCollapsed || !code
    || !selection.anchorNode || !selection.focusNode
    || !code.contains(selection.anchorNode) || !code.contains(selection.focusNode)) return null;
  const rows = Array.from(code.children);
  const indexOf = (node: Node) => rows.findIndex((row) => row === node || row.contains(node));
  const start = indexOf(selection.anchorNode), end = indexOf(selection.focusNode);
  if (start < 0 || end < 0) return null;
  return { startLine: Math.min(start, end) + 1, endLine: Math.max(start, end) + 1 };
}
