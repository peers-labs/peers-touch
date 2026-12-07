import type { ToolCallInfo } from '../../store/chat';
import { readToolFileLocations } from '../../services/toolFileChanges';
import { readWorkspaceToolPresentation } from '../../services/toolWorkspacePresentation';

export interface TurnFileReference {
  name: string;
  path: string;
  toolCallId: string;
  href: string;
}

/** Original receipts provide locators; answer text can only select among them. */
export function turnFileReferences(tools: readonly ToolCallInfo[]): TurnFileReference[] {
  const byPath = new Map<string, TurnFileReference>();
  for (const tool of tools) {
    if (tool.pending) continue;
    const presentation = tool.status === 'success' ? readWorkspaceToolPresentation(tool) : undefined;
    const paths = presentation?.kind === 'read' && !presentation.missing ? [presentation.path]
      : presentation?.kind === 'list' ? presentation.entries.filter(entry => entry.kind === 'file').map(entry => entry.path)
        : readToolFileLocations(tool);
    for (const path of paths) {
      const name = path.replace(/\\/g, '/').split('/').pop();
      if (!name) continue;
      byPath.set(path, {
        name, path, toolCallId: tool.id,
        href: `peers-touch://workspace/${encodeURIComponent(tool.id)}?path=${encodeURIComponent(path)}`,
      });
    }
  }
  return [...byPath.values()];
}
