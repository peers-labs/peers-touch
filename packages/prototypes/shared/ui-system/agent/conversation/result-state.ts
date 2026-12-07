import type { ConversationMessage, ToolCallView } from './types';
import { resolveModel, type AiCatalog } from '../../ai-catalog';

/** Copy follows the same answer parts as the visible message. */
export function resultAnswerText(message: ConversationMessage): string {
  return message.parts
    ? message.parts.flatMap(part => part.kind === 'text' && part.phase === 'answer' ? [part.text] : []).join('\n\n')
    : message.content ?? '';
}

/** Export original records without aggregating tools or inferring event order. */
export function resultTurnExport(message: ConversationMessage): string {
  const json = (value: unknown) => {
    const text = JSON.stringify(value, null, 2);
    const fence = '`'.repeat(Math.max(3, ...Array.from(text.matchAll(/`+/g), match => match[0].length + 1)));
    return `${fence}json\n${text}\n${fence}`;
  };
  const tool = (value: ToolCallView) => `## Tool: ${value.title}\n\n${json(value)}`;
  const records = message.parts
    ? message.parts.map(part => {
      switch (part.kind) {
        case 'text': return part.text;
        case 'thought': return `## Thought\n\n${part.text}`;
        case 'tool': return tool(part.tool);
        case 'references': return `## References\n\n${json(part.entries)}`;
        case 'notice': return `## Notice\n\n${json(part)}`;
      }
    })
    : [
      'This prototype message has no recorded event order.',
      ...(message.thinking !== undefined ? [`## Thought\n\n${message.thinking}`] : []),
      ...(message.tools ?? []).map(tool),
      ...(message.attribution ? [`## References\n\n${json(message.attribution)}`] : []),
      message.content ?? '',
    ];
  return [
    `# Turn ${message.turnId}`,
    json({ id: message.id, status: message.status, timestamp: message.timestamp, model: message.model }),
    ...records,
    ...(message.typedError ? [`## Error\n\n${json(message.typedError)}`] : []),
    ...(message.attachments?.length || message.outputs?.length
      ? [`## Resources\n\n${json({ attachments: message.attachments, outputs: message.outputs })}`] : []),
  ].join('\n\n');
}

/** Copy follows the same answer parts as the visible message. */
export function resultAnswerText(message: ConversationMessage): string {
  return message.parts
    ? message.parts.flatMap(part => part.kind === 'text' && part.phase === 'answer' ? [part.text] : []).join('\n\n')
    : message.content ?? '';
}

/** Export original records without aggregating tools or inferring event order. */
export function resultTurnExport(message: ConversationMessage): string {
  const json = (value: unknown) => {
    const text = JSON.stringify(value, null, 2);
    const fence = '`'.repeat(Math.max(3, ...Array.from(text.matchAll(/`+/g), match => match[0].length + 1)));
    return `${fence}json\n${text}\n${fence}`;
  };
  const tool = (value: ToolCallView) => `## Tool: ${value.title}\n\n${json(value)}`;
  const records = message.parts
    ? message.parts.map(part => {
      switch (part.kind) {
        case 'text': return part.text;
        case 'thought': return `## Thought\n\n${part.text}`;
        case 'tool': return tool(part.tool);
        case 'references': return `## References\n\n${json(part.entries)}`;
        case 'notice': return `## Notice\n\n${json(part)}`;
      }
    })
    : [
      'This prototype message has no recorded event order.',
      ...(message.thinking !== undefined ? [`## Thought\n\n${message.thinking}`] : []),
      ...(message.tools ?? []).map(tool),
      ...(message.attribution ? [`## References\n\n${json(message.attribution)}`] : []),
      message.content ?? '',
    ];
  return [
    `# Turn ${message.turnId}`,
    json({ id: message.id, status: message.status, timestamp: message.timestamp, model: message.model }),
    ...records,
    ...(message.typedError ? [`## Error\n\n${json(message.typedError)}`] : []),
    ...(message.attachments?.length || message.outputs?.length
      ? [`## Resources\n\n${json({ attachments: message.attachments, outputs: message.outputs })}`] : []),
  ].join('\n\n');
}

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

/** Historical display labels cannot authorize a new request or today's defaults. */
export function resultRetry(messages: readonly ConversationMessage[], messageId: string, catalog: AiCatalog) {
  const draft = requestForResult(messages, messageId)?.requestDraft;
  const unavailable = !draft?.text.trim() ? 'missing-context' as const
    : !draft.modelId ? 'unset' as const : resolveModel(catalog, draft.modelId).unavailable;
  return { draft, unavailable };
}
