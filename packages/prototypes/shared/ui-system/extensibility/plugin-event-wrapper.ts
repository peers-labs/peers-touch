/**
 * D22 plugin event capability: open host bus + unified PluginEventWrapper.
 *
 * The host event bus stays FULLY open to host modules (the complete event
 * vocabulary, no global trimming). Plugins never receive the bus itself:
 * every plugin session gets a PluginEventWrapper that is the sole adapter.
 * The wrapper is not a second auth engine — it evaluates the SAME control
 * plane as `store.*` / network proxy / applet invoke:
 *   manifest declaration + trust tier + owner grant + explicit consent +
 *   audit. Event access is modelled as a capability resource
 *   (`event.<eventName>` with segment wildcards such as `event.moment.*`).
 *
 * This module is framework-free and deterministic so the authorization
 * matrix, wildcard semantics, projection and backpressure can be unit
 * tested without Tauri/Rust or a DOM.
 */
import type { TrustTier } from './types';

/* ── Event vocabulary and sensitivity ──────────────────────────────── */

export type EventSensitivity = 'normal' | 'sensitive' | 'high-fanout' | 'critical';
export type Projection = 'full' | 'minimized' | 'signal';

export interface HostEvent {
  name: string;
  payload: Record<string, unknown>;
  /** Reliable frames bypass the droppable queue (e.g. grant revocation). */
  critical?: boolean;
}

export interface EventDescriptor {
  name: string;
  sensitivity: EventSensitivity;
  /** Allow-list of payload keys kept by the minimized projection. */
  minFields: readonly string[];
}

/**
 * Sample of the host vocabulary. The real bus publishes the full set defined
 * by kernel/events; this catalog only classifies the events the prototype
 * exercises. Unknown events default to `normal`.
 */
export const HOST_EVENT_CATALOG: readonly EventDescriptor[] = [
  { name: 'moment.created', sensitivity: 'normal', minFields: ['id', 'momentId', 'actorId'] },
  { name: 'moment.commented', sensitivity: 'normal', minFields: ['id', 'momentId', 'actorId'] },
  { name: 'task.completed', sensitivity: 'normal', minFields: ['taskId', 'actorId'] },
  { name: 'chat.message.received', sensitivity: 'sensitive', minFields: ['messageId', 'conversationId', 'senderId'] },
  { name: 'auth.session.changed', sensitivity: 'sensitive', minFields: ['sessionId', 'actorId'] },
  { name: 'presence.typing', sensitivity: 'high-fanout', minFields: ['conversationId'] },
  { name: 'plugin.grant.revoked', sensitivity: 'critical', minFields: ['pluginId'] },
];

const DESCRIPTORS = new Map(HOST_EVENT_CATALOG.map(d => [d.name, d]));

export function describeEvent(eventName: string): EventDescriptor {
  return DESCRIPTORS.get(eventName) ?? { name: eventName, sensitivity: 'normal', minFields: ['id'] };
}

/* ── Segment-aware resource matching ────────────────────────────────── */

/**
 * Match a dot-segment event pattern against a concrete event name. `*`
 * matches exactly ONE segment, so `moment.*` matches `moment.commented` but
 * never `moment` or `moment.admin.secret`. This mirrors the reviewed
 * `proxy.rs::path_matches` segment semantics and avoids naive-prefix
 * overreach (`event.moment` must not imply `event.moment.commented`).
 */
export function eventPatternMatches(pattern: string, eventName: string): boolean {
  const p = pattern.split('.');
  const e = eventName.split('.');
  if (p.length !== e.length) return false;
  return p.every((segment, i) => segment === '*' || segment === e[i]);
}

/** Match an `event.`-prefixed capability resource against a host event. */
export function resourceMatches(resourcePattern: string, eventName: string): boolean {
  const pattern = resourcePattern.startsWith('event.') ? resourcePattern.slice('event.'.length) : resourcePattern;
  return eventPatternMatches(pattern, eventName);
}

/* ── Principal / PDP ───────────────────────────────────────────────── */

export interface EventGrant {
  /** `event.<name>` or `event.<segment>.*` resource pattern. */
  resource: string;
  /**
   * Owner ceiling for this grant. Cannot exceed the trust-tier ceiling
   * unless a matching consent explicitly elevates the resource.
   */
  maxProjection?: Projection;
  /** High-fanout events are closed by default; an explicit grant opts in. */
  allowHighFanout?: boolean;
}

export interface EventPrincipal {
  pluginId: string;
  trust: TrustTier;
  /** Bridge methods declared in the manifest, e.g. `events.subscribe`. */
  capabilities: readonly string[];
  /** Event resources declared by the manifest (the outer permission set). */
  declaredResources: readonly string[];
  /** Owner grants (the delegated permission set). */
  grants: readonly EventGrant[];
  /** Resource patterns the owner explicitly consented to (sensitive/full). */
  consents?: readonly string[];
}

export interface EventSubscribeRequest {
  event: string;
  projection?: Projection;
}

export type DenyReason =
  | 'missing-capability'
  | 'not-declared'
  | 'no-grant'
  | 'consent-required'
  | 'high-fanout-disabled'
  | 'limit-exceeded'
  | 'disposed';

export type SubscribeDecision =
  | { allowed: true; projection: Projection; resource: string; matchedResource: string }
  | { allowed: false; reason: DenyReason; detail: string };

const PROJECTION_RANK: Record<Projection, number> = { signal: 0, minimized: 1, full: 2 };

/** Trust ceiling before owner consent. Low trust never sees full payloads. */
const TIER_CEILING: Record<TrustTier, Projection> = {
  'L0-official': 'full',
  'L1-verified': 'minimized',
  'L2-community': 'signal',
  'L3-untrusted': 'signal',
};

function minProjection(a: Projection, b: Projection): Projection {
  return PROJECTION_RANK[a] <= PROJECTION_RANK[b] ? a : b;
}

function projectionAtMost(requested: Projection, ceiling: Projection): Projection {
  return minProjection(requested, ceiling);
}

/**
 * Policy decision for one subscription. Fail-closed and pure: every deny
 * path returns a typed reason the bridge maps to CAPABILITY_DENIED /
 * SCOPE_DENIED / CONSENT_REQUIRED.
 */
export function authorizeEventSubscription(
  principal: EventPrincipal,
  request: EventSubscribeRequest,
): SubscribeDecision {
  const eventName = request.event;
  const resource = `event.${eventName}`;
  const descriptor = describeEvent(eventName);
  const requested: Projection = request.projection ?? 'minimized';

  if (!principal.capabilities.includes('events.subscribe')) {
    return { allowed: false, reason: 'missing-capability', detail: `${principal.pluginId} has no events.subscribe bridge capability` };
  }

  const declared = principal.declaredResources.find(pattern => resourceMatches(pattern, eventName));
  if (!declared) {
    return { allowed: false, reason: 'not-declared', detail: `${resource} is not declared in the ${principal.pluginId} manifest` };
  }

  const grant = principal.grants.find(g => resourceMatches(g.resource, eventName));
  if (!grant) {
    return { allowed: false, reason: 'no-grant', detail: `no owner grant covers ${resource}` };
  }

  if (descriptor.sensitivity === 'high-fanout' && !grant.allowHighFanout) {
    return { allowed: false, reason: 'high-fanout-disabled', detail: `${eventName} is high-fanout and closed unless explicitly enabled` };
  }

  const consented = (principal.consents ?? []).some(pattern => resourceMatches(pattern, eventName));
  if (descriptor.sensitivity === 'sensitive' && !consented) {
    return { allowed: false, reason: 'consent-required', detail: `${eventName} is sensitive; explicit owner consent is required` };
  }

  // Resolve the projection ceiling: trust tier first, then the grant's own
  // ceiling (which can only narrow), then an explicit consent that elevates
  // the resource to full payloads.
  let ceiling = TIER_CEILING[principal.trust] ?? 'signal';
  if (grant.maxProjection) ceiling = minProjection(ceiling, grant.maxProjection);
  if (consented) ceiling = 'full';
  // High-fanout frames are always aggregated to a signal even if consented.
  if (descriptor.sensitivity === 'high-fanout') ceiling = 'signal';

  return {
    allowed: true,
    projection: projectionAtMost(requested, ceiling),
    resource,
    matchedResource: grant.resource,
  };
}

/* ── Projection ─────────────────────────────────────────────────────── */

/**
 * Pure projection policy. `full` returns the payload untouched; `minimized`
 * keeps only the descriptor's allow-listed identity/resource keys; `signal`
 * carries just the event type. The wrapper never invents fields.
 */
export function projectEventPayload(eventName: string, payload: Record<string, unknown>, projection: Projection): unknown {
  if (projection === 'full') return payload;
  if (projection === 'signal') return { type: eventName };
  const descriptor = describeEvent(eventName);
  const out: Record<string, unknown> = { type: eventName };
  for (const key of descriptor.minFields) {
    if (Object.prototype.hasOwnProperty.call(payload, key)) out[key] = payload[key];
  }
  return out;
}

/* ── Full-open host bus ───────────────────────────────────────────── */

type BusHandler = (event: HostEvent) => void;
interface BusSubscription { pattern: string; handler: BusHandler }

/**
 * The complete host event bus. Host modules subscribe/publish without any
 * plugin-aware filtering; this is the "全开放底座". Only the wrapper uses it
 * on behalf of a plugin session.
 */
export class HostEventBus {
  private subscriptions = new Set<BusSubscription>();

  /** Subscribe to a dot-segment event-name pattern (e.g. `moment.*`). */
  on(pattern: string, handler: BusHandler): () => void {
    const subscription: BusSubscription = { pattern, handler };
    this.subscriptions.add(subscription);
    return () => { this.subscriptions.delete(subscription); };
  }

  /** Publish to every matching handler; returns the number of deliveries. */
  publish(event: HostEvent): number {
    let deliveries = 0;
    for (const subscription of [...this.subscriptions]) {
      if (eventPatternMatches(subscription.pattern, event.name)) {
        subscription.handler(event);
        deliveries += 1;
      }
    }
    return deliveries;
  }

  listenerCount(): number {
    return this.subscriptions.size;
  }
}

/* ── Wrapper: per-session PEP + bounded queue ───────────────────────── */

export interface EventAuditEntry {
  seq: number;
  at: number;
  pluginId: string;
  event: string;
  outcome: 'allow' | 'deny';
  reason?: DenyReason;
  projection?: Projection;
}

export interface WrapperFrame {
  seq: number;
  event: string;
  projection: Projection;
  data: unknown;
  critical: boolean;
}

export interface WrapperStats {
  subscriptions: number;
  queued: number;
  dropped: number;
  lagSignals: number;
}

export interface PluginEventWrapperOptions {
  maxSubscriptions?: number;
  queueCapacity?: number;
  now?: () => number;
  onAudit?: (entry: EventAuditEntry) => void;
}

export type SubscribeResult =
  | { ok: true; handleId: string; projection: Projection; idempotent?: boolean }
  | { ok: false; reason: DenyReason; message: string };

const DEFAULT_MAX_SUBSCRIPTIONS = 32;
const DEFAULT_QUEUE_CAPACITY = 16;

/**
 * One controlled subscription handle per applet/session. The wrapper owns the
 * bus subscription, projects every frame, applies bounded-queue backpressure
 * and records audit. Disposal releases every bus handler.
 */
export class PluginEventWrapper {
  private readonly bus: HostEventBus;
  private readonly principal: EventPrincipal;
  private readonly maxSubscriptions: number;
  private readonly queueCapacity: number;
  private readonly now: () => number;
  private readonly onAudit?: (entry: EventAuditEntry) => void;

  private handles = new Map<string, { id: string; unsubscribe: () => void; projection: Projection }>();
  private droppable: WrapperFrame[] = [];
  private reliable: WrapperFrame[] = [];
  private frameSeq = 0;
  private auditSeq = 0;
  private dropped = 0;
  private droppedSinceDrain = 0;
  private lagSignals = 0;
  private disposed = false;

  constructor(bus: HostEventBus, principal: EventPrincipal, options: PluginEventWrapperOptions = {}) {
    this.bus = bus;
    this.principal = principal;
    this.maxSubscriptions = options.maxSubscriptions ?? DEFAULT_MAX_SUBSCRIPTIONS;
    this.queueCapacity = options.queueCapacity ?? DEFAULT_QUEUE_CAPACITY;
    this.now = options.now ?? (() => Date.now());
    this.onAudit = options.onAudit;
  }

  get pluginId(): string {
    return this.principal.pluginId;
  }

  get isDisposed(): boolean {
    return this.disposed;
  }

  getStats(): WrapperStats {
    return {
      subscriptions: this.handles.size,
      queued: this.droppable.length + this.reliable.length,
      dropped: this.dropped,
      lagSignals: this.lagSignals,
    };
  }

  subscribe(request: EventSubscribeRequest): SubscribeResult {
    if (this.disposed) {
      return this.deny(request.event, 'disposed', 'wrapper session is disposed');
    }

    const decision = authorizeEventSubscription(this.principal, request);
    if (!decision.allowed) {
      return this.deny(request.event, decision.reason, decision.detail);
    }

    const existing = this.handles.get(request.event);
    if (existing) {
      // Idempotent per resource within one session.
      return { ok: true, handleId: existing.id, projection: existing.projection, idempotent: true };
    }

    if (this.handles.size >= this.maxSubscriptions) {
      return this.deny(request.event, 'limit-exceeded', `max ${this.maxSubscriptions} event subscriptions per session`);
    }

    const handleId = `${this.principal.pluginId}::${request.event}`;
    const projection = decision.projection;
    // Subscribe to the concrete event name (least privilege); the PDP already
    // proved the resource against declared + granted patterns.
    const unsubscribe = this.bus.on(request.event, event => this.deliver(event, projection));
    this.handles.set(request.event, { id: handleId, unsubscribe, projection });

    this.audit(request.event, 'allow', undefined, projection);
    return { ok: true, handleId, projection };
  }

  unsubscribe(eventName: string): void {
    const handle = this.handles.get(eventName);
    if (!handle) return;
    handle.unsubscribe();
    this.handles.delete(eventName);
  }

  /** Pull queued frames for the bridge. Reliable frames first, then a lag
   *  signal if frames were dropped since the last drain. */
  drain(): WrapperFrame[] {
    if (this.disposed) return [];
    const frames = [...this.reliable, ...this.droppable];
    this.reliable = [];
    this.droppable = [];
    if (this.droppedSinceDrain > 0) {
      this.lagSignals += 1;
      frames.unshift({
        seq: ++this.frameSeq,
        event: 'event.lag',
        projection: 'signal',
        critical: true,
        data: { type: 'event.lag', dropped: this.droppedSinceDrain },
      });
      this.droppedSinceDrain = 0;
    }
    return frames;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const handle of this.handles.values()) handle.unsubscribe();
    this.handles.clear();
    this.droppable = [];
    this.reliable = [];
  }

  private deliver(event: HostEvent, projection: Projection): void {
    if (this.disposed) return;
    const descriptor = describeEvent(event.name);
    const critical = event.critical === true || descriptor.sensitivity === 'critical';
    const frame: WrapperFrame = {
      seq: ++this.frameSeq,
      event: event.name,
      projection,
      data: projectEventPayload(event.name, event.payload, projection),
      critical,
    };
    if (critical) {
      // Reliable channel: bound it separately but never discard critical frames.
      this.reliable.push(frame);
      return;
    }
    this.enqueueDroppable(frame);
  }

  /**
   * Bounded queue + fairness. When full, drop the OLDEST non-critical frame
   * and count it; if every queued frame is critical (or the incoming frame is
   * itself droppable with no victim), drop the incoming frame rather than
   * grow memory without bound.
   */
  private enqueueDroppable(frame: WrapperFrame): void {
    if (this.droppable.length < this.queueCapacity) {
      this.droppable.push(frame);
      return;
    }
    const oldestDroppableIndex = this.droppable.findIndex(f => !f.critical);
    if (oldestDroppableIndex >= 0) {
      this.droppable.splice(oldestDroppableIndex, 1);
      this.droppable.push(frame);
      this.countDrop();
    } else {
      // Queue is full of critical frames on the droppable lane: reject the
      // incoming non-critical frame (bounded memory guarantee).
      this.countDrop();
    }
  }

  private countDrop(): void {
    this.dropped += 1;
    this.droppedSinceDrain += 1;
  }

  private deny(event: string, reason: DenyReason, detail: string): SubscribeResult {
    this.audit(event, 'deny', reason);
    return { ok: false, reason, message: detail };
  }

  private audit(event: string, outcome: 'allow' | 'deny', reason?: DenyReason, projection?: Projection): void {
    if (!this.onAudit) return;
    this.onAudit({
      seq: ++this.auditSeq,
      at: this.now(),
      pluginId: this.principal.pluginId,
      event,
      outcome,
      reason,
      projection,
    });
  }
}
