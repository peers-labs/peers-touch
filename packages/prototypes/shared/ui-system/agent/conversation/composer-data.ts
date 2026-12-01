/**
 * Deterministic workspace grants mirroring WorkspaceSelector without Station calls.
 */

export interface WorkspaceChoice {
  id: string;
  label: string;
  detail: string;
  kind: 'local' | 'sandbox';
}

export const WORKSPACE_CHOICES: readonly WorkspaceChoice[] = [
  {
    id: 'workspace-local',
    label: '本机 · agent-task-workbench-20261102',
    detail: '/home/shuxian/peers-some/worktrees/agent-task-workbench-20261102',
    kind: 'local',
  },
  {
    id: 'workspace-sandbox',
    label: '远端沙箱 · Station /workspace',
    detail: '隔离网络，无本地 shell 授权',
    kind: 'sandbox',
  },
];
