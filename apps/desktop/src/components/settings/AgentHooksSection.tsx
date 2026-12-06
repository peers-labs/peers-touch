import {
  HookManagementSurface, type HookManagementSurfaceProps,
} from '@peers-touch/ui-composite/agent-hooks';

export function AgentHooksSection({ view, actions, t }: HookManagementSurfaceProps) {
  return <HookManagementSurface view={view} actions={actions} t={t} />;
}
