import { TurnTranscript, type TurnTranscriptProps } from '@peers-touch/ui';

export function TurnPresentation(props: TurnTranscriptProps) {
  return <TurnTranscript recordLabel={props.recordLabel} duration={props.duration}
    leading={props.leading}
    process={props.process} status={props.status} intervention={props.intervention}
    revealProcessKey={props.revealProcessKey}
    children={props.children} />;
}
