import type { AgentChatCache } from '@peers-touch/client-chat-core';
import { AgentSearchKind, type AgentSearchHit } from '../gen/proto/domain/agent/agent_search_pb';
import { AgentGatewayError, type AgentGateway } from '../services/gateways/agentGateway';
import type { MobileAuthSession } from '../features/auth/authSession';

export interface AgentSearchSnapshot {
  query: string;
  phase: 'idle' | 'loading' | 'ready' | 'failed';
  hits: readonly AgentSearchHit[];
  nextCursor: string;
  error: string;
}

type Active = {
  gateway: AgentGateway;
  cache: AgentChatCache;
  session: MobileAuthSession;
  generation: number;
  signal: AbortSignal;
};

/** Session-owned original query. Pages cannot issue a transcript scan or reuse
 * former-account hits. Next replaces one bounded result page. */
export function createAgentSearch(owner: {
  active(): Active;
  current(generation: number): boolean;
  publish(search: AgentSearchSnapshot): void;
}) {
  let snapshot: AgentSearchSnapshot = { query: '', phase: 'idle', hits: [], nextCursor: '', error: '' };
  let revision = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let reader: AbortController | undefined;
  const publish = (next: Partial<AgentSearchSnapshot>) => {
    snapshot = { ...snapshot, ...next };
    owner.publish(snapshot);
  };
  const stop = () => {
    revision++;
    if (timer) clearTimeout(timer);
    timer = undefined;
    reader?.abort();
    reader = undefined;
  };
  async function read(cursor = '') {
    let active: Active;
    try { active = owner.active(); }
    catch (error) {
      publish({ phase: 'failed', error: error instanceof Error ? error.message : 'mobile.agent.searchFailed' });
      return;
    }
    const currentRevision = revision;
    const query = snapshot.query;
    const controller = new AbortController();
    reader = controller;
    const abort = () => controller.abort();
    active.signal.addEventListener('abort', abort, { once: true });
    const current = () => owner.current(active.generation) && revision === currentRevision && !controller.signal.aborted;
    publish({ phase: 'loading', error: '' });
    try {
      const response = await active.gateway.searchHistory({ query, cursor, limit: 50 }, controller.signal);
      if (!current()) return;
      const keys = response.hits.map(hit => `${hit.kind}:${hit.agentId}:${hit.conversationId}:${hit.messageId}`);
      if (response.hits.length > 50 || new Set(keys).size !== keys.length ||
        response.hits.some(hit => !hit.agentId || hit.kind < AgentSearchKind.AGENT || hit.kind > AgentSearchKind.MESSAGE ||
          (hit.kind !== AgentSearchKind.AGENT && !hit.conversationId) ||
          (hit.kind === AgentSearchKind.MESSAGE && (!hit.messageId || hit.messageSeq < 1n || !hit.messageRevision))) ||
        response.hasMore !== !!response.nextCursor ||
        (response.hasMore && (!response.hits.length || response.nextCursor === cursor))) {
        throw new Error('mobile.agent.invalidSearchPage');
      }
      publish({ phase: 'ready', hits: response.hits, nextCursor: response.nextCursor, error: '' });
    } catch (error) {
      if (current()) publish({ phase: 'failed', error: error instanceof Error ? error.message : 'mobile.agent.requestFailed' });
    } finally {
      active.signal.removeEventListener('abort', abort);
      if (reader === controller) reader = undefined;
    }
  }
  return {
    query(value: string) {
      stop();
      const query = value.trim();
      publish({ query, phase: query ? 'loading' : 'idle', hits: [], nextCursor: '', error: '' });
      if (!query) return;
      if (Array.from(query).length > 128) {
        publish({ phase: 'failed', error: 'mobile.agent.searchTooLong' });
        return;
      }
      timer = setTimeout(() => { timer = undefined; void read(); }, 250);
    },
    next() {
      if (snapshot.phase !== 'ready' || !snapshot.nextCursor) return;
      stop();
      void read(snapshot.nextCursor);
    },
    retry() { stop(); if (snapshot.query) void read(); },
    reset() { stop(); publish({ query: '', phase: 'idle', hits: [], nextCursor: '', error: '' }); },
    async resolve(id: string) {
      const active = owner.active();
      const hit = snapshot.hits.find(item => `${item.kind}:${item.agentId}:${item.conversationId}:${item.messageId}` === id);
      if (!hit) throw new Error('mobile.agent.searchTargetUnavailable');
      const currentRevision = revision;
      const result = await active.gateway.resolveSearchHit(hit, active.signal).catch(error => {
        if (error instanceof AgentGatewayError && [403, 404, 409].includes(error.response.status)) {
          throw new Error('mobile.agent.searchTargetUnavailable');
        }
        throw error;
      });
      if (!owner.current(active.generation) || currentRevision !== revision) throw new Error('mobile.agent.scopeSuperseded');
      if (!result.hit || !result.agent || result.agent.agentId !== hit.agentId || result.hit.kind !== hit.kind ||
        (hit.kind !== AgentSearchKind.AGENT && (!result.conversation ||
          result.conversation.conversationId !== hit.conversationId ||
          result.conversation.agentId !== hit.agentId || result.conversation.actorPtid !== active.session.actorRef.ptid ||
          result.conversation.status === 'deleted')) ||
        (hit.kind === AgentSearchKind.MESSAGE && (result.hit.messageId !== hit.messageId ||
          result.hit.turnId !== hit.turnId || result.hit.messageSeq !== hit.messageSeq || result.hit.messageRevision !== hit.messageRevision))) {
        throw new Error('mobile.agent.searchTargetUnavailable');
      }
      return result;
    },
  };
}
