/**
 * D22 per-session PluginEventWrapper — the sole adapter between one plugin
 * session and the fully-open host event source.
 *
 * Responsibilities (and only these):
 * - evaluate every subscription through the injected {@link Authorizer}
 *   (the next bridge slice binds it to the Rust `event_policy` command);
 * - own the host-source subscription and release it on unsubscribe/dispose;
 * - project every frame (full/minimized/signal) with the pure policy rules;
 * - apply bounded-queue backpressure: drop the oldest non-critical frame under
 *   overload and coalesce the loss into an `event.lag` signal; critical frames
 *   use a separate reliable lane and are never discarded;
 * - emit audit entries and expose drain/stats for the bridge pull loop.
 *
 * The wrapper is framework-free: no Tauri, no DOM, no React.
 */
import { canonicalEventName, describeEvent, projectEventPayload } from './eventPolicy';
import type {
  Authorizer,
  EventAuditEntry,
  EventDecision,
  EventDenyReason,
  EventProjection,
  EventSubscribeRequest,
  HostEvent,
  HostEventSource,
  PluginEventWrapperOptions,
  SubscribeResult,
  Unsubscribe,
  WrapperFrame,
  WrapperStats,
} from './types';

const DEFAULT_MAX_SUBSCRIPTIONS = 32;
const DEFAULT_QUEUE_CAPACITY = 16;

/** Information ordering for projection downgrade detection. */
const PROJECTION_RANK: Record<EventProjection, number> = {
  signal: 0,
  minimized: 1,
  full: 2,
};

/** Thrown when the injected authorizer fails rather than returning a decision. */
export class EventAuthorizerError extends Error {
  readonly causeError: unknown;

  constructor(pluginId: string, eventName: string, cause: unknown) {
    super(`event authorization failed for plugin ${pluginId} on ${eventName}`);
    this.name = 'EventAuthorizerError';
    this.causeError = cause;
  }
}

interface ActiveHandle {
  id: string;
  projection: EventProjection;
}

export class PluginEventWrapper {
  private readonly source: HostEventSource;
  private readonly authorizer: Authorizer;
  private readonly pluginId: string;
  private readonly maxSubscriptions: number;
  private readonly queueCapacity: number;
  private readonly now: () => number;
  private readonly onAudit?: (entry: EventAuditEntry) => void;

  private readonly handles = new Map<string, ActiveHandle>();
  private sourceUnsubscribe: Unsubscribe | null = null;
  private droppable: WrapperFrame[] = [];
  private reliable: WrapperFrame[] = [];
  private frameSeq = 0;
  private auditSeq = 0;
  private dropped = 0;
  private droppedSinceDrain = 0;
  private lagSignals = 0;
  private disposed = false;

  constructor(
    source: HostEventSource,
    authorizer: Authorizer,
    options: PluginEventWrapperOptions,
  ) {
    this.source = source;
    this.authorizer = authorizer;
    this.pluginId = options.pluginId;
    this.maxSubscriptions = options.maxSubscriptions ?? DEFAULT_MAX_SUBSCRIPTIONS;
    this.queueCapacity = options.queueCapacity ?? DEFAULT_QUEUE_CAPACITY;
    this.now = options.now ?? (() => Date.now());
    this.onAudit = options.onAudit;
  }

  get pluginIdentity(): string {
    return this.pluginId;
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

  /**
   * Authorize and open one concrete event subscription. The same resource is
   * idempotent within a session: a repeated successful call returns the same
   * handle id. Authorization is re-evaluated on every call so a revoked grant
   * is observed by a re-subscribe.
   */
  async subscribe(request: EventSubscribeRequest): Promise<SubscribeResult> {
    const eventName = request.event;
    if (this.disposed) {
      return this.deny(eventName, 'disposed', 'wrapper session is disposed');
    }

    let decision: EventDecision;
    try {
      decision = await this.authorizer.authorize(request);
    } catch (error) {
      // Infrastructure failure is not a policy decision: fail closed (no handle,
      // no source subscription) and surface a typed domain error to the bridge.
      throw new EventAuthorizerError(this.pluginId, eventName, error);
    }

    // Route by the canonical resource so `event.moment.created` and
    // `moment.created` resolve to one handle, matching the host bus names.
    const key = this.canonicalKey(eventName);

    if (!decision.allowed) {
      const reason = decision.reason === 'ok' ? 'no-grant' : decision.reason;
      // A denied re-subscribe revokes any live handle: stop routing and drop
      // frames already queued for that resource.
      this.revokeHandle(key);
      return this.deny(eventName, reason, this.denyMessage(reason, decision.resource));
    }

    if (this.disposed) {
      return this.deny(eventName, 'disposed', 'wrapper session is disposed');
    }

    const existing = this.handles.get(key);
    if (existing) {
      // Re-evaluation on every subscribe must take effect: a narrowed grant
      // lowers the projection for future frames and purges frames already
      // queued at the higher projection.
      const downgraded = PROJECTION_RANK[decision.projection] < PROJECTION_RANK[existing.projection];
      existing.projection = decision.projection;
      if (downgraded) this.purgeFrames(key);
      return { ok: true, handleId: existing.id, projection: decision.projection, idempotent: true };
    }

    if (this.handles.size >= this.maxSubscriptions) {
      return this.deny(
        eventName,
        'limit-exceeded',
        `max ${this.maxSubscriptions} event subscriptions per session`,
      );
    }

    const handleId = `${this.pluginId}::${key}`;
    this.handles.set(key, { id: handleId, projection: decision.projection });
    this.ensureSourceAttached();

    this.audit(eventName, 'allow', undefined, decision.projection);
    return { ok: true, handleId, projection: decision.projection };
  }

  /** Remove one subscription and release its routing state. */
  unsubscribe(eventName: string): void {
    this.revokeHandle(this.canonicalKey(eventName));
  }

  /**
   * Pull queued frames for the bridge. Reliable frames first, then droppable
   * frames; a coalesced `event.lag` signal is prepended when frames were
   * dropped since the previous drain.
   */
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

  /** Release every source handler and clear queues. Idempotent. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.detachSource();
    this.handles.clear();
    this.droppable = [];
    this.reliable = [];
  }

  private ensureSourceAttached(): void {
    if (this.sourceUnsubscribe) return;
    // One multiplexed source subscription per session; routing is by active
    // handle so unauthorized/unsubscribed names never reach a frame.
    this.sourceUnsubscribe = this.source.subscribe((event) => this.deliverFromSource(event));
  }

  private detachSource(): void {
    if (!this.sourceUnsubscribe) return;
    this.sourceUnsubscribe();
    this.sourceUnsubscribe = null;
  }

  private deliverFromSource(event: HostEvent): void {
    if (this.disposed) return;
    const handle = this.handles.get(this.canonicalKey(event.name));
    if (!handle) return;
    this.deliver(event, handle.projection);
  }

  /** Canonical routing key; invalid names fall back to the trimmed raw value so
   *  they simply never match a canonical host event. */
  private canonicalKey(raw: string): string {
    try {
      return canonicalEventName(raw);
    } catch {
      return raw.trim();
    }
  }

  /** Delete one handle, drop its queued frames and detach the shared source
   *  subscription once no handles remain. */
  private revokeHandle(key: string): void {
    if (!this.handles.delete(key)) return;
    this.purgeFrames(key);
    if (this.handles.size === 0) this.detachSource();
  }

  /** Remove queued frames for one resource from both lanes. */
  private purgeFrames(key: string): void {
    this.droppable = this.droppable.filter((frame) => frame.event !== key);
    this.reliable = this.reliable.filter((frame) => frame.event !== key);
  }

  private deliver(event: HostEvent, projection: EventProjection): void {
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
      // Reliable lane: never discard critical control frames.
      this.reliable.push(frame);
      return;
    }
    this.enqueueDroppable(frame);
  }

  /**
   * Bounded queue + fairness. When full, drop the OLDEST non-critical frame and
   * count it; if no droppable victim exists (the queue holds only critical
   * frames on this lane), reject the incoming frame rather than grow memory.
   */
  private enqueueDroppable(frame: WrapperFrame): void {
    if (this.droppable.length < this.queueCapacity) {
      this.droppable.push(frame);
      return;
    }
    const oldestDroppableIndex = this.droppable.findIndex((queued) => !queued.critical);
    if (oldestDroppableIndex >= 0) {
      this.droppable.splice(oldestDroppableIndex, 1);
      this.droppable.push(frame);
      this.countDrop();
      return;
    }
    this.countDrop();
  }

  private countDrop(): void {
    this.dropped += 1;
    this.droppedSinceDrain += 1;
  }

  private deny(event: string, reason: EventDenyReason, message: string): SubscribeResult {
    this.audit(event, 'deny', reason);
    return { ok: false, reason, message };
  }

  private denyMessage(reason: EventDenyReason, resource: string): string {
    const target = resource.length > 0 ? ` (${resource})` : '';
    return `event subscription denied: ${reason}${target}`;
  }

  private audit(
    event: string,
    outcome: EventAuditEntry['outcome'],
    reason?: EventDenyReason,
    projection?: EventProjection,
  ): void {
    if (!this.onAudit) return;
    this.onAudit({
      seq: ++this.auditSeq,
      at: this.now(),
      pluginId: this.pluginId,
      event,
      outcome,
      reason,
      projection,
    });
  }
}
