/**
 * Deterministic seed data for the Agent workbench docks.
 *
 * Every record mirrors a real production capability (workspace FS, device
 * browser, terminal sessions, station-owned memory review, conversation
 * branches) but is local and static: the prototype proves peers-ui can own
 * the surface, it never fakes the backend.
 */
import type {
  FileChange, FileNode, MemoryCandidate, OpenedFile,
  WorkbenchToolGroup, WorkbenchToolMeta,
} from './types';

/**
 * Tool groups rendered as divider-separated sections in the add menu.
 * `workspace` covers task information views, `session` covers execution and
 * conversation-state views; the order below is also the menu order.
 */
export const WORKBENCH_TOOL_GROUPS: readonly WorkbenchToolGroup[] = ['workspace', 'session'];

/** Single registry consumed by the floating rail, launcher, tab strip and add menu. */
export const WORKBENCH_TOOLS: readonly WorkbenchToolMeta[] = [
  { id: 'tasks', iconId: 'list-todo', labelKey: 'agent.wb.tool.tasks', descKey: 'agent.wb.desc.tasks', group: 'workspace' },
  { id: 'summary', iconId: 'list-checks', labelKey: 'agent.wb.tool.summary', descKey: 'agent.wb.desc.summary', group: 'workspace' },
  { id: 'file', iconId: 'folder-tree', labelKey: 'agent.wb.tool.file', descKey: 'agent.wb.desc.file', group: 'workspace' },
  { id: 'output', iconId: 'eye', labelKey: 'agent.wb.tool.output', descKey: 'agent.wb.desc.output', group: 'workspace', contextOnly: true },
  { id: 'browser', iconId: 'globe', labelKey: 'agent.wb.tool.browser', descKey: 'agent.wb.desc.browser', group: 'workspace' },
  { id: 'terminal', iconId: 'terminal', labelKey: 'agent.wb.tool.terminal', descKey: 'agent.wb.desc.terminal', group: 'session' },
  { id: 'memory', iconId: 'brain', labelKey: 'agent.wb.tool.memory', descKey: 'agent.wb.desc.memory', group: 'session' },
  { id: 'branches', iconId: 'git-branch', labelKey: 'agent.wb.tool.branches', descKey: 'agent.wb.desc.branches', group: 'session' },
  { id: 'schedule', iconId: 'clock', labelKey: 'agent.wb.tool.schedule', descKey: 'agent.wb.desc.schedule', group: 'session' },
];

export const WORKBENCH_ROOT_NAME = 'agent-task-workbench-20261102';

/* ---- file dock ------------------------------------------------------- */

export const SEED_FILE_TREE: readonly FileNode[] = [
  {
    path: 'apps', name: 'apps', isDir: true, children: [
      {
        path: 'apps/desktop', name: 'desktop', isDir: true, children: [
          {
            path: 'apps/desktop/src', name: 'src', isDir: true, children: [
              { path: 'apps/desktop/src/main.tsx', name: 'main.tsx', isDir: false, status: 'M' },
              { path: 'apps/desktop/src/runtime.ts', name: 'runtime.ts', isDir: false, status: '??' },
            ],
          },
        ],
      },
      { path: 'apps/station', name: 'station', isDir: true, status: 'R' },
    ],
  },
  {
    path: 'packages', name: 'packages', isDir: true, children: [
      {
        path: 'packages/ui', name: 'ui', isDir: true, children: [
          { path: 'packages/ui/terminal.tsx', name: 'terminal.tsx', isDir: false, status: 'A' },
        ],
      },
    ],
  },
  { path: 'model', name: 'model', isDir: true, status: 'M' },
  { path: 'AGENTS.md', name: 'AGENTS.md', isDir: false, status: 'M' },
  { path: 'pnpm-workspace.yaml', name: 'pnpm-workspace.yaml', isDir: false },
  { path: 'acceptance-matrix.md', name: 'acceptance-matrix.md', isDir: false, status: 'D' },
];

export const SEED_FILE_CHANGES: readonly FileChange[] = [
  { path: 'AGENTS.md', status: 'M' },
  { path: 'apps/desktop/src/main.tsx', status: 'M' },
  { path: 'apps/desktop/src/runtime.ts', status: '??' },
  { path: 'apps/station', status: 'R' },
  { path: 'model', status: 'M' },
  { path: 'packages/ui/terminal.tsx', status: 'A' },
  { path: 'acceptance-matrix.md', status: 'D' },
];

const OPENED_FILES: Record<string, OpenedFile> = {
  'apps/desktop/src/main.tsx': {
    path: 'apps/desktop/src/main.tsx',
    name: 'main.tsx',
    content: [
      "import { bootstrap } from './runtime';",
      "import { createRoot } from 'react-dom/client';",
      '',
      'const container = document.getElementById("root");',
      'createRoot(container).render(<App />);',
      'void bootstrap();',
    ].join('\n'),
    diffBefore: [
      "import { render } from 'react-dom';",
      '',
      'render(<App />, document.getElementById("root"));',
    ].join('\n'),
    diffAfter: [
      "import { bootstrap } from './runtime';",
      "import { createRoot } from 'react-dom/client';",
      '',
      'const container = document.getElementById("root");',
      'createRoot(container).render(<App />);',
      'void bootstrap();',
    ].join('\n'),
  },
  'packages/ui/terminal.tsx': {
    path: 'packages/ui/terminal.tsx',
    name: 'terminal.tsx',
    content: [
      'export function TerminalSurface({ lines, status }: Props) {',
      '  return <div role="log" aria-live="polite">{lines.map(renderLine)}</div>;',
      '}',
    ].join('\n'),
  },
  'AGENTS.md': {
    path: 'AGENTS.md',
    name: 'AGENTS.md',
    content: [
      '# AGENTS.md — Peers-Touch AI Agent Behavioral Guide',
      '',
      'Proto-first. No debug statements. No mocking. No hardcoded UI strings.',
    ].join('\n'),
  },
  'acceptance-matrix.md': {
    path: 'acceptance-matrix.md',
    name: 'acceptance-matrix.md',
    content: 'This tracked file is marked deleted in the working tree.',
  },
};

const FALLBACK_FILE: OpenedFile = {
  path: '',
  name: '',
  content: '',
};

export function openSeedFile(path: string): OpenedFile {
  const seeded = OPENED_FILES[path];
  if (seeded) return seeded;
  const node = findNode(SEED_FILE_TREE, path);
  return {
    ...FALLBACK_FILE,
    path,
    name: node?.name ?? path.split('/').pop() ?? path,
    content: [
      `// ${path}`,
      '// Seeded read-only preview: the prototype owns no real workspace FS transport.',
    ].join('\n'),
  };
}

export function findNode(nodes: readonly FileNode[], path: string): FileNode | null {
  for (const node of nodes) {
    if (node.path === path) return node;
    if (node.children) {
      const hit = findNode(node.children, path);
      if (hit) return hit;
    }
  }
  return null;
}

/* ---- memory dock ----------------------------------------------------- */

export const SEED_MEMORY_CANDIDATES: readonly MemoryCandidate[] = [
  {
    memoryId: 'mem-cand-1',
    layer: 'project',
    content: 'Agent workbench 右侧工作面默认宽度 420px，最小 260px，对话列保留 400px 地板。',
  },
  {
    memoryId: 'mem-cand-2',
    layer: 'user',
    content: '澄清决定必须回写消息模型，不能只停留在澄清卡本地 state。',
  },
  {
    memoryId: 'mem-cand-3',
    layer: 'session',
    content: 'streaming 中发送进入 FIFO 队列而非硬禁用，Stop 按钮始终可达。',
  },
];
