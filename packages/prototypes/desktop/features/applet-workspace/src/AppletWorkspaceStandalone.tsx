import { AppletWorkspacePage } from './AppletWorkspacePrototype';

// Legacy desktop-shell frame removed; the workspace surface is self-contained.
export function AppletWorkspacePrototype() {
  return (
    <div style={{ height: '100%', minHeight: 0 }}>
      <AppletWorkspacePage />
    </div>
  );
}
