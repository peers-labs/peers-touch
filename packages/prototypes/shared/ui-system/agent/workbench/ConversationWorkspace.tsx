import { WorkbenchLayout, type WorkbenchLayoutProps } from '@peers-touch/ui';

export function ConversationWorkspace({ children, panel, preferredWidth }: WorkbenchLayoutProps) {
  return <WorkbenchLayout children={children} panel={panel} preferredWidth={preferredWidth} />;
}
