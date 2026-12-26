import { AgentProfileNavigation, type AgentProfileNavigationProps } from '@peers-touch/ui-composite/agent';

export function AgentProfileNavigationSurface({ label, sections, value, onValueChange }: AgentProfileNavigationProps) {
  return <AgentProfileNavigation label={label} sections={sections} value={value} onValueChange={onValueChange} />;
}
