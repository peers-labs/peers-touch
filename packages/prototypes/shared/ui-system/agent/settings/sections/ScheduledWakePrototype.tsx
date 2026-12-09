import { ScheduledWakeSurface, type ScheduledWakeSurfaceProps } from '@peers-touch/ui-composite/scheduled-wake';

export function ScheduledWakePrototype(props: ScheduledWakeSurfaceProps) {
  return <ScheduledWakeSurface locale={props.locale} name={props.name} schedule={props.schedule}
    timezone={props.timezone} prompt={props.prompt} source={props.source} location={props.location}
    conversation={props.conversation} pendingReason={props.pendingReason} waitingSince={props.waitingSince}
    confirmation={props.confirmation} action={props.action} onOpenConversation={props.onOpenConversation} />;
}
