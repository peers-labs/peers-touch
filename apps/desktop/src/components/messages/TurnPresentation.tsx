
import { TurnTranscript, TurnTranscriptProps } from '@peers-touch/ui-composite';

interface TurnPresentationProps extends TurnTranscriptProps {
  turnId?: string;
  phase?: string;
  attemptId?: string;
}

export function TurnPresentation(props: TurnPresentationProps) {
  return <TurnTranscript recordLabel={props.recordLabel} duration={props.duration}
    leading={props.leading}
    className={props.className}
    process={props.process} status={props.status} intervention={props.intervention}
    revealProcessKey={props.revealProcessKey}
    children={props.children}
    data-pt-agent-ordered-reading={props.turnId}
    data-pt-agent-ordered-reading-state={props.phase}
    data-pt-agent-ordered-reading-attempt={props.attemptId} />;
}
