import { describe, expect, it, vi } from 'vitest';
import {
  FORWARDED_HOST_EVENTS,
  HOST_EVENT_TO_CANONICAL,
  HostEventBridge,
  canonicalHostEvent,
  type HostEventSource,
} from './hostEventBridge';

class FakeSource implements HostEventSource {
  private handler: ((event: { type: string; payload: unknown }) => void) | null = null;
  subscribeCalls: string[][] = [];
  unsubscribed = 0;

  subscribeMany(types: readonly string[], handler: (event: { type: string; payload: unknown }) => void) {
    this.subscribeCalls.push([...types]);
    this.handler = handler;
    return () => {
      this.unsubscribed += 1;
      this.handler = null;
    };
  }

  emit(type: string, payload: unknown) {
    this.handler?.({ type, payload });
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

describe('host→canonical mapping', () => {
  it('maps the social moment vocabulary unchanged', () => {
    expect(canonicalHostEvent('moment.created')).toBe('moment.created');
    expect(canonicalHostEvent('moment.commented')).toBe('moment.commented');
  });

  it('translates realtime/identity names to the OPP canonical families', () => {
    expect(canonicalHostEvent('realtime.message_received')).toBe('chat.message.received');
    expect(canonicalHostEvent('realtime.typing_state')).toBe('presence.typing');
    expect(canonicalHostEvent('realtime.presence_flip')).toBe('presence.changed');
    expect(canonicalHostEvent('auth.session_revoked')).toBe('auth.session.revoked');
  });

  it('does not forward host-internal events outside the D22 surface', () => {
    expect(canonicalHostEvent('agent.turn_stream_event')).toBeNull();
    expect(canonicalHostEvent('station.active_changed')).toBeNull();
    expect(canonicalHostEvent('navigation.requested')).toBeNull();
    expect(canonicalHostEvent('does.not.exist')).toBeNull();
  });

  it('keeps every mapped canonical name a legal dot-segment resource', () => {
    for (const canonical of Object.values(HOST_EVENT_TO_CANONICAL)) {
      expect(canonical).toMatch(/^[a-z0-9]+(\.[a-z0-9_]+)+$/);
    }
    expect(FORWARDED_HOST_EVENTS).toContain('moment.created');
  });
});

describe('HostEventBridge', () => {
  it('subscribes once per start and forwards mapped events to the sink', async () => {
    const source = new FakeSource();
    const ingest = vi.fn(async () => ({ delivered: 1 }));
    const bridge = new HostEventBridge(source, { ingest });
    bridge.start();
    bridge.start();
    expect(source.subscribeCalls).toHaveLength(1);

    source.emit('moment.commented', { id: 'm1' });
    await bridge.flushed();

    expect(ingest).toHaveBeenCalledWith('moment.commented', { id: 'm1' });
  });

  it('renames translated events before ingress', async () => {
    const source = new FakeSource();
    const ingest = vi.fn(async () => undefined);
    const bridge = new HostEventBridge(source, { ingest });
    bridge.start();

    source.emit('realtime.message_received', { messageId: 'x' });
    await bridge.flushed();

    expect(ingest).toHaveBeenCalledWith('chat.message.received', { messageId: 'x' });
  });

  it('drops unmapped events even though the source subscribed to the allowlist', async () => {
    const source = new FakeSource();
    const ingest = vi.fn(async () => undefined);
    const bridge = new HostEventBridge(source, { ingest });
    bridge.start();

    // FakeSource only delivers types it is told; simulate an out-of-surface event
    // by invoking the handler with an unmapped type directly.
    source.emit('agent.turn_stream_event', { secret: true });
    await bridge.flushed();
    expect(ingest).not.toHaveBeenCalled();
  });

  it('stops delivering after stop and releases the subscription', async () => {
    const source = new FakeSource();
    const ingest = vi.fn(async () => undefined);
    const bridge = new HostEventBridge(source, { ingest });
    bridge.start();
    bridge.stop();
    expect(source.unsubscribed).toBe(1);

    source.emit('moment.created', {});
    await bridge.flushed();
    expect(ingest).not.toHaveBeenCalled();
  });

  it('reports sink failures via onError and keeps processing later events', async () => {
    const source = new FakeSource();
    const errors: unknown[] = [];
    const ingest = vi
      .fn()
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce(undefined);
    const bridge = new HostEventBridge(source, { ingest }, { onError: (e) => errors.push(e) });
    bridge.start();

    source.emit('moment.created', { n: 1 });
    source.emit('moment.commented', { n: 2 });
    await bridge.flushed();

    expect(errors).toHaveLength(1);
    expect(String((errors[0] as Error).message)).toBe('boom');
    expect(ingest).toHaveBeenCalledTimes(2);
  });

  it('preserves delivery order across serialized ingress calls', async () => {
    const source = new FakeSource();
    const order: number[] = [];
    const first = deferred<void>();
    const ingest = vi.fn((_topic: string, payload: { seq: number }) => {
      if (payload.seq === 1) return first.promise.then(() => order.push(1));
      order.push(payload.seq);
      return Promise.resolve();
    });
    const bridge = new HostEventBridge(source, { ingest });
    bridge.start();

    source.emit('moment.created', { seq: 1 });
    source.emit('moment.commented', { seq: 2 });
    await Promise.resolve();
    first.resolve();
    await bridge.flushed();

    // Serialization means the second ingress waits for the first to settle.
    expect(order).toEqual([1, 2]);
  });
});
