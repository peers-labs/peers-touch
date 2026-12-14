import type { MobileAuthSession } from '../features/auth/authSession';
import type { readAgentStream } from '../services/gateways/agentRealtime';
import type { MobileAgentCache } from '../services/gateways/agentCache';
import type { createAgentDrafts } from './agentDrafts';

export async function saveAgentDirectoryCursor(
  cache: Partial<MobileAgentCache>, drafts: ReturnType<typeof createAgentDrafts>,
  taskId: string, through: bigint, conversationId: string, current: () => boolean,
) {
  if (!taskId || !cache.saveTaskCursor || !current()) return;
  await cache.saveTaskCursor(taskId, through);
  if (current() && conversationId && drafts.get(conversationId)) await drafts.edit(conversationId, draft => {
    draft.directoryEventSequence = through;
  });
}

/** One session directory reader, independent of Task and Turn replay cursors. */
export function createAgentDirectoryEvents(stream: typeof readAgentStream) {
  let controller: AbortController | null = null;
  let refresh: ((name: string) => void) | null = null;
  return {
    start(session: MobileAuthSession, current: () => boolean,
      reconcile: (name: string) => void,
      report: (error: unknown) => void) {
      refresh = reconcile;
      if (controller && !controller.signal.aborted) return;
      const reader = new AbortController();
      controller = reader;
      void stream(session, { purpose: 'agent_directory' }, reader.signal, (name, payload) => {
        if (!current() || reader.signal.aborted || controller !== reader) return;
        if (name === 'error') throw new Error('mobile.agent.directoryStreamFailed');
        if (name !== 'connected') {
          if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
            throw new Error('mobile.agent.eventScopeMismatch');
          }
          const event = payload as Record<string, unknown>;
          if (event.actor_ptid !== session.actorRef.ptid || typeof event.agent_id !== 'string' || !event.agent_id) {
            throw new Error('mobile.agent.eventScopeMismatch');
          }
        }
        refresh?.(name);
      }).then(() => {
        if (current() && !reader.signal.aborted && controller === reader) {
          reader.abort(); controller = null;
          report(new Error('mobile.agent.directoryStreamFailed'));
        }
      }, error => {
        if (current() && !reader.signal.aborted && controller === reader) {
          reader.abort(); controller = null; report(error);
        }
      });
    },
    stop() { controller?.abort(); controller = null; refresh = null; },
  };
}
