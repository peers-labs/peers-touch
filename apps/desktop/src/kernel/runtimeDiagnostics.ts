import { invoke, type InvokeArgs, type InvokeOptions } from '@tauri-apps/api/core';

type Observation = {
  kind: string;
  operationId?: string;
  commandId?: string;
  command?: string;
  action?: string;
  page?: string;
  section?: string;
  outcome?: string;
  durationMs?: number;
  dropped?: number;
  frames?: Array<{ file: string; line: number; column: number }>;
};

let installed = false;
let heartbeatTimer: ReturnType<typeof setInterval> | undefined;
let heartbeatPending = false;
let dropped = 0;
let inFlight = 0;
let interactions = new WeakMap<Event, string>();
const listeners: Array<() => void> = [];
let generation = 0;
let boundOperation: string | undefined;

/** Capture causality at the initiating event, before a timer or queue runs. */
export function bindRuntimeOperation<T extends unknown[], R>(action: (...args: T) => R): (...args: T) => R {
  const event = typeof window === 'object' ? window.event : undefined;
  const operation = boundOperation ?? (event && interactions.get(event));
  const owner = generation;
  return (...args) => {
    const previous = boundOperation;
    boundOperation = installed && owner === generation ? operation : undefined;
    try { return action(...args); } finally { boundOperation = previous; }
  };
}

function id(): string {
  return crypto.randomUUID();
}

function stableId(value: string | null): string | undefined {
  return value && /^[A-Za-z0-9_.:-]{1,80}$/.test(value) ? value : undefined;
}

/** Stack locations only: discard exception text, URLs, query strings and paths. */
export function diagnosticErrorFrames(error: unknown): Observation['frames'] {
  if (!(error instanceof Error) || typeof error.stack !== 'string') return [];
  const frames: NonNullable<Observation['frames']> = [];
  for (const line of error.stack.slice(0, 16_384).split('\n').slice(0, 24)) {
    const location = line.match(/(?:\/|\\)([A-Za-z0-9_.-]{1,80}\.(?:[cm]?js|jsx|tsx?))(?:[?#][^\s)]*)?:(\d{1,7}):(\d{1,7})\)?$/);
    if (location) frames.push({ file: location[1], line: Number(location[2]), column: Number(location[3]) });
    if (frames.length === 12) break;
  }
  return frames;
}

export function recordRuntimeObservation(input: Observation): void {
  if (!installed) return;
  if (inFlight >= 64) { dropped += 1; return; }
  inFlight += 1;
  const owner = generation;
  // Each record crosses IPC immediately. A stalled JS timer must not hold the
  // preceding action in an unflushed frontend queue.
  void invoke('runtime_diagnostics_record', { input })
    .catch(() => { if (owner === generation) dropped += 1; })
    .finally(() => { if (owner === generation) inFlight -= 1; });
}

/** Keeps the ordinary Tauri promise, payload, options and result unchanged. */
export async function diagnosticInvoke<T>(
  command: string,
  args?: InvokeArgs,
  options?: InvokeOptions,
): Promise<T> {
  if (!installed || command.startsWith('runtime_diagnostics_')) {
    return options === undefined ? invoke<T>(command, args) : invoke<T>(command, args, options);
  }
  // WebKit exposes the Event currently being dispatched. Match its identity,
  // never a recent-click time window that could capture background work.
  const event = typeof window === 'object' ? window.event : undefined;
  const operationId = boundOperation ?? (event && interactions.get(event)) ?? id();
  const commandId = id();
  const sourceHeaders = options?.headers;
  const headers = new Headers(sourceHeaders && !(Symbol.iterator in Object(sourceHeaders))
    ? Object.entries(sourceHeaders) : sourceHeaders);
  headers.set('x-peers-operation-id', operationId);
  headers.set('x-peers-command-id', commandId);
  const started = performance.now();
  recordRuntimeObservation({ kind: 'command_started', operationId, commandId, command });
  try {
    const result = await invoke<T>(command, args, {
      ...options,
      headers,
    });
    recordRuntimeObservation({ kind: 'command_completed', operationId, commandId, command,
      outcome: typeof result === 'object' && result !== null && 'ok' in result && result.ok === false
        ? 'rejected' : 'completed', durationMs: performance.now() - started });
    return result;
  } catch (error) {
    recordRuntimeObservation({ kind: 'command_completed', operationId, commandId, command,
      outcome: 'ipc_error', durationMs: performance.now() - started });
    throw error;
  }
}

function observeInteraction(event: Event): void {
  if (!(event.target instanceof Element)) return;
  const operationId = id();
  interactions.set(event, operationId);
  // Never capture input values, DOM text, accessible names or arbitrary URLs.
  const control = event.target.closest('[data-action-id], [data-ui-action]');
  const action = stableId(control?.getAttribute('data-action-id')
    ?? control?.getAttribute('data-ui-action') ?? null);
  const section = stableId(event.target.closest('[data-settings-section]')?.getAttribute('data-settings-section') ?? null);
  recordRuntimeObservation({ kind: 'interaction', operationId,
    action: action ?? event.type, section });
}

function heartbeat(): void {
  if (heartbeatPending) return;
  heartbeatPending = true;
  const owner = generation;
  void invoke('runtime_diagnostics_heartbeat', { visible: document.visibilityState === 'visible' })
    .catch(() => { if (owner === generation) dropped += 1; })
    .finally(() => { if (owner === generation) heartbeatPending = false; });
  if (dropped > 0) recordRuntimeObservation({ kind: 'frontend_dropped', dropped });
}

export function installRuntimeDiagnostics(): void {
  if (installed) return;
  installed = true;
  for (const event of ['click', 'input', 'change', 'submit']) {
    document.addEventListener(event, observeInteraction, true);
    listeners.push(() => document.removeEventListener(event, observeInteraction, true));
  }
  document.addEventListener('visibilitychange', heartbeat);
  listeners.push(() => document.removeEventListener('visibilitychange', heartbeat));
  heartbeatTimer = setInterval(heartbeat, 1_000);
  heartbeat();
}

export function teardownRuntimeDiagnostics(): void {
  installed = false;
  generation += 1;
  inFlight = 0;
  heartbeatPending = false;
  dropped = 0;
  if (heartbeatTimer) clearInterval(heartbeatTimer);
  heartbeatTimer = undefined;
  listeners.splice(0).forEach(remove => remove());
  interactions = new WeakMap<Event, string>();
  boundOperation = undefined;
}
