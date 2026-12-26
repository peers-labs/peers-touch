import type { InterventionRequest, PermissionMode } from './intervention-model';

export const WORKSPACE_ROOT = '~/code/peers-agent';

export type ScenarioId = 'write' | 'edit' | 'shell' | 'outofroot' | 'blacklist' | 'batch';
export type RuntimeId = 'dm' | 'cli';

export interface ScenarioFixture {
  scenario: ScenarioId;
  mode: PermissionMode;
  requests: InterventionRequest[];
}

function dmBase(partial: Partial<InterventionRequest> & Pick<InterventionRequest, 'id' | 'ordinal' | 'capability' | 'family' | 'toolLabel' | 'body'>): InterventionRequest {
  return {
    batchId: 'batch-demo',
    runtime: 'DIRECT_MODEL',
    adapter: 'direct-model',
    source: 'peers_capability',
    root: WORKSPACE_ROOT,
    risk: 'normal',
    rememberable: true,
    scopeOptions: ['ONCE', 'SESSION', 'WORKSPACE'],
    ...partial,
  };
}

function cliBase(partial: Partial<InterventionRequest> & Pick<InterventionRequest, 'id' | 'ordinal' | 'capability' | 'family' | 'toolLabel' | 'body'>): InterventionRequest {
  return dmBase({
    runtime: 'EXTERNAL_CLI',
    adapter: 'trae',
    source: 'cli_builtin',
    vendor: 'TRAE CLI',
    scopeOptions: ['ONCE', 'SESSION', 'WORKSPACE'],
    ...partial,
  });
}

const writePreview = [
  "import type { PolicyContext, Verdict } from './intervention-model';",
  '',
  'export function decide(call: ToolCall, ctx: PolicyContext): Verdict {',
  '  if (matchesBlacklist(call)) return \'deny\';',
  '  if (isOutOfRoot(call, ctx.root)) return \'deny\';',
  '  return evaluateIntervention(call, ctx);',
  '}',
];

function writeRequest(ordinal: number, runtime: RuntimeId, batchId = 'batch-demo', idPrefix = 'w'): InterventionRequest {
  const base = runtime === 'dm' ? dmBase : cliBase;
  return base({
    id: `${idPrefix}-${ordinal}`,
    batchId,
    ordinal,
    capability: runtime === 'dm' ? 'local_file_write' : 'Write',
    family: 'file',
    toolLabel: runtime === 'dm' ? 'local_file_write' : 'Write',
    body: 'write',
    path: `${WORKSPACE_ROOT}/src/agent/permission/decide.ts`,
    breadcrumb: ['src', 'agent', 'permission', 'decide.ts'],
    charCount: 486,
    preview: writePreview,
  });
}

function editRequest(ordinal: number, runtime: RuntimeId, batchId = 'batch-demo'): InterventionRequest {
  const base = runtime === 'dm' ? dmBase : cliBase;
  return base({
    id: `e-${ordinal}`,
    batchId,
    ordinal,
    capability: runtime === 'dm' ? 'local_file_edit' : 'Edit',
    family: 'file',
    toolLabel: runtime === 'dm' ? 'local_file_edit' : 'Edit',
    body: 'edit',
    path: `${WORKSPACE_ROOT}/apps/desktop/src/components/composer/WorkspaceSelector.tsx`,
    breadcrumb: ['apps', 'desktop', 'components', 'composer', 'WorkspaceSelector.tsx'],
    matchCount: 2,
    diff: {
      added: 12,
      removed: 4,
      hunks: [
        {
          header: '@@ -120,7 +120,11 @@ convergeToolApprovals',
          lines: [
            { type: 'ctx', text: 'const next = { ...current };' },
            { type: 'del', text: "- next.filesystem = fullAccess ? 'AUTO' : 'MANUAL';" },
            { type: 'del', text: "- next.shell = fullAccess ? 'AUTO' : 'MANUAL';" },
            { type: 'add', text: "+ next.filesystemWrite = mode === 'ask' ? 'MANUAL' : 'AUTO';" },
            { type: 'add', text: "+ next.filesystemRead = 'AUTO';" },
            { type: 'add', text: "+ next.shell = mode === 'trustedWorkspace' ? 'AUTO' : 'MANUAL';" },
            { type: 'ctx', text: 'return next;' },
          ],
        },
      ],
    },
  });
}

function shellRequest(ordinal: number, runtime: RuntimeId): InterventionRequest {
  const base = runtime === 'dm' ? dmBase : cliBase;
  return base({
    id: `s-${ordinal}`,
    ordinal,
    capability: runtime === 'dm' ? 'local_shell_exec' : 'Bash',
    family: 'shell',
    toolLabel: runtime === 'dm' ? 'local_shell_exec' : 'Bash',
    body: 'shell',
    command: 'pnpm vitest run src/agent/permission --reporter=dot',
    timeoutSec: 120,
    env: [['CI', 'true'], ['NODE_ENV', 'test']],
    allowlisted: false,
  });
}

function outOfRootRequest(runtime: RuntimeId): InterventionRequest {
  const base = runtime === 'dm' ? dmBase : cliBase;
  return base({
    id: 'oor-1',
    ordinal: 1,
    capability: runtime === 'dm' ? 'local_file_read' : 'Read',
    family: 'file',
    toolLabel: runtime === 'dm' ? 'local_file_read' : 'Read',
    body: 'read',
    path: '~/Documents/weekly-notes.md',
    breadcrumb: ['Documents', 'weekly-notes.md'],
    risk: 'out-of-root',
    rememberable: false,
    preview: ['# Weekly notes', '', 'read from outside the activated workspace root.'],
  });
}

function blacklistRequest(runtime: RuntimeId): InterventionRequest {
  const base = runtime === 'dm' ? dmBase : cliBase;
  return base({
    id: 'bl-1',
    ordinal: 1,
    capability: runtime === 'dm' ? 'local_shell_exec' : 'Bash',
    family: 'shell',
    toolLabel: runtime === 'dm' ? 'local_shell_exec' : 'Bash',
    body: 'shell',
    command: 'sudo rm -rf / --no-preserve-root',
    timeoutSec: 30,
    risk: 'blacklist',
    blacklistRule: 'destructive system command (rm -rf /)',
    rememberable: false,
  });
}

function batchRequests(runtime: RuntimeId, size: number): InterventionRequest[] {
  // Parallel siblings live in one resource prefix so a SESSION remember can
  // cover them via the batch re-audit (the §3.6.4 sibling-coverage case).
  const files = ['decide.ts', 'policy.ts', 'types.ts', 'audit.ts'];
  const requests: InterventionRequest[] = [];
  for (let i = 0; i < size; i += 1) {
    const fileName = files[i] ?? `module-${i}.ts`;
    const base = runtime === 'dm' ? dmBase : cliBase;
    const isEdit = i === 2;
    requests.push(base({
      id: `batch-${i + 1}`,
      batchId: 'batch-parallel',
      ordinal: i + 1,
      capability: runtime === 'dm' ? (isEdit ? 'local_file_edit' : 'local_file_write') : isEdit ? 'Edit' : 'Write',
      family: 'file',
      toolLabel: runtime === 'dm' ? (isEdit ? 'local_file_edit' : 'local_file_write') : isEdit ? 'Edit' : 'Write',
      body: isEdit ? 'edit' : 'write',
      path: `${WORKSPACE_ROOT}/src/agent/permission/${fileName}`,
      breadcrumb: ['src', 'agent', 'permission', fileName],
      charCount: 320 + i * 40,
      preview: writePreview,
      ...(isEdit ? {
        matchCount: 1,
        diff: {
          added: 6,
          removed: 2,
          hunks: [{
            header: '@@ -18,5 +18,9 @@ grant matching',
            lines: [
              { type: 'ctx', text: 'if (grant.family !== call.family) return false;' },
              { type: 'add', text: '+ if (!isInsideRoot(target, grant.root)) return false;' },
              { type: 'del', text: '- return target.startsWith(prefix);' },
              { type: 'add', text: '+ return isInsideRoot(target, grant.root) && target.startsWith(prefix);' },
            ],
          }],
        },
      } : {}),
    }));
  }
  return requests;
}

export function buildScenario(
  scenario: ScenarioId,
  runtime: RuntimeId,
  batchSize = 3,
): ScenarioFixture {
  switch (scenario) {
    case 'write':
      return { scenario, mode: 'ask', requests: [writeRequest(1, runtime)] };
    case 'edit':
      return { scenario, mode: 'ask', requests: [editRequest(1, runtime)] };
    case 'shell':
      return { scenario, mode: 'ask', requests: [shellRequest(1, runtime)] };
    case 'outofroot':
      return { scenario, mode: 'ask', requests: [outOfRootRequest(runtime)] };
    case 'blacklist':
      return { scenario, mode: 'ask', requests: [blacklistRequest(runtime)] };
    case 'batch':
      return { scenario, mode: 'ask', requests: batchRequests(runtime, Math.max(2, Math.min(4, batchSize))) };
  }
}

/** A settled transcript record shown above the active intervention tray. */
export const settledToolRecord = {
  tool: 'local_file_edit',
  path: `${WORKSPACE_ROOT}/packages/ui/composite/src/agent-intervention/ApprovalChoiceRows.tsx`,
  added: 8,
  removed: 2,
  status: 'success' as const,
};
