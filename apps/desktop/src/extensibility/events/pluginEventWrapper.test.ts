import { describe, expect, it, vi } from 'vitest';

import {
  denyAllAuthorizer,
  EventAuthorizerError,
  canonicalEventName,
  eventPatternMatches,
  eventResourceName,
  EventPolicyError,
  PluginEventWrapper,
  projectEventPayload,
  resourceMatches,
} from './index';
// The full TS decision matrix is a parity reference for the Rust PDP and is
// intentionally not part of the public production barrel.
import { authorizeEventDecision } from './eventPolicy';
import { LocalReferenceAuthorizer } from './authorizers';
import type {
  Authorizer,
  EventDecision,
  EventPolicyInput,
  EventSubscribeRequest,
  HostEvent,
  HostEventHandler,
  HostEventSource,
  PluginEventWrapperOptions,
} from './index';

/* ── Minimal in-memory host event source (test double) ─────────────── */

class MemoryHostEventSource implements HostEventSource {
  private handlers = new Set<HostEventHandler>();

  subscribe(handler: HostEventHandler): () => void {
    this.handlers.add(handler);
    return () => {
      this.handlers.delete(handler);
    };
  }

  publish(event: HostEvent): void {
    for (const handler of [...this.handlers]) handler(event);
  }

  listenerCount(): number {
    return this.handlers.size;
  }
}

/* ── Fixtures (mirror the prototype principal + Rust Harness) ──────── */

type BasePolicy = Omit<EventPolicyInput, 'event'>;

function basePolicy(overrides: Partial<BasePolicy> = {}): BasePolicy {
  return {
    pluginId: 'peers.storefront',
    trustTier: 0,
    capabilities: ['events.subscribe'],
    declaredResources: [
      'event.moment.*',
      'event.task.*',
      'event.chat.message.received',
      'event.auth.*',
      'event.presence.*',
    ],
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

function decide(event: string, overrides: Partial<BasePolicy> = {}) {
  return authorizeEventDecision({ ...basePolicy(overrides), event });
}

interface WrapperHarness {
  source: MemoryHostEventSource;
  wrapper: PluginEventWrapper;
}

function createHarness(
  overrides: {
    policy?: Partial<BasePolicy>;
    options?: Partial<PluginEventWrapperOptions>;
    authorizer?: Authorizer;
  } = {},
): WrapperHarness {
  const source = new MemoryHostEventSource();
  const authorizer =
    overrides.authorizer ?? new LocalReferenceAuthorizer(basePolicy(overrides.policy ?? {}));
  const wrapper = new PluginEventWrapper(source, authorizer, {
    pluginId: 'peers.storefront',
    ...overrides.options,
  });
  return { source, wrapper };
}

/* ── Segment-aware resource matching ────────────────────────────────── */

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
    expect(resourceMatches('event.moment.*', 'moment.created.extra')).toBe(false);
    expect(resourceMatches('event.moment.*', 'moments.created')).toBe(false);
  });

  it('matches exact resources', () => {
    expect(resourceMatches('event.moment.commented', 'moment.commented')).toBe(true);
    expect(resourceMatches('event.moment.commented', 'moment.created')).toBe(false);
  });

  it('normalizes trim/case and the event. prefix (lightweight TS mirror)', () => {
    expect(resourceMatches('  Event.Moment.*  ', 'Moment.Commented')).toBe(true);
    expect(resourceMatches('moment.*', 'MOMENT.CREATED')).toBe(true);
  });

  it('never matches malformed patterns or event names (fail closed)', () => {
    expect(resourceMatches('event.moment..', 'moment.created')).toBe(false);
    expect(resourceMatches('event..moment', 'moment.created')).toBe(false);
    expect(resourceMatches('event.moment.*', 'moment..created')).toBe(false);
  });

  it('canonicalizes event names idempotently and rejects illegal grammar', () => {
    expect(canonicalEventName('moment.created')).toBe('moment.created');
    expect(canonicalEventName('event.moment.created')).toBe('moment.created');
    expect(canonicalEventName('  Moment.Created ')).toBe('moment.created');
    expect(eventResourceName('moment.created')).toBe('event.moment.created');
    expect(eventResourceName('event.moment.created')).toBe('event.moment.created');

    for (const bad of ['', '   ', 'moment..created', '.moment.created', 'moment.created.', 'moment.*', 'a/b.c']) {
      expect(() => canonicalEventName(bad)).toThrow(EventPolicyError);
    }
  });
});

/* ── Authorization matrix ──────────────────────────────────────────── */

describe('authorizeEventDecision matrix (D22)', () => {
  it('allows L0 official full projection for a declared+granted normal event', () => {
    expect(decide('moment.commented', { requestedProjection: 'full' })).toMatchObject({
      allowed: true,
      projection: 'full',
      reason: 'ok',
      resource: 'event.moment.commented',
      matchedResource: 'event.moment.*',
    });
  });

  it('denies when the bridge capability is missing', () => {
    expect(decide('moment.commented', { capabilities: [] })).toMatchObject({
      allowed: false,
      reason: 'missing-capability',
      projection: 'signal',
    });
  });

  it('denies when the manifest did not declare the resource', () => {
    expect(decide('moment.commented', { declaredResources: ['event.task.*'] })).toMatchObject({
      allowed: false,
      reason: 'not-declared',
    });
  });

  it('denies when no owner grant covers the resource', () => {
    expect(decide('moment.commented', { grants: [] })).toMatchObject({
      allowed: false,
      reason: 'no-grant',
    });
  });

  it('caps L1 at minimized even when full is requested', () => {
    expect(
      decide('moment.commented', { trustTier: 1, requestedProjection: 'full' }),
    ).toMatchObject({ allowed: true, projection: 'minimized' });
  });

  it('caps L2 at signal', () => {
    expect(
      decide('moment.commented', { trustTier: 2, requestedProjection: 'minimized' }),
    ).toMatchObject({ allowed: true, projection: 'signal' });
  });

  it('caps L3 at signal', () => {
    expect(
      decide('moment.commented', { trustTier: 3, requestedProjection: 'full' }),
    ).toMatchObject({ allowed: true, projection: 'signal' });
  });

  it('fails closed to signal for an unknown trust tier', () => {
    expect(
      decide('moment.commented', { trustTier: 9, requestedProjection: 'full' }),
    ).toMatchObject({ allowed: true, projection: 'signal' });
  });

  it('elevates projection to full with explicit owner consent', () => {
    expect(
      decide('moment.commented', {
        trustTier: 1,
        consents: ['event.moment.*'],
        requestedProjection: 'full',
      }),
    ).toMatchObject({ allowed: true, projection: 'full' });
  });

  it('requires consent for sensitive events even for L0', () => {
    expect(decide('chat.message.received')).toMatchObject({
      allowed: false,
      reason: 'consent-required',
    });
  });

  it('allows sensitive events after consent with full projection', () => {
    expect(
      decide('chat.message.received', {
        consents: ['event.chat.message.received'],
        requestedProjection: 'full',
      }),
    ).toMatchObject({ allowed: true, projection: 'full' });
  });

  it('keeps a consent pattern within segment semantics', () => {
    expect(
      decide('chat.message.received', { consents: ['event.chat.message'] }),
    ).toMatchObject({ allowed: false, reason: 'consent-required' });
  });

  it('closes high-fanout events unless the grant explicitly opts in', () => {
    expect(decide('presence.typing')).toMatchObject({
      allowed: false,
      reason: 'high-fanout-disabled',
    });

    expect(
      decide('presence.typing', {
        grants: [{ resource: 'event.presence.*', allowHighFanout: true }],
        consents: ['event.presence.*'],
        requestedProjection: 'full',
      }),
    ).toMatchObject({ allowed: true, projection: 'signal' });
  });

  it('lets a grant narrow the trust ceiling', () => {
    expect(
      decide('moment.commented', {
        grants: [{ resource: 'event.moment.*', maxProjection: 'signal' }],
        requestedProjection: 'full',
      }),
    ).toMatchObject({ allowed: true, projection: 'signal' });
  });

  it('treats unknown event vocabulary as the strictest profile', () => {
    expect(decide('some.new.event')).toMatchObject({ allowed: false, reason: 'not-declared' });

    const covered = {
      declaredResources: ['event.*.*'],
      grants: [{ resource: 'event.*.*' }],
      requestedProjection: 'full' as const,
    };
    expect(decide('unknown.thing', covered)).toMatchObject({
      allowed: false,
      reason: 'consent-required',
    });
    expect(decide('unknown.thing', { ...covered, consents: ['event.*.*'] })).toMatchObject({
      allowed: true,
      projection: 'signal',
    });
  });

  it('classifies the auth identity family as consent-gated', () => {
    expect(resourceMatches('event.auth.*.*', 'auth.session.changed')).toBe(true);
    expect(resourceMatches('event.auth.*', 'auth.session.changed')).toBe(false);

    const exact = {
      declaredResources: ['event.auth.session.changed'],
      grants: [{ resource: 'event.auth.session.changed' }],
      requestedProjection: 'full' as const,
    };
    expect(decide('auth.session.changed', exact)).toMatchObject({
      allowed: false,
      reason: 'consent-required',
    });
    expect(decide('auth.session.changed', { ...exact, consents: ['event.auth.session.changed'] })).toMatchObject({
      allowed: true,
      projection: 'full',
    });
  });

  it('denies empty plugin identity and malformed event names with invalid-request', () => {
    expect(decide('moment.commented', { pluginId: '   ' })).toMatchObject({
      allowed: false,
      reason: 'invalid-request',
      resource: '',
    });
    for (const event of ['', '  ', 'moment..created', 'moment.*', 'a/b.c']) {
      expect(decide(event)).toMatchObject({ allowed: false, reason: 'invalid-request' });
    }
  });

  it('never lets a malformed grant pattern match', () => {
    expect(
      decide('moment.created', { grants: [{ resource: 'event.moment..' }] }),
    ).toMatchObject({ allowed: false, reason: 'no-grant' });
  });
});

/* ── Projection ────────────────────────────────────────────────────── */

describe('projectEventPayload (D22)', () => {
  const payload = {
    id: 'm1',
    momentId: 'mom-9',
    actorId: 'u7',
    body: 'secret full text',
    content: { hidden: true },
  };

  it('full returns the payload unchanged', () => {
    expect(projectEventPayload('moment.commented', payload, 'full')).toBe(payload);
  });

  it('minimized keeps only allow-listed identity fields', () => {
    expect(projectEventPayload('moment.commented', payload, 'minimized')).toEqual({
      type: 'moment.commented',
      id: 'm1',
      momentId: 'mom-9',
      actorId: 'u7',
    });
  });

  it('signal carries only the type', () => {
    expect(projectEventPayload('moment.commented', payload, 'signal')).toEqual({
      type: 'moment.commented',
    });
  });

  it('minimized sensitive chat keeps message/conversation/sender ids only', () => {
    expect(
      projectEventPayload('chat.message.received', {
        messageId: 'msg1',
        conversationId: 'c1',
        senderId: 's1',
        text: 'hello',
      }, 'minimized'),
    ).toEqual({
      type: 'chat.message.received',
      messageId: 'msg1',
      conversationId: 'c1',
      senderId: 's1',
    });
  });

  it('minimized unknown vocabulary keeps only the type (strict Rust default)', () => {
    expect(projectEventPayload('totally.unknown', { a: 1, b: 2 }, 'minimized')).toEqual({
      type: 'totally.unknown',
    });
  });

  it('omits allow-listed keys absent from the payload instead of inventing them', () => {
    expect(projectEventPayload('task.completed', { taskId: 't1' }, 'minimized')).toEqual({
      type: 'task.completed',
      taskId: 't1',
    });
  });
});

/* ── Authorizer seam ───────────────────────────────────────────────── */

describe('Authorizer seam', () => {
  it('denyAllAuthorizer fails closed and canonicalizes the resource', () => {
    expect(denyAllAuthorizer.authorize({ event: 'moment.commented' })).toMatchObject({
      allowed: false,
      reason: 'no-grant',
      projection: 'signal',
      resource: 'event.moment.commented',
    });
  });

  it('accepts an async authorizer (the future Tauri/Rust binding)', async () => {
    const asyncAuthorizer: Authorizer = {
      authorize: vi.fn(async (request: EventSubscribeRequest) => ({
        allowed: true,
        projection: 'signal' as const,
        reason: 'ok' as const,
        resource: `event.${request.event}`,
      })),
    };
    const { wrapper } = createHarness({ authorizer: asyncAuthorizer });
    const result = await wrapper.subscribe({ event: 'task.completed' });
    expect(result.ok).toBe(true);
    expect(asyncAuthorizer.authorize).toHaveBeenCalledWith({ event: 'task.completed' });
  });

  it('wraps an authorizer rejection as EventAuthorizerError without subscribing', async () => {
    const source = new MemoryHostEventSource();
    const failing: Authorizer = {
      authorize: () => Promise.reject(new Error('invoke unavailable')),
    };
    const wrapper = new PluginEventWrapper(source, failing, { pluginId: 'p' });
    await expect(wrapper.subscribe({ event: 'task.completed' })).rejects.toBeInstanceOf(
      EventAuthorizerError,
    );
    expect(source.listenerCount()).toBe(0);
    expect(wrapper.getStats().subscriptions).toBe(0);
  });
});

/* ── Wrapper lifecycle and delivery ────────────────────────────────── */

describe('PluginEventWrapper lifecycle and delivery (D22)', () => {
  it('delivers a projected frame after an allowed subscription', async () => {
    const { source, wrapper } = createHarness();
    const result = await wrapper.subscribe({ event: 'moment.commented', projection: 'full' });
    expect(result.ok).toBe(true);

    source.publish({ name: 'moment.commented', payload: { id: 'm1', body: 'hi' } });
    const frames = wrapper.drain();
    expect(frames).toHaveLength(1);
    expect(frames[0]).toMatchObject({ event: 'moment.commented', projection: 'full' });
    expect(frames[0].data).toMatchObject({ id: 'm1' });
  });

  it('does not attach the source when authorization is denied', async () => {
    const { source, wrapper } = createHarness({ policy: { grants: [] } });
    const result = await wrapper.subscribe({ event: 'moment.commented' });
    expect(result.ok).toBe(false);
    expect(source.listenerCount()).toBe(0);

    source.publish({ name: 'moment.commented', payload: {} });
    expect(wrapper.drain()).toEqual([]);
  });

  it('is idempotent for the same resource within a session', async () => {
    const { source, wrapper } = createHarness();
    const first = await wrapper.subscribe({ event: 'task.completed' });
    const second = await wrapper.subscribe({ event: 'task.completed' });
    expect(first.ok && second.ok).toBe(true);
    if (first.ok && second.ok) {
      expect(second.idempotent).toBe(true);
      expect(second.handleId).toBe(first.handleId);
    }
    expect(source.listenerCount()).toBe(1);
  });

  function mutableDecisionAuthorizer(initial: EventDecision): {
    authorizer: Authorizer;
    setDecision: (decision: EventDecision) => void;
  } {
    let current = initial;
    return {
      authorizer: { authorize: () => current },
      setDecision: (decision) => {
        current = decision;
      },
    };
  }

  const allowDecision = (projection: EventDecision['projection']): EventDecision => ({
    allowed: true,
    projection,
    reason: 'ok',
    resource: 'event.moment.created',
  });
  const denyDecision: EventDecision = {
    allowed: false,
    projection: 'signal',
    reason: 'no-grant',
    resource: 'event.moment.created',
  };

  it('routes prefixed and bare event aliases to one canonical handle', async () => {
    const { source, wrapper } = createHarness();
    const result = await wrapper.subscribe({ event: 'event.moment.created' });
    expect(result.ok).toBe(true);
    source.publish({ name: 'moment.created', payload: { body: 'x' } });
    const frames = wrapper.drain();
    expect(frames).toHaveLength(1);
    expect(frames[0]?.event).toBe('moment.created');
  });

  it('applies a narrowed projection on re-subscribe and purges higher-level queued frames', async () => {
    const mutable = mutableDecisionAuthorizer(allowDecision('full'));
    const { source, wrapper } = createHarness({ authorizer: mutable.authorizer });

    await wrapper.subscribe({ event: 'moment.created' });
    source.publish({ name: 'moment.created', payload: { body: 'SECRET' } });

    mutable.setDecision(allowDecision('signal'));
    const recheck = await wrapper.subscribe({ event: 'moment.created' });
    expect(recheck).toMatchObject({ ok: true, idempotent: true, projection: 'signal' });

    // The already-queued full-projection frame must be purged, not drained.
    expect(wrapper.drain()).toEqual([]);

    source.publish({ name: 'moment.created', payload: { body: 'SECRET' } });
    const frames = wrapper.drain();
    expect(frames).toHaveLength(1);
    expect(frames[0]?.data).toEqual({ type: 'moment.created' });
  });

  it('revokes a live handle and purges queued frames when re-subscribe is denied', async () => {
    const mutable = mutableDecisionAuthorizer(allowDecision('full'));
    const { source, wrapper } = createHarness({ authorizer: mutable.authorizer });

    await wrapper.subscribe({ event: 'event.moment.created' });
    source.publish({ name: 'moment.created', payload: { body: 'SECRET' } });

    mutable.setDecision(denyDecision);
    const denied = await wrapper.subscribe({ event: 'moment.created' });
    expect(denied.ok).toBe(false);
    expect(wrapper.drain()).toEqual([]);
    expect(source.listenerCount()).toBe(0);

    source.publish({ name: 'moment.created', payload: { body: 'SECRET' } });
    expect(wrapper.drain()).toEqual([]);
  });

  it('does not throw when projecting a null payload at minimized level', () => {
    expect(() => projectEventPayload('moment.created', null, 'minimized')).not.toThrow();
    expect(projectEventPayload('moment.created', null, 'minimized')).toEqual({
      type: 'moment.created',
    });
  });

  it('unsubscribe stops delivery and releases the source handler when idle', async () => {
    const { source, wrapper } = createHarness();
    await wrapper.subscribe({ event: 'task.completed' });
    wrapper.unsubscribe('task.completed');
    expect(source.listenerCount()).toBe(0);

    source.publish({ name: 'task.completed', payload: { taskId: 't1' } });
    expect(wrapper.drain()).toEqual([]);
  });

  it('unsubscribing an unknown event is a no-op', async () => {
    const { wrapper } = createHarness();
    expect(() => wrapper.unsubscribe('never.subscribed')).not.toThrow();
  });

  it('dispose releases all handlers and rejects new subscriptions', async () => {
    const { source, wrapper } = createHarness();
    await wrapper.subscribe({ event: 'task.completed' });
    wrapper.dispose();
    expect(source.listenerCount()).toBe(0);

    const result = await wrapper.subscribe({ event: 'task.completed' });
    expect(result).toMatchObject({ ok: false, reason: 'disposed' });
  });

  it('dispose is idempotent', async () => {
    const { source, wrapper } = createHarness();
    await wrapper.subscribe({ event: 'task.completed' });
    expect(() => {
      wrapper.dispose();
      wrapper.dispose();
    }).not.toThrow();
    expect(source.listenerCount()).toBe(0);
    expect(wrapper.drain()).toEqual([]);
  });

  it('enforces the per-session subscription cap', async () => {
    const { wrapper } = createHarness({ options: { maxSubscriptions: 1 } });
    expect((await wrapper.subscribe({ event: 'task.completed' })).ok).toBe(true);
    await expect(wrapper.subscribe({ event: 'moment.created' })).resolves.toMatchObject({
      ok: false,
      reason: 'limit-exceeded',
    });
  });

  it('records allow and deny audit entries', async () => {
    const audit = vi.fn();
    const denied = createHarness({ policy: { grants: [] }, options: { onAudit: audit } });
    await denied.wrapper.subscribe({ event: 'moment.commented' });
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: 'deny', reason: 'no-grant', pluginId: 'peers.storefront' }),
    );

    const allowed = createHarness({ options: { onAudit: audit } });
    await allowed.wrapper.subscribe({ event: 'moment.commented', projection: 'full' });
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: 'allow', projection: 'full' }),
    );
  });

  it('uses the decision projection per subscription from the injected authorizer', async () => {
    const authorizer: Authorizer = {
      authorize(request: EventSubscribeRequest) {
        if (request.event === 'task.completed') {
          return { allowed: true, projection: 'minimized', reason: 'ok', resource: 'event.task.completed' };
        }
        return { allowed: true, projection: 'signal', reason: 'ok', resource: `event.${request.event}` };
      },
    };
    const { source, wrapper } = createHarness({ authorizer });
    await wrapper.subscribe({ event: 'task.completed' });
    await wrapper.subscribe({ event: 'moment.created' });

    source.publish({ name: 'task.completed', payload: { taskId: 't1', secret: 'x' } });
    source.publish({ name: 'moment.created', payload: { id: 'm1', body: 'secret' } });

    const frames = wrapper.drain();
    expect(frames.map((frame) => frame.event)).toEqual(['task.completed', 'moment.created']);
    expect(frames[0].data).toEqual({ type: 'task.completed', taskId: 't1' });
    expect(frames[1].data).toEqual({ type: 'moment.created' });
  });

  it('routes only active handles through the single source subscription', async () => {
    const { source, wrapper } = createHarness();
    await wrapper.subscribe({ event: 'task.completed' });
    source.publish({ name: 'moment.created', payload: {} });
    expect(wrapper.drain()).toEqual([]);
  });
});

/* ── Backpressure ──────────────────────────────────────────────────── */

describe('PluginEventWrapper backpressure (D22)', () => {
  function setup(capacity = 3) {
    const harness = createHarness({ options: { queueCapacity: capacity } });
    return harness;
  }

  it('drops oldest non-critical frames and emits a lag signal', async () => {
    const { source, wrapper } = setup(3);
    await wrapper.subscribe({ event: 'task.completed', projection: 'full' });

    for (let i = 1; i <= 6; i += 1) {
      source.publish({ name: 'task.completed', payload: { taskId: `t${i}` } });
    }
    expect(wrapper.getStats().dropped).toBe(3);

    const frames = wrapper.drain();
    // First frame is the coalesced lag signal, followed by the newest 3.
    expect(frames[0]).toMatchObject({ event: 'event.lag', critical: true, projection: 'signal' });
    expect(frames[0].data).toMatchObject({ dropped: 3 });
    const taskFrames = frames.slice(1);
    expect(taskFrames.map((frame) => (frame.data as { taskId: string }).taskId)).toEqual([
      't4',
      't5',
      't6',
    ]);
  });

  it('coalesces drops per drain cycle and reports lag signals', async () => {
    const { source, wrapper } = setup(1);
    await wrapper.subscribe({ event: 'task.completed', projection: 'full' });

    source.publish({ name: 'task.completed', payload: { taskId: 't1' } });
    source.publish({ name: 'task.completed', payload: { taskId: 't2' } });
    let frames = wrapper.drain();
    expect(frames[0].data).toMatchObject({ dropped: 1 });
    expect(wrapper.getStats().lagSignals).toBe(1);

    source.publish({ name: 'task.completed', payload: { taskId: 't3' } });
    source.publish({ name: 'task.completed', payload: { taskId: 't4' } });
    frames = wrapper.drain();
    expect(frames[0].data).toMatchObject({ dropped: 1 });
    expect(wrapper.getStats().lagSignals).toBe(2);
    expect(wrapper.getStats().dropped).toBe(2);
  });

  it('never drops critical frames onto the reliable lane', async () => {
    const criticalPolicy: Partial<BasePolicy> = {
      declaredResources: ['event.task.*', 'event.plugin.grant.revoked'],
      grants: [{ resource: 'event.task.*' }, { resource: 'event.plugin.grant.revoked' }],
    };
    const { source, wrapper } = createHarness({
      policy: criticalPolicy,
      options: { queueCapacity: 2 },
    });
    await wrapper.subscribe({ event: 'task.completed', projection: 'full' });
    await wrapper.subscribe({ event: 'plugin.grant.revoked', projection: 'full' });

    source.publish({ name: 'task.completed', payload: { taskId: 't1' } });
    source.publish({ name: 'task.completed', payload: { taskId: 't2' } });
    // Critical grant revocation uses the separate reliable lane.
    source.publish({
      name: 'plugin.grant.revoked',
      payload: { pluginId: 'peers.storefront' },
      critical: true,
    });

    const frames = wrapper.drain();
    expect(frames.find((frame) => frame.event === 'plugin.grant.revoked')).toBeDefined();
    expect(wrapper.getStats().dropped).toBe(0);
  });

  it('keeps catalog-classified critical frames even without an explicit flag', async () => {
    const criticalPolicy: Partial<BasePolicy> = {
      declaredResources: ['event.plugin.grant.revoked'],
      grants: [{ resource: 'event.plugin.grant.revoked' }],
    };
    const { source, wrapper } = createHarness({ policy: criticalPolicy });
    await wrapper.subscribe({ event: 'plugin.grant.revoked', projection: 'full' });

    source.publish({ name: 'plugin.grant.revoked', payload: { pluginId: 'peers.storefront' } });
    const frames = wrapper.drain();
    expect(frames[0]).toMatchObject({ event: 'plugin.grant.revoked', critical: true });
  });

  it('preserves a critical frame amid droppable overflow', async () => {
    const criticalPolicy: Partial<BasePolicy> = {
      declaredResources: ['event.task.*', 'event.plugin.grant.revoked'],
      grants: [{ resource: 'event.task.*' }, { resource: 'event.plugin.grant.revoked' }],
    };
    const { source, wrapper } = createHarness({
      policy: criticalPolicy,
      options: { queueCapacity: 1 },
    });
    await wrapper.subscribe({ event: 'task.completed', projection: 'full' });
    await wrapper.subscribe({ event: 'plugin.grant.revoked', projection: 'full' });

    for (let i = 1; i <= 5; i += 1) {
      source.publish({ name: 'task.completed', payload: { taskId: `t${i}` } });
    }
    source.publish({
      name: 'plugin.grant.revoked',
      payload: { pluginId: 'peers.storefront' },
    });

    const frames = wrapper.drain();
    expect(frames.find((frame) => frame.event === 'plugin.grant.revoked')).toBeDefined();
    // Only the newest droppable task frame survives; the critical frame is intact.
    const taskFrames = frames.filter((frame) => frame.event === 'task.completed');
    expect(taskFrames).toHaveLength(1);
    expect(wrapper.getStats().dropped).toBe(4);
  });
});
