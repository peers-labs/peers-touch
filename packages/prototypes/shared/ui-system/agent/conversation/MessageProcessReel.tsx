import { ContentReel, type ReelBlock } from '../../content-reel/ContentReel';
import type { ConversationMessage, ToolCallView } from './types';

function toolStatus(status: ToolCallView['status']): ReelBlock['status'] {
  if (status === 'running' || status === 'approval_required') return 'running';
  if (status === 'failed' || status === 'cancelled') return 'error';
  return 'done';
}

/**
 * Maps a legacy (non-parts) prototype assistant message onto the generic
 * ContentReel block model. This is the normal in-conversation playback surface
 * for freshly sent turns: cumulative reasoning + executed tool steps in one
 * auto-following, bounded block.
 */
export function MessageProcessReel({
  message,
  streaming,
  tools,
}: {
  message: ConversationMessage;
  streaming: boolean;
  tools: readonly ToolCallView[];
}) {
  const blocks: ReelBlock[] = [];
  const thinking = message.thinking?.trim();
  if (thinking) {
    blocks.push({
      id: `${message.id}-thinking`,
      kind: 'narration',
      body: thinking,
      streaming: streaming && !message.thinkingDone,
    });
  }
  for (const tool of tools) {
    const detail = tool.lines?.map(line => line.text).join('\n');
    blocks.push({
      id: tool.id,
      kind: 'step',
      status: toolStatus(tool.status),
      title: tool.title || tool.kind,
      body: tool.resultText || tool.errorText || undefined,
      detail: detail || tool.readContent || undefined,
      meta: typeof tool.durationMs === 'number' ? `${(tool.durationMs / 1000).toFixed(1)}s` : undefined,
    });
  }

  const thoughtCount = thinking ? thinking.split('\n').filter(Boolean).length : 0;
  return (
    <ContentReel
      blocks={blocks}
      live={streaming}
      title="思考与执行"
      maxHeight={420}
      collapseOnDone
      summary={`${thoughtCount} 段思考 · ${tools.length} 个工具`}
      labels={{
        headerLive: '思考与执行',
        headerDone: '思考与执行',
        narration: '思考',
        step: '工具',
        followLatest: '回到最新',
        newContent: '有新进展',
        collapse: '收起',
        expand: '展开',
      }}
    />
  );
}
