/**
 * Prototype configuration contract, aligned to OpenCode 024a1462's current
 * packages/schema/src/mcp.ts. This describes configuration, not connectivity.
 */
export type McpProtocol = 'legacy' | 'auto' | '2026-07-28';
export type TimeoutStage = 'startup' | 'catalog' | 'execution';
export type McpTimeout = Partial<Record<TimeoutStage, number>>;
export interface McpOAuth {
  client_id?: string;
  client_secret?: string;
  scope?: string;
  callback_port?: number;
  redirect_uri?: string;
  auth_server_metadata_url?: string;
}
interface McpCommon {
  disabled?: boolean;
  codemode?: boolean;
  timeout?: McpTimeout;
  protocol?: McpProtocol;
  pool?: boolean;
}
export type McpConfig = McpCommon & (
  | { type: 'local'; command: string[]; cwd?: string; environment?: Record<string, string> }
  | { type: 'remote'; url: string; headers?: Record<string, string>; oauth?: McpOAuth | false }
);
export interface McpRecord {
  id: string;
  name: string;
  config: McpConfig;
  /** Fixture catalogs only, never a live discovery result. */
  tools: string[];
}
export interface DraftPair { id: string; key: string; value: string }
export interface DraftArgument { id: string; value: string }
let draftSequence = 0;
/** Works on the remote HTTP prototype origin, where randomUUID is unavailable. */
export function newMcpDraftId(): string { return `${Date.now()}-${++draftSequence}`; }
export interface McpDraft {
  name: string;
  type: 'local' | 'remote';
  command: string;
  args: DraftArgument[];
  cwd: string;
  environment: DraftPair[];
  url: string;
  headers: DraftPair[];
  auth: 'auto' | 'none' | 'custom';
  oauth: McpOAuth;
  enabled: boolean;
  codemode: boolean;
  timeout: Record<TimeoutStage, number | null>;
  protocol: McpProtocol;
  pool: boolean;
}
export function newDraftPair(): DraftPair {
  return { id: newMcpDraftId(), key: '', value: '' };
}
export function createMcpDraft(record?: McpRecord): McpDraft {
  const config = record?.config;
  const pairs = (values?: Record<string, string>): DraftPair[] =>
    Object.entries(values ?? {}).map(([key, value]) => ({ id: newMcpDraftId(), key, value }));
  return {
    name: record?.name ?? '', type: config?.type ?? 'local',
    command: config?.type === 'local' ? config.command[0] : '',
    args: config?.type === 'local' ? config.command.slice(1).map(value => ({ id: newMcpDraftId(), value })) : [],
    cwd: config?.type === 'local' ? config.cwd ?? '' : '',
    environment: pairs(config?.type === 'local' ? config.environment : undefined),
    url: config?.type === 'remote' ? config.url : '',
    headers: pairs(config?.type === 'remote' ? config.headers : undefined),
    auth: config?.type === 'remote' && config.oauth === false ? 'none'
      : config?.type === 'remote' && config.oauth ? 'custom' : 'auto',
    oauth: config?.type === 'remote' && config.oauth ? { ...config.oauth } : {},
    enabled: !config?.disabled, codemode: config?.codemode ?? true,
    timeout: {
      startup: config?.timeout?.startup ?? null,
      catalog: config?.timeout?.catalog ?? null,
      execution: config?.timeout?.execution ?? null,
    },
    protocol: config?.protocol ?? (config?.pool ? 'auto' : 'legacy'), pool: config?.pool ?? false,
  };
}
export type McpErrorCode = 'requiredName' | 'duplicateName' | 'requiredCommand'
  | 'invalidUrl' | 'invalidPair' | 'duplicateKey' | 'invalidHeader'
  | 'positiveInteger' | 'invalidPort' | 'poolProtocol';
export interface McpIssue { field: string; code: McpErrorCode }
function httpUrl(value: string): boolean {
  try { return ['http:', 'https:'].includes(new URL(value).protocol); } catch { return false; }
}
export function validateMcpDraft(draft: McpDraft, names: string[]): McpIssue[] {
  const issues: McpIssue[] = [];
  const add = (field: string, code: McpErrorCode) => issues.push({ field, code });
  if (!draft.name.trim()) add('name', 'requiredName');
  else if (names.some(name => name.toLocaleLowerCase() === draft.name.trim().toLocaleLowerCase())) add('name', 'duplicateName');
  const checkPairs = (field: 'environment' | 'headers') => {
    const seen = new Set<string>();
    for (const pair of draft[field]) {
      if (!pair.key.trim()) { add(field, 'invalidPair'); break; }
      const key = field === 'headers' ? pair.key.trim().toLowerCase() : pair.key.trim();
      if (seen.has(key)) { add(field, 'duplicateKey'); break; }
      if (field === 'headers' && (!/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(key) || /[\r\n]/.test(pair.value))) {
        add(field, 'invalidHeader'); break;
      }
      seen.add(key);
    }
  };
  if (draft.type === 'local') {
    if (!draft.command.trim() || /^https?:\/\//i.test(draft.command.trim())) add('command', 'requiredCommand');
    checkPairs('environment');
  } else {
    if (!httpUrl(draft.url.trim())) add('url', 'invalidUrl');
    checkPairs('headers');
    if (draft.auth === 'custom') {
      const port = draft.oauth.callback_port;
      if (port !== undefined && (!Number.isInteger(port) || port < 1 || port > 65535)) add('callback_port', 'invalidPort');
      if (draft.oauth.auth_server_metadata_url && !httpUrl(draft.oauth.auth_server_metadata_url)) add('auth_server_metadata_url', 'invalidUrl');
    }
  }
  for (const stage of ['startup', 'catalog', 'execution'] as const) {
    const value = draft.timeout[stage];
    if (value !== null && (!Number.isInteger(value) || value <= 0)) add(stage, 'positiveInteger');
  }
  if (draft.pool && draft.protocol === 'legacy') add('protocol', 'poolProtocol');
  return issues;
}
/** Lossless argv and map values; hidden inactive transport/auth drafts do not leak into the saved config. */
export function buildMcpConfig(draft: McpDraft): McpConfig {
  const map = (pairs: DraftPair[]) => Object.fromEntries(pairs.map(pair => [pair.key.trim(), pair.value]));
  const timeout = Object.fromEntries(Object.entries(draft.timeout).filter(([, value]) => value !== null)) as McpTimeout;
  const common: McpCommon = {
    disabled: !draft.enabled, codemode: draft.codemode,
    protocol: draft.protocol, pool: draft.pool,
    ...(Object.keys(timeout).length ? { timeout } : {}),
  };
  if (draft.type === 'local') return {
    ...common, type: 'local', command: [draft.command.trim(), ...draft.args.map(arg => arg.value)],
    ...(draft.cwd.trim() ? { cwd: draft.cwd.trim() } : {}),
    ...(draft.environment.length ? { environment: map(draft.environment) } : {}),
  };
  const oauth = Object.fromEntries(Object.entries(draft.oauth).filter(([, value]) => value !== undefined && value !== ''));
  return {
    ...common, type: 'remote', url: draft.url.trim(),
    ...(draft.headers.length ? { headers: map(draft.headers) } : {}),
    ...(draft.auth === 'none' ? { oauth: false } : draft.auth === 'custom' ? { oauth } : {}),
  };
}
export function mcpEndpoint(config: McpConfig): string {
  return config.type === 'remote' ? config.url
    : config.command.map(value => /\s|["']/.test(value) || !value ? JSON.stringify(value) : value).join(' ');
}
