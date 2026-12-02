import type { ConversationMessage, ToolCallView } from './types';

export interface ResultFileChange {
  path: string;
  kind: string;
  before?: string;
  after?: string;
  partial: boolean;
}

/** Aggregate completed writes by path, from first before to last after. */
export function resultFileChanges(tools: readonly ToolCallView[] = []): ResultFileChange[] {
  const changes = new Map<string, ResultFileChange>();
  for (const tool of tools) {
    if (tool.kind !== 'file-write' || tool.status !== 'completed' || !tool.path) continue;
    const previous = changes.get(tool.path);
    const before = previous ? previous.before : tool.diffBefore ?? (tool.changeType === 'added' ? '' : undefined);
    const after = tool.diffAfter ?? (tool.changeType === 'deleted' ? '' : undefined);
    changes.set(tool.path, {
      path: tool.path, before, after,
      kind: after === '' ? 'deleted' : before === '' ? 'added' : 'modified',
      partial: !!previous?.partial || !!tool.diffTruncated || before === undefined || after === undefined,
    });
  }
  return [...changes.values()];
}

/** Retry uses the original request context, never today's composer settings. */
export function requestForResult(messages: readonly ConversationMessage[], messageId: string) {
  const index = messages.findIndex(message => message.id === messageId && message.role === 'assistant');
  if (index < 0) return undefined;
  const turnId = messages[index].turnId;
  return messages.slice(0, index).reverse().find(message => message.role === 'user' && message.turnId === turnId);
}
