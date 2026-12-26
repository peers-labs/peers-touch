/**
 * P0 intervention state machine and pure policy core.
 *
 * This is the prototype-side mirror of the Station `DecideIntervention`
 * contract described in the authoritative design
 * (docs/architecture/domains/agent/execution-plans/
 *  20261223-local-tool-default-access-and-permission-modes.md §3.6).
 *
 * The adjudication order is fixed and is the safety contract:
 *   security blacklist -> dynamic path/command audit -> grant
 *   -> mode policy -> default ask.
 * Blacklist and out-of-root containment can never be relaxed by a mode or a
 * grant. The batch sibling coverage (`isCoveredByRemember`) mirrors the
 * LobeHub `isCoveredByRemember` idea referenced by the P0 DoD.
 *
 * The module is intentionally framework-free and uses erasable TypeScript so
 * it runs under `node --test` without a bundler.
 */

export type PermissionMode = 'ask' | 'acceptEdits' | 'trustedWorkspace' | 'plan';
export type GrantScope = 'ONCE' | 'SESSION' | 'WORKSPACE';
export type RuntimeKind = 'DIRECT_MODEL' | 'EXTERNAL_CLI';
export type AdapterId =
  | 'direct-model'
  | 'trae'
  | 'claude'
  | 'codex'
  | 'cursor'
  | 'opencode';
export type CallSource = 'peers_capability' | 'cli_builtin' | 'mcp';
export type BodyKind = 'write' | 'edit' | 'read' | 'shell';
export type RiskClass = 'normal' | 'out-of-root' | 'blacklist';
export type ChoiceId = 'once' | 'remember' | 'reject';
export type Verdict = 'allow' | 'ask' | 'deny';

export interface DiffLine {
  type: 'add' | 'del' | 'ctx';
  text: string;
}

export interface DiffHunk {
  header: string;
  lines: DiffLine[];
}

export interface DiffStat {
  added: number;
  removed: number;
  hunks: DiffHunk[];
}

export interface InterventionRequest {
  id: string;
  batchId: string;
  ordinal: number;
  /** Stable capability id, e.g. local_file_write / local_shell_exec. */
  capability: string;
  /** Coarse family used by grant matching. */
  family: 'file' | 'shell';
  toolLabel: string;
  body: BodyKind;
  runtime: RuntimeKind;
  adapter: AdapterId;
  source: CallSource;
  /** Canonical authorized workspace root (display form, tilde allowed). */
  root: string;
  /** Target path for file calls, display form. */
  path?: string;
  breadcrumb?: string[];
  charCount?: number;
  preview?: string[];
  diff?: DiffStat;
  /** Multiple matches inside one file (edit ambiguity). */
  matchCount?: number;
  command?: string;
  timeoutSec?: number;
  env?: Array<[string, string]>;
  allowlisted?: boolean;
  risk: RiskClass;
  /** Human-readable blacklist rule that fired. */
  blacklistRule?: string;
  /** Scopes the runtime adapter can actually honor for this call. */
  scopeOptions: GrantScope[];
  /** Remember is withheld for blacklist / credential / always-audit calls. */
  rememberable: boolean;
  /** Vendor display name for CLI built-in tools. */
  vendor?: string;
}

export interface Grant {
  scope: Exclude<GrantScope, 'ONCE'>;
  family: 'file' | 'shell';
  root: string;
  /** File: normalized directory prefix. Shell: argv fingerprint. */
  prefix?: string;
  fingerprint?: string;
  capability?: string;
}

export interface DecisionRecord {
  requestId: string;
  outcome: 'allow' | 'deny';
  scope?: GrantScope;
  reason?: string;
  /** Set when the decision was produced by batch sibling coverage. */
  coveredByRequestId?: string;
  modeAfter?: PermissionMode;
}

export interface PolicyContext {
  mode: PermissionMode;
  grants: Grant[];
}

/** Normalize a display path for prefix comparison (no home expansion here). */
export function normalizePath(path: string): string {
  return path.replace(/\/+$/, '');
}

export function parentDir(path: string): string {
  const normalized = normalizePath(path);
  const index = normalized.lastIndexOf('/');
  return index <= 0 ? normalized : normalized.slice(0, index);
}

/**
 * Stable, order-sensitive argv fingerprint for shell commands. Volatile
 * leading env assignments are stripped; the demo keeps the command tokens.
 */
export function commandFingerprint(command: string): string {
  const tokens = command
    .trim()
    .split(/\s+/)
    .filter((token) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(token));
  return tokens.slice(0, 3).join(' ');
}

/**
 * Security blacklist. These rules are evaluated FIRST and can never be
 * overridden by mode, grant, or human "allow" (fail-closed containment).
 */
export function matchesBlacklist(request: InterventionRequest): string | null {
  if (request.risk === 'blacklist') return request.blacklistRule ?? 'security-blacklist';
  if (request.body === 'shell' && request.command) {
    const cmd = request.command.replace(/\s+/g, ' ').trim();
    if (/rm\s+(-[a-zA-Z]*r[a-zA-Z]*f|-[a-zA-Z]*f[a-zA-Z]*r|--recursive\s+--force|--no-preserve-root)/.test(cmd)
      || /rm\s+-rf?\s+\/(\s|$)/.test(cmd)
      || /mkfs\./.test(cmd)
      || /dd\s+if=.*of=\/dev\//.test(cmd)) {
      return 'destructive system command (rm -rf / / mkfs / dd)';
    }
  }
  if (request.path && /(^|\/)\.ssh\/(id_|authorized_keys|config)/.test(request.path)) {
    return 'credential file (.ssh) — remember withheld';
  }
  return null;
}

/** A grant must never enlarge the authorized root. */
export function grantCoversRequest(request: InterventionRequest, grant: Grant): boolean {
  if (grant.family !== request.family) return false;
  if (normalizePath(grant.root) !== normalizePath(request.root)) return false;

  if (request.family === 'file') {
    if (!request.path || !grant.prefix) return false;
    const target = normalizePath(request.path);
    const prefix = normalizePath(grant.prefix);
    return target === prefix || target.startsWith(`${prefix}/`);
  }

  if (request.family === 'shell') {
    if (!request.command || !grant.fingerprint) return false;
    return commandFingerprint(request.command) === grant.fingerprint;
  }
  return false;
}

/**
 * Remember coverage for a sibling call. Blacklist and out-of-root calls are
 * never covered; coverage stays inside the same canonical root.
 */
export function isCoveredByRemember(request: InterventionRequest, grant: Grant): boolean {
  if (request.risk === 'blacklist') return false;
  if (request.risk === 'out-of-root') return false;
  return grantCoversRequest(request, grant);
}

function findMatchingGrant(request: InterventionRequest, grants: Grant[]): Grant | undefined {
  return grants.find((grant) => isCoveredByRemember(request, grant));
}

/**
 * Pure adjudication. Order is fixed: blacklist -> boundary audit -> grant ->
 * mode policy -> default ask. `audits` reserved for dynamic path/command
 * audits (always > required > never); prototype models the boundary via risk.
 */
export function evaluateIntervention(
  request: InterventionRequest,
  context: PolicyContext,
): Verdict {
  // 1. Security blacklist is absolute and first.
  if (matchesBlacklist(request)) return 'deny';

  // 2. Boundary audit: out-of-root writes are hard containment denials.
  //    Out-of-root reads still require an explicit ONCE human decision.
  if (request.risk === 'out-of-root') {
    return request.body === 'read' ? 'ask' : 'deny';
  }

  // 3. Existing grants (WORKSPACE/SESSION) take effect.
  if (findMatchingGrant(request, context.grants)) return 'allow';

  // 4. Mode policy.
  switch (context.mode) {
    case 'plan':
      // Read-only until the plan is approved; writes/commands denied.
      return request.body === 'read' ? 'allow' : 'deny';
    case 'acceptEdits':
      if (request.body === 'write' || request.body === 'edit') return 'allow';
      // Shell/process stays explicit unless an allowlist hit is pre-approved.
      return request.body === 'shell' && request.allowlisted ? 'allow' : 'ask';
    case 'trustedWorkspace':
      if (request.body === 'write' || request.body === 'edit' || request.body === 'read') {
        return 'allow';
      }
      if (request.body === 'shell') {
        return request.allowlisted ? 'allow' : 'ask';
      }
      return 'ask';
    case 'ask':
    default:
      // Root-scoped reads do not interrupt in the ask posture either.
      if (request.body === 'read' && request.risk === 'normal') return 'allow';
      return 'ask';
  }
}

/** Build the grant produced by a remember choice. */
export function buildGrant(request: InterventionRequest, scope: Exclude<GrantScope, 'ONCE'>): Grant {
  if (request.family === 'file') {
    return {
      scope,
      family: 'file',
      root: request.root,
      // WORKSPACE trusts the whole canonical root; SESSION remembers the
      // closest common resource prefix (the file's parent directory).
      prefix: scope === 'WORKSPACE' ? request.root : parentDir(request.path ?? request.root),
      capability: request.capability,
    };
  }
  return {
    scope,
    family: 'shell',
    root: request.root,
    fingerprint: commandFingerprint(request.command ?? ''),
    capability: request.capability,
  };
}

export interface BatchCoverageResult {
  grants: Grant[];
  decisions: Record<string, DecisionRecord>;
  coveredIds: string[];
}

/**
 * Re-audit the batch's still-undecided siblings after a remember decision.
 * Covered siblings are auto-approved (fail-closed: uncovered remain pending).
 */
export function coverBatchSiblings(
  batch: InterventionRequest[],
  remembered: { requestId: string; scope: Exclude<GrantScope, 'ONCE'> },
  existingGrants: Grant[] = [],
): BatchCoverageResult {
  const source = batch.find((item) => item.id === remembered.requestId);
  const grants = [...existingGrants];
  const decisions: Record<string, DecisionRecord> = {};
  const coveredIds: string[] = [];
  if (!source) return { grants, decisions, coveredIds };

  const grant = buildGrant(source, remembered.scope);
  grants.push(grant);

  for (const sibling of batch) {
    if (sibling.id === source.id) continue;
    if (isCoveredByRemember(sibling, grant)) {
      decisions[sibling.id] = {
        requestId: sibling.id,
        outcome: 'allow',
        scope: remembered.scope,
        coveredByRequestId: source.id,
      };
      coveredIds.push(sibling.id);
    }
  }
  return { grants, decisions, coveredIds };
}

/** Keyboard selection model for the three numbered rows. */
export const CHOICE_ORDER: ChoiceId[] = ['once', 'remember', 'reject'];

export function moveChoice(current: ChoiceId, delta: -1 | 1): ChoiceId {
  const index = CHOICE_ORDER.indexOf(current);
  const next = (index + delta + CHOICE_ORDER.length) % CHOICE_ORDER.length;
  return CHOICE_ORDER[next];
}

/** Numeric key 1/2/3 maps directly to a row; other keys return null. */
export function choiceFromDigit(key: string): ChoiceId | null {
  if (key === '1') return 'once';
  if (key === '2') return 'remember';
  if (key === '3') return 'reject';
  return null;
}

/** Modes a runtime adapter can actually enforce; unsupported ones are hidden. */
export function supportedModesForAdapter(adapter: AdapterId): PermissionMode[] {
  switch (adapter) {
    case 'direct-model':
      return ['ask', 'acceptEdits', 'trustedWorkspace', 'plan'];
    case 'trae':
    case 'claude':
      // Tier 1 official bridges map all four postures.
      return ['ask', 'acceptEdits', 'trustedWorkspace', 'plan'];
    case 'codex':
    case 'opencode':
      // Tier 2: conservative; bypass-style trust is not promised.
      return ['ask', 'acceptEdits', 'plan'];
    case 'cursor':
      // Unverified vendor: only the Peers channel + ask/plan fence.
      return ['ask', 'plan'];
  }
}

export const MODE_META: Record<
  PermissionMode,
  { id: PermissionMode; titleKey: string; descKey: string }
> = {
  ask: { id: 'ask', titleKey: 'mode.ask.title', descKey: 'mode.ask.desc' },
  acceptEdits: { id: 'acceptEdits', titleKey: 'mode.acceptEdits.title', descKey: 'mode.acceptEdits.desc' },
  trustedWorkspace: {
    id: 'trustedWorkspace',
    titleKey: 'mode.trusted.title',
    descKey: 'mode.trusted.desc',
  },
  plan: { id: 'plan', titleKey: 'mode.plan.title', descKey: 'mode.plan.desc' },
};
