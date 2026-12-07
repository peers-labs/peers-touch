export const HOOK_EVENTS = [
  'SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PermissionRequest',
  'PostToolUse', 'PostToolUseFailure', 'PreCompact', 'SubagentStart',
  'SubagentStop', 'Stop', 'SessionEnd',
] as const;
export type HookEvent = typeof HOOK_EVENTS[number];
export type HookRevision = string;
export type HookActionKind = 'command' | 'http' | 'model';
export const BLOCKING_HOOK_EVENTS: readonly HookEvent[] = [
  'UserPromptSubmit', 'PreToolUse', 'PermissionRequest', 'PreCompact', 'SubagentStop', 'Stop',
];

export interface HookAction {
  kind: HookActionKind;
  capabilityId: string;
  toolName: string;
  argumentsJson: string;
  modelKey: string;
  prompt: string;
  timeoutMs: number;
}
export interface HookDefinition {
  name: string;
  enabled: boolean;
  event: HookEvent;
  toolNames: string[];
  taskAttributes: Record<string, string>;
  executorRecordIds: string[];
  actions: HookAction[];
  order: number;
  failurePolicy: 'continue' | 'deny';
  global: boolean;
  required: boolean;
}
export interface HookRule {
  id: string;
  version: HookRevision;
  editable: boolean;
  definition: HookDefinition;
}
export interface HookAgent {
  id: string;
  name: string;
  version: HookRevision;
  editable: boolean;
  inheritGlobal: boolean;
  hookIds: string[];
}
export interface HookExecutor {
  recordId: string;
  label: string;
  events: readonly HookEvent[];
  blockingEvents: readonly HookEvent[];
}
export interface HookCapability {
  capabilityId: string;
  toolName: string;
  label: string;
  kinds: readonly ('command' | 'http')[];
  unavailableReason?: string;
}
export interface HookModel {
  key: string;
  label: string;
  unavailableReason?: string;
}
export interface HookToolCall {
  id: string;
  name: string;
  arguments: string;
  status: string;
  approvalId: string;
  decisionRevision: HookRevision;
  executionOwner: string;
  expiresAt?: string;
  error?: string;
}
export interface HookRun {
  id: string;
  hookId: string;
  hookVersion: HookRevision;
  event: HookEvent;
  status: string;
  conversationId: string;
  sessionId: string;
  turnId: string;
  executionLocation: string;
  startedAt: string;
  error?: string;
  toolCall?: HookToolCall;
}
export interface HookManagementView {
  rules: readonly HookRule[];
  agents: readonly HookAgent[];
  executors: readonly HookExecutor[];
  capabilities: readonly HookCapability[];
  models: readonly HookModel[];
  runs: readonly HookRun[];
  loading: boolean;
  error?: string;
  previewLabel?: string;
}
export interface HookManagementActions {
  save(id: string, expectedVersion: HookRevision, definition: HookDefinition): Promise<void>;
  remove(id: string, expectedVersion: HookRevision): Promise<void>;
  select(agentId: string, expectedVersion: HookRevision, inheritGlobal: boolean, hookIds: string[]): Promise<void>;
  decide(call: HookToolCall, approved: boolean): Promise<void>;
}
export type HookTranslate = (key: string, values?: Record<string, string | number>) => string;
export interface HookManagementSurfaceProps {
  view: HookManagementView;
  actions: HookManagementActions;
  t: HookTranslate;
}
