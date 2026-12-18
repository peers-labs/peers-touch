/**
 * Host-event → D22 canonical-event bridge (renderer side).
 *
 * The desktop `kernel/events/bus` vocabulary is host-internal and broader than
 * the plugin-facing OPP event surface. This module is the trusted boundary
 * adapter: it selects the events that belong to the D22 surface and renames
 * them to the canonical resource names the Rust PDP
 * (`application/extensibility/event_policy.rs`) authorizes and projects.
 *
 * Security authority stays in Rust. This mapping never decides whether a
 * plugin may receive an event or what fields it sees; `applets_ingest_host_event`
 * fans out only to sessions whose subscription passed `event_policy::authorize`
 * and projects per session before queueing. Everything not in
 * {@link HOST_EVENT_TO_CANONICAL} is host-internal and is not forwarded.
 */

/** Canonical D22 event name (dot-separated, no `event.` prefix). */
export type CanonicalHostEvent = string;

/**
 * Explicit allowlist/translation from host bus event types to canonical D22
 * names. Keys must exist in `kernel/events/catalog.ts` `EVENT`.
 *
 * `moment.*` already matches the canonical vocabulary. The realtime/identity
 * streams use host names that differ from the OPP catalog and are translated
 * here; the Rust catalog remains the classification/projection authority.
 */
export const HOST_EVENT_TO_CANONICAL: Readonly<Record<string, CanonicalHostEvent>> = {
  // Social moments (Normal family; minimized by default).
  'moment.created': 'moment.created',
  'moment.commented': 'moment.commented',
  'moment.reacted': 'moment.reacted',
  'moment.updated': 'moment.updated',
  'moment.deleted': 'moment.deleted',
  'moment.revoked': 'moment.revoked',
  // Direct messages map to the sensitive chat.message family (consent-gated).
  'realtime.message_received': 'chat.message.received',
  // Presence/typing map to the high-fanout family (opt-in grant required).
  'realtime.typing_state': 'presence.typing',
  'realtime.presence_flip': 'presence.changed',
  // Identity/session events stay under the auth.* sensitive family.
  'auth.identity_changed': 'auth.identity_changed',
  'auth.session_revoked': 'auth.session.revoked',
};

/** Host event types the bridge subscribes to. */
export const FORWARDED_HOST_EVENTS: readonly string[] = Object.keys(HOST_EVENT_TO_CANONICAL);

/** Translate one host event type; returns null when it is not on the D22 surface. */
export function canonicalHostEvent(hostType: string): CanonicalHostEvent | null {
  return HOST_EVENT_TO_CANONICAL[hostType] ?? null;
}

/** Minimal source surface (the kernel event bus satisfies this structurally). */
export interface HostEventSource {
  subscribeMany(
    types: readonly string[],
    handler: (event: { type: string; payload: unknown }) => void,
  ): () => void;
}

/** Rust ingress sink. Implemented by the Tauri command client. */
export interface HostEventIngestSink {
  ingest(topic: CanonicalHostEvent, payload: unknown): Promise<unknown>;
}

export interface HostEventBridgeOptions {
  /** Reports sink failures without throwing into the bus dispatch. */
  onError?: (error: unknown, context: { topic: string }) => void;
}

/**
 * Subscribes to the curated host events and forwards canonical events to the
 * Rust ingress. Delivery is serialized to preserve event order per bridge.
 * Start/stop are idempotent; stop releases the bus subscription and drains the
 * in-flight chain.
 */
export class HostEventBridge {
  private unsubscribe: (() => void) | null = null;
  private queueTail: Promise<void> = Promise.resolve();
  private stopped = false;

  constructor(
    private readonly source: HostEventSource,
    private readonly sink: HostEventIngestSink,
    private readonly options: HostEventBridgeOptions = {},
  ) {}

  start(): void {
    if (this.unsubscribe) return;
    this.stopped = false;
    this.unsubscribe = this.source.subscribeMany(FORWARDED_HOST_EVENTS, ({ type, payload }) => {
      const canonical = canonicalHostEvent(type);
      if (!canonical || this.stopped) return;
      this.enqueue(canonical, payload);
    });
  }

  stop(): void {
    this.stopped = true;
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  /** Await pending ingress calls (mainly for tests/graceful teardown). */
  async flushed(): Promise<void> {
    await this.queueTail;
  }

  private enqueue(topic: string, payload: unknown): void {
    const run = this.queueTail.then(async () => {
      if (this.stopped) return;
      try {
        await this.sink.ingest(topic, payload);
      } catch (error) {
        this.options.onError?.(error, { topic });
      }
    });
    // Keep the chain alive even when one delivery rejects (errors are handled
    // inside `run`); the outer tail never rejects.
    this.queueTail = run.catch(() => undefined);
  }
}
