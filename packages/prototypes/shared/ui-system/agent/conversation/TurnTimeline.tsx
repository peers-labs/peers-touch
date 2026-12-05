import {
  Alert, Collapsible, Markdown, type MarkdownMention,
} from '@peers-touch/ui';
import { ToolCallView } from './ToolCallView';
import { ThinkingView } from './ThinkingView';
import { TurnAttributionView } from './TurnAttributionView';
import type { SourceFeedbackAction, TurnPartView } from './types';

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
    </div>)}
  </div>;
}
