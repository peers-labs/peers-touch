import { describe, expect, it, vi } from 'vitest';
import {
  HostEventBus,
  PluginEventWrapper,
  authorizeEventSubscription,
  eventPatternMatches,
  projectEventPayload,
  resourceMatches,
  type EventPrincipal,
  type Projection,
} from './plugin-event-wrapper';

function principal(overrides: Partial<EventPrincipal> = {}): EventPrincipal {
  return {
    pluginId: 'peers.storefront',
    trust: 'L0-official',
    capabilities: ['events.subscribe'],
    declaredResources: ['event.moment.*', 'event.task.*', 'event.chat.message.received', 'event.auth.*', 'event.presence.*'],
    grants: [
      { resource: 'event.moment.*' },
      { resource: 'event.task.*' },
      { resource: 'event.chat.message.received' },
      { resource: 'event.auth.*' },
      { resource: 'event.presence.*', allowHighFanout: false },
    ],
    consents: [],
    ...overrides,
  };
}

describe('segment-aware resource matching (D22)', () => {
  it('matches a single-segment wildcard', () => {
    expect(resourceMatches('event.moment.*', 'moment.commented')).toBe(true);
    expect(resourceMatches('event.moment.*', 'moment.created')).toBe(true);
  });

  it('does not treat a bare resource as a prefix', () => {
    expect(resourceMatches('event.moment', 'moment.commented')).toBe(false);
    expect(eventPatternMatches('moment', 'moment.commented')).toBe(false);
  });

  it('does not let a one-segment wildcard cross segment boundaries', () => {
    expect(resourceMatches('event.moment.*', 'moment')).toBe(false);
    expect(resourceMatches('event.moment.*', 'moment.admin.secret')).toBe(false);
    expect(resourceMatches('event.moment.*', 'moments.created')).toBe(false);
  });

  it('matches exact resources', () => {
    expect(resourceMatches('event.moment.commented', 'moment.commented')).toBe(true);
    expect(resourceMatches('event.moment.commented', 'moment.created')).toBe(false);
  });
});

describe('authorizeEventSubscription matrix (D22)', () => {
  it('allows L0 official full projection for a declared+granted normal event', () => {
    const decision = authorizeEventSubscription(principal(), { event: 'moment.commented', projection: 'full' });
    expect(decision).toMatchObject({ allowed: true, projection: 'full' });
  });

  it('denies when the bridge capability is missing', () => {
    const decision = authorizeEventSubscription(principal({ capabilities: [] }), { event: 'moment.commented' });
    expect(decision).toMatchObject({ allowed: false, reason: 'missing-capability' });
  });

  it('denies when the manifest did not declare the resource', () => {
    const decision = authorizeEventSubscription(
      principal({ declaredResources: ['event.task.*'] }),
      { event: 'moment.commented' },
    );
    expect(decision).toMatchObject({ allowed: false, reason: 'not-declared' });
  });

  it('denies when no owner grant covers the resource', () => {
    const decision = authorizeEventSubscription(principal({ grants: [] }), { event: 'moment.commented' });
    expect(decision).toMatchObject({ allowed: false, reason: 'no-grant' });
  });

  it('caps L1 at minimized even when full is requested', () => {
    const decision = authorizeEventSubscription(
      principal({ trust: 'L1-verified' }),
      { event: 'moment.commented', projection: 'full' },
    );
    expect(decision).toMatchObject({ allowed: true, projection: 'minimized' });
  });

  it('caps L2 at signal', () => {
    const decision = authorizeEventSubscription(
      principal({ trust: 'L2-community' }),
      { event: 'moment.commented', projection: 'minimized' },
    );
    expect(decision).toMatchObject({ allowed: true, projection: 'signal' });
  });

  it('caps L3 at signal', () => {
    const decision = authorizeEventSubscription(
      principal({ trust: 'L3-untrusted' }),
      { event: 'moment.commented', projection: 'full' },
    );
    expect(decision).toMatchObject({ allowed: true, projection: 'signal' });
  });

  it('elevates projection to full with explicit owner consent', () => {
    const decision = authorizeEventSubscription(
      principal({ trust: 'L1-verified', consents: ['event.moment.*'] }),
      { event: 'moment.commented', projection: 'full' },
    );
    expect(decision).toMatchObject({ allowed: true, projection: 'full' });
  });

  it('requires consent for sensitive events even for L0', () => {
    const decision = authorizeEventSubscription(principal(), { event: 'chat.message.received' });
    expect(decision).toMatchObject({ allowed: false, reason: 'consent-required' });
  });

  it('allows sensitive events after consent with full projection', () => {
    const decision = authorizeEventSubscription(
      principal({ consents: ['event.chat.message.received'] }),
      { event: 'chat.message.received', projection: 'full' },
    );
    expect(decision).toMatchObject({ allowed: true, projection: 'full' });
  });

  it('keeps a consent pattern within segment semantics', () => {
    // The exact resource is declared and granted, but the consent uses a bare
    // two-segment prefix which must NOT cover the three-segment event.
    const denied = authorizeEventSubscription(
      principal({ consents: ['event.chat.message'] }),
      { event: 'chat.message.received' },
    );
    expect(denied).toMatchObject({ allowed: false, reason: 'consent-required' });
  });

  it('closes high-fanout events unless the grant explicitly opts in', () => {
    const denied = authorizeEventSubscription(principal(), { event: 'presence.typing' });
    expect(denied).toMatchObject({ allowed: false, reason: 'high-fanout-disabled' });

    const allowed = authorizeEventSubscription(
      principal({
        grants: [{ resource: 'event.presence.*', allowHighFanout: true }],
        consents: ['event.presence.*'],
      }),
      { event: 'presence.typing', projection: 'full' },
    );
    // Even consented high-fanout is aggregated to a signal.
    expect(allowed).toMatchObject({ allowed: true, projection: 'signal' });
  });

  it('lets a grant narrow the trust ceiling', () => {
    const decision = authorizeEventSubscription(
      principal({ grants: [{ resource: 'event.moment.*', maxProjection: 'signal' }] }),
      { event: 'moment.commented', projection: 'full' },
    );
    expect(decision).toMatchObject({ allowed: true, projection: 'signal' });
  });
});

describe('projectEventPayload (D22)', () => {
  const payload = {
    id: 'm1', momentId: 'mom-9', actorId: 'u7',
    body: 'secret full text', content: { hidden: true },
  };

  it('full returns the payload unchanged', () => {
    expect(projectEventPayload('moment.commented', payload, 'full' as Projection)).toBe(payload);
  });

  it('minimized keeps only allow-listed identity fields', () => {
    expect(projectEventPayload('moment.commented', payload, 'minimized')).toEqual({
      type: 'moment.commented', id: 'm1', momentId: 'mom-9', actorId: 'u7',
    });
  });

  it('signal carries only the type', () => {
    expect(projectEventPayload('moment.commented', payload, 'signal')).toEqual({ type: 'moment.commented' });
  });

  it('minimized sensitive chat keeps message/conversation/sender ids only', () => {
    const out = projectEventPayload('chat.message.received', {
      messageId: 'msg1', conversationId: 'c1', senderId: 's1', text: 'hello',
    }, 'minimized');
    expect(out).toEqual({ type: 'chat.message.received', messageId: 'msg1', conversationId: 'c1', senderId: 's1' });
  });
});

describe('PluginEventWrapper lifecycle and delivery (D22)', () => {
  it('delivers a projected frame after an allowed subscription', () => {
    const bus = new HostEventBus();
    const wrapper = new PluginEventWrapper(bus, principal());
    const result = wrapper.subscribe({ event: 'moment.commented', projection: 'full' });
    expect(result.ok).toBe(true);

    bus.publish({ name: 'moment.commented', payload: { id: 'm1', body: 'hi' } });
    const frames = wrapper.drain();
    expect(frames).toHaveLength(1);
    expect(frames[0]).toMatchObject({ event: 'moment.commented', projection: 'full' });
    expect(frames[0].data).toMatchObject({ id: 'm1' });
  });

  it('does not subscribe the bus when authorization is denied', () => {
    const bus = new HostEventBus();
    const wrapper = new PluginEventWrapper(bus, principal({ grants: [] }));
    const result = wrapper.subscribe({ event: 'moment.commented' });
    expect(result.ok).toBe(false);
    expect(bus.listenerCount()).toBe(0);

    bus.publish({ name: 'moment.commented', payload: {} });
    expect(wrapper.drain()).toEqual([]);
  });

  it('is idempotent for the same resource within a session', () => {
    const bus = new HostEventBus();
    const wrapper = new PluginEventWrapper(bus, principal());
    const first = wrapper.subscribe({ event: 'task.completed' });
    const second = wrapper.subscribe({ event: 'task.completed' });
    expect(first.ok && second.ok).toBe(true);
    if (first.ok && second.ok) {
      expect(second.idempotent).toBe(true);
      expect(second.handleId).toBe(first.handleId);
    }
    expect(bus.listenerCount()).toBe(1);
  });

  it('unsubscribe stops delivery', () => {
    const bus = new HostEventBus();
    const wrapper = new PluginEventWrapper(bus, principal());
    wrapper.subscribe({ event: 'task.completed' });
    wrapper.unsubscribe('task.completed');
    bus.publish({ name: 'task.completed', payload: { taskId: 't1' } });
    expect(wrapper.drain()).toEqual([]);
    expect(bus.listenerCount()).toBe(0);
  });

  it('dispose releases all handlers and rejects new subscriptions', () => {
    const bus = new HostEventBus();
    const wrapper = new PluginEventWrapper(bus, principal());
    wrapper.subscribe({ event: 'task.completed' });
    wrapper.dispose();
    expect(bus.listenerCount()).toBe(0);
    const result = wrapper.subscribe({ event: 'task.completed' });
    expect(result).toMatchObject({ ok: false, reason: 'disposed' });
  });

  it('enforces the per-session subscription cap', () => {
    const bus = new HostEventBus();
    const wrapper = new PluginEventWrapper(bus, principal(), { maxSubscriptions: 1 });
    expect(wrapper.subscribe({ event: 'task.completed' }).ok).toBe(true);
    // Different event but the principal only grants task/moment etc. Use moment.
    const second = wrapper.subscribe({ event: 'moment.created' });
    expect(second).toMatchObject({ ok: false, reason: 'limit-exceeded' });
  });

  it('records allow and deny audit entries', () => {
    const audit = vi.fn();
    const bus = new HostEventBus();
    const wrapper = new PluginEventWrapper(bus, principal({ grants: [] }), { onAudit: audit });
    wrapper.subscribe({ event: 'moment.commented' });
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'deny', reason: 'no-grant' }));
  });
});

describe('PluginEventWrapper backpressure (D22)', () => {
  function setup(capacity = 3) {
    const bus = new HostEventBus();
    const wrapper = new PluginEventWrapper(bus, principal(), { queueCapacity: capacity });
    wrapper.subscribe({ event: 'task.completed', projection: 'full' });
    return { bus, wrapper };
  }

  it('drops oldest non-critical frames and emits a lag signal', () => {
    const { bus, wrapper } = setup(3);
    for (let i = 1; i <= 6; i += 1) {
      bus.publish({ name: 'task.completed', payload: { taskId: `t${i}` } });
    }
    const stats = wrapper.getStats();
    expect(stats.dropped).toBe(3);

    const frames = wrapper.drain();
    // First frame is the coalesced lag signal, followed by the newest 3.
    expect(frames[0]).toMatchObject({ event: 'event.lag', critical: true });
    expect(frames[0].data).toMatchObject({ dropped: 3 });
    const taskFrames = frames.slice(1);
    expect(taskFrames.map(f => (f.data as { taskId: string }).taskId)).toEqual(['t4', 't5', 't6']);
  });

  it('never drops critical frames onto the reliable lane', () => {
    const bus = new HostEventBus();
    const criticalPrincipal = principal({
      declaredResources: ['event.task.*', 'event.plugin.grant.revoked'],
      grants: [{ resource: 'event.task.*' }, { resource: 'event.plugin.grant.revoked' }],
    });
    const wrapper = new PluginEventWrapper(bus, criticalPrincipal, { queueCapacity: 2 });
    wrapper.subscribe({ event: 'task.completed', projection: 'full' });
    wrapper.subscribe({ event: 'plugin.grant.revoked', projection: 'full' });

    bus.publish({ name: 'task.completed', payload: { taskId: 't1' } });
    bus.publish({ name: 'task.completed', payload: { taskId: 't2' } });
    // Critical grant revocation uses a separate reliable lane.
    bus.publish({ name: 'plugin.grant.revoked', payload: { pluginId: 'peers.storefront' }, critical: true });

    const frames = wrapper.drain();
    expect(frames.find(f => f.event === 'plugin.grant.revoked')).toBeDefined();
    expect(wrapper.getStats().dropped).toBe(0);
  });
});
