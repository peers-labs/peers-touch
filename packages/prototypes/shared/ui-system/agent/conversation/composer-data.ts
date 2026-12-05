/**
 * Deterministic workspace grants mirroring WorkspaceSelector without Station calls.
 */

export interface WorkspaceChoice {
  id: string;
  label: string;
  detail: string;
  kind: 'local' | 'worktree' | 'task' | 'sandbox';
}

export const WORKSPACE_CHOICES: readonly WorkspaceChoice[] = [
  {
    id: 'workspace-local',
    label: '本机 · agent-task-workbench-20261102',
    detail: '/home/shuxian/peers-some/worktrees/agent-task-workbench-20261102',
    kind: 'local',
  },
  {
    id: 'workspace-worktree',
    label: '独立 Worktree · composer-resources',
    detail: '/home/shuxian/peers-some/worktrees/composer-resources',
    kind: 'worktree',
  },
  {
    id: 'workspace-task',
    label: '任务目录 · 本次任务',
    detail: '任务独占目录，任务结束后保留产出',
    kind: 'task',
  },
  {
    id: 'workspace-sandbox',
    label: '远端沙箱 · Station /workspace',
    detail: '隔离网络，无本地 shell 授权',
    kind: 'sandbox',
  },
];

/** Resource roots are supplied independently of the execution space. */
export const RESOURCE_ROOTS = [
  { id: 'resource-project', label: 'peers-agent', detail: '本机 · 项目资源' },
  { id: 'resource-docs', label: '产品文档', detail: '本机 · Documents' },
  { id: 'resource-design', label: '设计素材', detail: '本机 · Design' },
] as const;

export interface ResourceReference {
  id: string;
  sourceId: string;
  name: string;
  detail: string;
  kind: 'directory' | 'file' | 'connector';
}

export interface ResourceNode {
  id: string;
  name: string;
  kind: 'directory' | 'file' | 'connector';
  children?: readonly ResourceNode[];
}

export const RESOURCE_TREES: Record<string, readonly ResourceNode[]> = {
  'resource-project': [
    { id: 'apps', name: 'apps', kind: 'directory', children: [
      { id: 'apps/desktop', name: 'desktop', kind: 'directory', children: [
        { id: 'apps/desktop/package.json', name: 'package.json', kind: 'file' },
      ] },
    ] },
    { id: 'docs', name: 'docs', kind: 'directory', children: [
      { id: 'docs/architecture', name: 'architecture', kind: 'directory', children: [
        { id: 'docs/architecture/design.md', name: 'design.md', kind: 'file' },
      ] },
      { id: 'docs/README.md', name: 'README.md', kind: 'file' },
    ] },
    { id: 'packages', name: 'packages', kind: 'directory', children: [
      { id: 'packages/ui', name: 'ui', kind: 'directory', children: [] },
    ] },
    { id: 'README.md', name: 'README.md', kind: 'file' },
  ],
  'resource-docs': [
    { id: '需求说明', name: '需求说明', kind: 'directory', children: [
      { id: '需求说明/资源与插件.md', name: '资源与插件.md', kind: 'file' },
    ] },
    { id: '评审记录.md', name: '评审记录.md', kind: 'file' },
  ],
  'resource-design': [
    { id: '品牌素材', name: '品牌素材', kind: 'directory', children: [
      { id: '品牌素材/Logo.svg', name: 'Logo.svg', kind: 'file' },
    ] },
    { id: '组件规范.md', name: '组件规范.md', kind: 'file' },
  ],
};

/** These are contributed picker rows, not special cases in the presentation. */
export const CONNECTOR_RESOURCES: Record<string, readonly ResourceNode[]> = {
  lark: [
    { id: 'doc-product', name: '产品需求 · 资源与插件', kind: 'connector' },
    { id: 'doc-review', name: '交互评审记录', kind: 'connector' },
  ],
  'lark-contacts': [
    { id: 'contact-design', name: '设计协作组', kind: 'connector' },
    { id: 'contact-engineering', name: '工程协作组', kind: 'connector' },
  ],
  github: [
    { id: 'peers-touch', name: 'peers-touch/peers-touch', kind: 'connector' },
    { id: 'mcp-server', name: 'github/github-mcp-server', kind: 'connector' },
  ],
  'github-issues': [
    { id: 'issue-246', name: '#246 · 资源选择与输入上下文', kind: 'connector' },
    { id: 'issue-247', name: '#247 · 插件连接状态', kind: 'connector' },
  ],
};
