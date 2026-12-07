import {
  Alert, Collapsible, Markdown, type MarkdownMention,
} from '@peers-touch/ui';
import { ToolCallView } from './ToolCallView';
import { ThinkingView } from './ThinkingView';
import { TurnAttributionView } from './TurnAttributionView';
import type { SourceFeedbackAction, TurnPartView } from './types';
import { useState } from 'react';
import { NativeActivityRecordSurface } from '@peers-touch/ui-composite/agent';
import { OutputCollection } from './OutputCollection';

const FEATURES = { math: true, diagrams: true, footnotes: true, alerts: true };

/** A recorded sequence, not a reconstruction from tools/content timestamps. */
export function TurnTimeline({ parts, onClarificationAnswered, onOpenLocation, onOpenUrl, onRecovery, onSourceFeedback, mentions }: {
  parts: readonly TurnPartView[];
  onClarificationAnswered?: (toolId: string, answer: string) => void;
  onOpenLocation?: (path: string) => void;
  onOpenUrl?: (url: string) => void;
  onRecovery?: (prompt: string) => void;
  onSourceFeedback?: SourceFeedbackAction;
  mentions?: readonly MarkdownMention[];
}) {
  return <div className="pa-turn-timeline" data-pt-turn-timeline>
    {parts.map(part => <div key={part.id} data-pt-turn-part={part.kind}
      data-pt-turn-part-id={part.id} className="pa-turn-part">
      {part.kind === 'text' && <Markdown content={part.text} features={FEATURES} onOpenLink={onOpenUrl} mentions={mentions}
        className="pa-msg__markdown" data-pt-turn-phase={part.phase} />}
      {part.kind === 'thought' && <ThinkingView thinking={part.text} done={part.done} />}
      {part.kind === 'references' && <Collapsible title={`参考来源 · ${part.entries.length}`}
        keepMounted={false}>
        <TurnAttributionView entries={part.entries} />
      </Collapsible>}
      {part.kind === 'notice' && <Alert variant="inline" tone={part.tone} title={part.text} />}
      {part.kind === 'tool' && <ToolCallView tool={part.tool} onClarificationAnswered={onClarificationAnswered}
        onOpenLocation={onOpenLocation} onOpenUrl={onOpenUrl} onRecovery={onRecovery} onSourceFeedback={onSourceFeedback} />}
      {part.kind === 'native' && <NativeActivityExample part={part} />}

    </div>)}
  </div>;
}

function NativeActivityExample({ part }: { part: Extract<TurnPartView, { kind: 'native' }> }) {
  const [retrieved, setRetrieved] = useState(false);
  return <NativeActivityRecordSurface id={part.id} title={part.title} status={part.status}
    detail={part.detail} pendingLabel={part.pending && !retrieved ? '部分文件尚未回收，原回答和执行状态仍然保留。' : undefined}
    retryLabel="重新获取文件示例" retryingLabel="正在获取文件"
    onRetry={part.pending && !retrieved ? () => setRetrieved(true) : undefined}>
    {part.outputs && (!part.pending || retrieved) && <OutputCollection outputs={part.outputs} title="执行输出" />}
  </NativeActivityRecordSurface>;
}
