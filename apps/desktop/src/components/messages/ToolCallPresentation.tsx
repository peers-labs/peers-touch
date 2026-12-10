import { ToolCallSurface, type ToolCallSurfaceProps } from '@peers-touch/ui-composite/agent-tool-call';

export function ToolCallPresentation(props: ToolCallSurfaceProps) {
  return <ToolCallSurface model={props.model} open={props.open} locked={props.locked}
    onOpenChange={props.onOpenChange} onTitleActivate={props.onTitleActivate} actions={props.actions}
    content={props.content} result={props.result} />;
}
