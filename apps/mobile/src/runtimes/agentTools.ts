import type { AgentGateway } from '../services/gateways/agentGateway';
import { AgentGatewayError } from '../services/gateways/agentGateway';
import type { BrowserSession } from '../gen/proto/domain/agent/browser_session_pb';
import { ExecutionTarget } from '../gen/proto/domain/agent/execution_target_pb';
import { TerminalSessionStatus, type TerminalSession } from '../gen/proto/domain/agent/terminal_session_pb';
import type { TurnStreamEvent } from '../gen/proto/domain/agent/turn_stream_pb';

export interface AgentToolViewTarget {
  kind: 'browser' | 'terminal'; sessionId: string; conversationId: string; turnId: string;
  attemptId: string; toolCallId: string; sequence: string; resultSequence?: string;
}
export interface AgentToolViewSnapshot {
  target: AgentToolViewTarget; phase: 'loading' | 'ready' | 'failed'; error: string;
  browser?: BrowserSession; terminal?: TerminalSession;
  output?: { text: string; cursor: bigint; truncated: boolean; status: TerminalSessionStatus; exitCode?: number };
}
const object = (value: unknown): Record<string, unknown> | undefined =>
  !!value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
const parse = (text: string) => { try { return text.length <= 1024 * 1024 ? object(JSON.parse(text)) : undefined; } catch { return undefined; } };

/** Viewing requires an original recorded session locator. A caller-supplied
 * session ID, another Topic, retired account or stale result cannot start reads.
 * Only one selected read is retained; no timer, PTY writer or executor exists. */
export function originalAgentToolView(target: AgentToolViewTarget, events: readonly TurnStreamEvent[]): boolean {
  if (!/^\d{1,20}$/.test(target.sequence) || !target.sessionId || target.sessionId.length > 160
    || (target.resultSequence && (!/^\d{1,20}$/.test(target.resultSequence)
      || BigInt(target.resultSequence) <= BigInt(target.sequence)))) return false;
  const matches = (event: TurnStreamEvent, sequence: string) => event.sequence.toString() === sequence
    && event.conversationId === target.conversationId && event.turnId === target.turnId && event.attemptId === target.attemptId;
  const call = events.find(event => matches(event, target.sequence) && event.payload.case === 'toolCall'
    && event.payload.value.toolCallId === target.toolCallId);
  if (call?.payload.case !== 'toolCall') return false;
  const name = call.payload.value.name;
  if (target.kind === 'browser' ? !['browser_navigate', 'browser_snapshot', 'browser_screenshot',
    'browser_click', 'browser_fill', 'browser_submit'].includes(name)
    : !['local_process_start', 'local_process_read', 'local_process_wait', 'local_process_stop'].includes(name)) return false;
  const args = parse(call.payload.value.arguments);
  if (target.resultSequence) {
    const receipt = events.find(event => matches(event, target.resultSequence!) && event.payload.case === 'toolResult'
      && event.payload.value.toolCallId === target.toolCallId);
    if (receipt?.payload.case !== 'toolResult') return false;
    const result = parse(receipt.payload.value.result);
    if (result && ('toolName' in result || 'callId' in result)
      && (result.toolName !== name || result.callId !== target.toolCallId)) return false;
    const output = result?.toolName === name && result?.callId === target.toolCallId ? object(result.output) : undefined;
    const recorded = target.kind === 'browser' ? result?.session_id : object(output?.process_identity)?.session_id;
    if (recorded !== undefined) return recorded === target.sessionId;
  }
  return args?.session_id === target.sessionId;
}

export function createAgentTools(owner: {
  active(): { gateway: AgentGateway; generation: number; signal: AbortSignal };
  current(generation: number): boolean;
  original(target: AgentToolViewTarget): boolean;
  publish(snapshot?: AgentToolViewSnapshot): void;
}) {
  let snapshot: AgentToolViewSnapshot | undefined;
  let revision = 0;
  let controller: AbortController | undefined;
  const publish = (next?: AgentToolViewSnapshot) => { snapshot = next; owner.publish(next); };
  const close = () => { revision++; controller?.abort(); controller = undefined; publish(); };
  async function read(target: AgentToolViewTarget, next = false) {
    target = { ...target };
    if (!owner.original(target)) throw new Error('mobile.agent.toolSourceUnavailable');
    const previous = snapshot;
    const cursor = next && previous?.target.sessionId === target.sessionId && previous.output ? previous.output.cursor : 0n;
    close();
    const active = owner.active(), selected = revision, local = new AbortController();
    controller = local;
    const abort = () => local.abort();
    active.signal.addEventListener('abort', abort, { once: true });
    const current = () => !local.signal.aborted && selected === revision && owner.current(active.generation) && owner.original(target);
    publish({ target, phase: 'loading', error: '' });
    try {
      if (target.kind === 'browser') {
        const response = await active.gateway.readBrowserSession(target.conversationId, target.sessionId, local.signal);
        if (!current()) return;
        const row = response.sessions[0];
        if (response.sessions.length !== 1 || !row || row.sessionId !== target.sessionId
          || row.conversationId !== target.conversationId || row.tabs.length > 64) throw new Error('invalid browser session');
        publish({ target, phase: 'ready', error: '', browser: row });
      } else {
        const response = await active.gateway.readTerminalSession(target.conversationId, target.sessionId, local.signal);
        if (!current()) return;
        const row = response.sessions[0];
        if (response.sessions.length !== 1 || !row || row.sessionId !== target.sessionId
          || row.conversationId !== target.conversationId) throw new Error('invalid terminal session');
        publish({ target, phase: 'ready', error: '', terminal: row });
        if (row.executionTarget !== ExecutionTarget.WORKSPACE_SANDBOX) return;
        const output = await active.gateway.readSandboxTerminal({ conversationId: target.conversationId,
          sessionId: target.sessionId, cursor, maxBytes: 16 * 1024 }, local.signal);
        if (!current()) return;
        if (output.data.length > 16 * 1024 || (output.nextCursor < cursor && !output.truncated)
          || ![TerminalSessionStatus.RUNNING, TerminalSessionStatus.EXITED, TerminalSessionStatus.KILLED,
            TerminalSessionStatus.UNKNOWN].includes(output.status)) throw new Error('invalid terminal output');
        publish({ target, phase: 'ready', error: '', terminal: row, output: {
          text: new TextDecoder().decode(output.data), cursor: output.nextCursor, truncated: output.truncated,
          status: output.status, exitCode: [TerminalSessionStatus.EXITED, TerminalSessionStatus.KILLED].includes(output.status)
            ? output.exitCode : undefined,
        } });
      }
    } catch (error) {
      if (current()) publish({ target, phase: 'failed', error: error instanceof AgentGatewayError && [403, 404].includes(error.response.status)
        ? '原工具会话已移除或不再可访问。' : '原执行端暂时无法读取，请恢复连接后重试。' });
    } finally {
      active.signal.removeEventListener('abort', abort);
      if (controller === local) controller = undefined;
    }
  }
  return { read, close, retry: () => snapshot ? read(snapshot.target) : Promise.resolve(),
    next: () => snapshot?.phase === 'ready' && snapshot.output ? read(snapshot.target, true) : Promise.resolve() };
}
