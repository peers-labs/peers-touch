/**
 * D22 plugin event capability — production type vocabulary.
 *
 * The wire/policy vocabulary is aligned one-to-one with the Rust PEP core
 * `apps/desktop/src-tauri/src/application/extensibility/event_policy.rs`
 * (`Projection::wire`, `EventSensitivity`, `DenyReason::code`, `Decision`).
 * The authoritative adjudication in the bridge slice runs in Rust through the
 * `event_policy` command; this module only carries the renderer-side seam and
 * the framework-free behavioral mirror in `eventPolicy.ts`.
 *
 * Control architecture: the host event bus stays fully open to trusted host
 * modules; plugins never receive the bus. A per-session `PluginEventWrapper`
 * is the sole adapter and evaluates every subscription through an injected
 * {@link Authorizer}.
 */

/**
 * Payload projection level. The rank is also the restrictiveness order:
 * signal < minimized < full (mirrors Rust `Projection` ordering).
 */
export type EventProjection = 'full' | 'minimized' | 'signal';

/**
 * Event classification aligned with Rust `EventSensitivity`.
 *
 * `message`/`identity`/`unknown` require explicit owner consent;
 * `high-fanout` is closed unless the grant opts in and is always aggregated to
 * a signal; `critical` frames bypass the droppable queue.
 */
export type EventSensitivity =
  | 'normal'
  | 'message'
  | 'identity'
  | 'high-fanout'
  | 'critical'
  | 'unknown';

/** Stable machine codes emitted by the Rust PDP (`DenyReason::code`). */
export type EventPolicyDenyReason =
  | 'invalid-request'
  | 'missing-capability'
  | 'not-declared'
  | 'no-grant'
  | 'consent-required'
  | 'high-fanout-disabled';

/** Session-only denials produced by the wrapper itself (Rust has no these). */
export type EventSessionDenyReason = 'limit-exceeded' | 'disposed';

/** Every denial code the wrapper can return to a caller. */
export type EventDenyReason = EventPolicyDenyReason | EventSessionDenyReason;

/** Rust `Decision.reason`: `ok` on an allowed decision. */
export type EventDecisionReason = 'ok' | EventPolicyDenyReason;

/**
 * Trust rank mirroring Rust `trust_tier: u8` (0 L0-official … 3 L3-untrusted).
 * Any out-of-range value fails closed to the L3 `signal` ceiling.
 */
export type EventTrustTierRank = 0 | 1 | 2 | 3;

/** One normalized host event envelope crossing the {@link HostEventSource}. */
export interface HostEvent {
  /** Canonical dot-segment event name, e.g. `moment.commented`. */
  name: string;
  payload: Record<string, unknown>;
  /** Reliable frames bypass the droppable queue (e.g. grant revocation). */
  critical?: boolean;
}

/** Static classification + minimized allow-list for one event family. */
export interface EventDescriptor {
  name: string;
  sensitivity: EventSensitivity;
  /** Allow-list of payload keys kept by the minimized projection. */
  minFields: readonly string[];
}

/** Owner grant for event resources; mirrors Rust `EventGrant`. */
export interface EventGrant {
  /** `event.<name>` or `event.<segment>.*` resource pattern. */
  resource: string;
  /** Owner ceiling; can only narrow the trust-tier ceiling. */
  maxProjection?: EventProjection;
  /** High-fanout events are closed by default; an explicit grant opts in. */
  allowHighFanout?: boolean;
}

/**
 * Everything the pure TS policy mirror needs for one decision. The bridge
 * slice assembles the same fields from the trusted manifest snapshot, the
 * resolved install trust tier and the owner grant/consent stores.
 */
export interface EventPolicyInput {
  pluginId: string;
  /** Resolved tier 0..=3; unknown values collapse to the signal ceiling. */
  trustTier: number;
  capabilities: readonly string[];
  declaredResources: readonly string[];
  grants: readonly EventGrant[];
  consents: readonly string[];
  /** Concrete host event name, e.g. `chat.message.received`. */
  event: string;
  /** Caller-requested projection; defaults to `minimized`. */
  requestedProjection?: EventProjection;
}

/** One subscription request evaluated by an {@link Authorizer}. */
export interface EventSubscribeRequest {
  event: string;
  projection?: EventProjection;
}

/**
 * One authorization decision, shape-aligned with Rust `Decision`.
 * On denial `projection` is the conservative `signal` and `matchedResource`
 * is absent.
 */
export interface EventDecision {
  allowed: boolean;
  projection: EventProjection;
  reason: EventDecisionReason;
  /** Canonical resource under evaluation (`event.<segments>`). */
  resource: string;
  /** Grant resource pattern that admitted the request (allow only). */
  matchedResource?: string;
}

/**
 * PDP seam. The next bridge slice injects a Tauri-backed authorizer that calls
 * the Rust `event_policy` command; this slice only provides the fail-closed
 * `denyAllAuthorizer` and the test/reference `LocalReferenceAuthorizer`.
 */
export interface Authorizer {
  authorize(request: EventSubscribeRequest): EventDecision | Promise<EventDecision>;
}

export type HostEventHandler = (event: HostEvent) => void;

/** Releases a source subscription. Idempotent implementations are preferred. */
export type Unsubscribe = () => void;

/**
 * Minimal push-source seam for the fully-open host event bus.
 *
 * A source is a stream of normalized {@link HostEvent} envelopes. Its
 * `subscribe(handler)` registers one handler and returns an unsubscribe fn.
 * The bridge slice adapts `kernel/events/bus.ts` to this interface; the
 * wrapper never imports the kernel bus directly and the kernel bus is not
 * modified.
 */
export interface HostEventSource {
  subscribe(handler: HostEventHandler): Unsubscribe;
}

export interface EventAuditEntry {
  seq: number;
  at: number;
  pluginId: string;
  event: string;
  outcome: 'allow' | 'deny';
  reason?: EventDenyReason;
  projection?: EventProjection;
}

export interface WrapperFrame {
  seq: number;
  event: string;
  projection: EventProjection;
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
  /** Session/plugin identity used in handle ids and audit entries. */
  pluginId: string;
  maxSubscriptions?: number;
  queueCapacity?: number;
  now?: () => number;
  onAudit?: (entry: EventAuditEntry) => void;
}

export type SubscribeResult =
  | { ok: true; handleId: string; projection: EventProjection; idempotent?: boolean }
  | { ok: false; reason: EventDenyReason; message: string };
