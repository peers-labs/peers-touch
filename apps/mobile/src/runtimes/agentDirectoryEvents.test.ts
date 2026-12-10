import { describe, expect, it, vi } from 'vitest';
import type { MobileAuthSession } from '../features/auth/authSession';
import type { readAgentStream } from '../services/gateways/agentRealtime';
import { createAgentDirectoryEvents } from './agentDirectoryEvents';

function fixture() {
  const readers: { signal: AbortSignal; frame: Parameters<typeof readAgentStream>[3]; end(): void }[] = [];
  const stream = vi.fn<typeof readAgentStream>(async (_session, subscription, signal, frame) => {
    expect(subscription).toEqual({ purpose: 'agent_directory' });
    await new Promise<void>(end => { readers.push({ signal, frame, end }); });
  });
  const session = { actorRef: { ptid: 'actor' } } as MobileAuthSession;
  return { readers, stream, session, events: createAgentDirectoryEvents(stream) };
}

describe('original actor directory reader', () => {
  it('keeps one reader while the selected Task changes, without a Task cursor', () => {
    const { events, stream, session, readers } = fixture();
    const old = vi.fn(), current = vi.fn();
    events.start(session, () => true, old, vi.fn());
    events.start(session, () => true, current, vi.fn());
    readers[0].frame('agent.conversation.invalidated', { actor_ptid: 'actor', agent_id: 'seventh' });
    expect(stream).toHaveBeenCalledTimes(1);
    expect(old).not.toHaveBeenCalled();
    expect(current).toHaveBeenCalledTimes(1);
    events.stop();
    expect(readers[0].signal.aborted).toBe(true);
  });
  it('rejects foreign ownership and ignores late retired callbacks', () => {
    const { events, session, readers } = fixture();
    let active = true;
    const refresh = vi.fn();
    events.start(session, () => active, refresh, vi.fn());
    expect(() => readers[0].frame('agent.turn.completed', { actor_ptid: 'foreign', agent_id: 'a' })).toThrow();
    active = false;
    readers[0].frame('agent.turn.completed', { actor_ptid: 'actor', agent_id: 'a' });
    expect(refresh).not.toHaveBeenCalled();
    events.stop();
  });
  it('releases a naturally closed reader so reconciliation can reconnect', async () => {
    const { events, stream, session, readers } = fixture();
    const failure = vi.fn();
    events.start(session, () => true, vi.fn(), failure);
    readers[0].end();
    await vi.waitFor(() => expect(failure).toHaveBeenCalledTimes(1));
    events.start(session, () => true, vi.fn(), failure);
    expect(stream).toHaveBeenCalledTimes(2);
    events.stop();
  });
});
