import { HookManagementSurface } from '@peers-touch/ui-composite/agent-hooks';
import { useHookPreview } from './hook-preview';

export function AgentHooksSection() {
  const { view, actions, t } = useHookPreview();
  return <HookManagementSurface view={view} actions={actions} t={t} />;
}
