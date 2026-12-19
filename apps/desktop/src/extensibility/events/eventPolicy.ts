/**
 * Framework-free D22 event policy core (TypeScript behavioral mirror).
 *
 * This is the renderer-side counterpart of the Rust PEP decision kernel
 * `application/extensibility/event_policy.rs`: same vocabulary, same ordering
 * and the same fail-closed rules. It exists so projection/matching/decision
 * behavior can be unit-tested without Tauri and so the wrapper can be tested
 * with a deterministic local authorizer.
 *
 * The AUTHORITATIVE adjudication in production is the Rust `event_policy`
 * command reached through the injected {@link Authorizer}; this module must not
 * be wired as the runtime PDP. Resource normalization here is intentionally
 * lightweight (trim + ASCII lowercase + `event.` prefix strip), mirroring
 * `normalize_capability`; the Rust kernel remains the matching authority.
 */
import type {
  EventDecision,
  EventDescriptor,
  EventPolicyInput,
  EventProjection,
  EventSensitivity,
} from './types';

/** Prefix of every event capability resource, e.g. `event.moment.created`. */
export const EVENT_RESOURCE_PREFIX = 'event.';

/** Bridge capability required before any event subscription is evaluated. */
export const EVENTS_SUBSCRIBE_CAPABILITY = 'events.subscribe';

/** Trust ranks mirror `TRUST_TIER_*` in Rust install records. */
export const TRUST_TIER_OFFICIAL = 0;
export const TRUST_TIER_VERIFIED = 1;
export const TRUST_TIER_COMMUNITY = 2;
export const TRUST_TIER_UNTRUSTED = 3;

const PROJECTION_RANK: Record<EventProjection, number> = { signal: 0, minimized: 1, full: 2 };

/* ── Event vocabulary and sensitivity ──────────────────────────────── */

/**
 * Sample of the host vocabulary. The real bus publishes the full set defined
 * by `kernel/events`; this catalog classifies the exercised events plus stable
 * family prefixes. Entries mirror the Rust `EVENT_CATALOG` exactly.
 */
export const HOST_EVENT_CATALOG: readonly EventDescriptor[] = [
  { name: 'moment.created', sensitivity: 'normal', minFields: ['id', 'momentId', 'actorId'] },
  { name: 'moment.commented', sensitivity: 'normal', minFields: ['id', 'momentId', 'actorId'] },
  { name: 'task.completed', sensitivity: 'normal', minFields: ['taskId', 'actorId'] },
  { name: 'chat.message.received', sensitivity: 'message', minFields: ['messageId', 'conversationId', 'senderId'] },
  { name: 'auth.session.changed', sensitivity: 'identity', minFields: ['sessionId', 'actorId'] },
  { name: 'presence.typing', sensitivity: 'high-fanout', minFields: ['conversationId'] },
  { name: 'plugin.grant.revoked', sensitivity: 'critical', minFields: ['pluginId'] },
];

const DESCRIPTORS = new Map(HOST_EVENT_CATALOG.map((descriptor) => [descriptor.name, descriptor]));

/**
 * Classify a canonical dot-segment host event name. Exact catalog entries win;
 * stable family prefixes classify sibling events; anything else fails closed
 * to `unknown` (strictest profile: consent required + signal ceiling).
 */
export function describeEvent(eventName: string): EventDescriptor {
  const exact = DESCRIPTORS.get(eventName);
  if (exact) return exact;

  let sensitivity: EventSensitivity;
  if (eventName === 'auth' || eventName.startsWith('auth.')) {
    sensitivity = 'identity';
  } else if (eventName === 'chat.message' || eventName.startsWith('chat.message.')) {
    sensitivity = 'message';
  } else if (eventName === 'presence' || eventName.startsWith('presence.')) {
    sensitivity = 'high-fanout';
  } else if (
    eventName === 'moment' ||
    eventName.startsWith('moment.') ||
    eventName === 'task' ||
    eventName.startsWith('task.')
  ) {
    sensitivity = 'normal';
  } else {
    sensitivity = 'unknown';
  }
  return { name: eventName, sensitivity, minFields: [] };
}

/** Mirrors Rust `EventSensitivity::requires_consent`. */
export function requiresEventConsent(sensitivity: EventSensitivity): boolean {
  return sensitivity === 'message' || sensitivity === 'identity' || sensitivity === 'unknown';
}

/* ── Name normalization and segment-aware matching ────────────────── */

export type EventNameErrorCode = 'empty-event-name' | 'invalid-event-name';

/** Typed domain error for malformed caller-supplied event identity/names. */
export class EventPolicyError extends Error {
  readonly code: EventNameErrorCode;

  constructor(code: EventNameErrorCode, message: string) {
    super(message);
    this.name = 'EventPolicyError';
    this.code = code;
  }
}

/**
 * Normalize a host event name (`moment.created`) into its canonical bare name
 * and validate its dot-segment grammar. Accepts an already-prefixed
 * `event.moment.created` idempotently. Mirrors Rust `canonical_event_name`.
 */
export function canonicalEventName(raw: string): string {
  const normalized = raw.trim().toLowerCase();
  const body = normalized.startsWith(EVENT_RESOURCE_PREFIX)
    ? normalized.slice(EVENT_RESOURCE_PREFIX.length)
    : normalized;
  if (body.length === 0) {
    throw new EventPolicyError('empty-event-name', 'event name must not be empty');
  }
  const segments = body.split('.');
  for (const segment of segments) {
    if (
      segment.length === 0 ||
      segment === '*' ||
      /\s/.test(segment) ||
      segment.includes('/') ||
      segment.includes('\\')
    ) {
      throw new EventPolicyError('invalid-event-name', `invalid dot-segment event name: ${raw}`);
    }
  }
  return body;
}

/** Build the canonical capability resource: `moment.created` -> `event.moment.created`. */
export function eventResourceName(rawEvent: string): string {
  return `${EVENT_RESOURCE_PREFIX}${canonicalEventName(rawEvent)}`;
}

/**
 * Match a dot-segment event pattern against a concrete event name. `*` matches
 * exactly ONE segment, so `moment.*` matches `moment.commented` but never
 * `moment` or `moment.admin.secret`. This mirrors the reviewed
 * `proxy.rs::segments_match` ExactSegment semantics and avoids naive-prefix
 * overreach (`event.moment` must not imply `event.moment.commented`).
 */
export function eventPatternMatches(pattern: string, eventName: string): boolean {
  const p = pattern.split('.');
  const e = eventName.split('.');
  if (p.length !== e.length) return false;
  return p.every((segment, index) => segment === '*' || segment === e[index]);
}

/**
 * Match an `event.`-prefixed (or bare) resource pattern against a host event.
 * Malformed patterns or event names match nothing (fail closed). Lightweight
 * normalization only; the authoritative matcher is Rust `resource_matches`.
 */
export function resourceMatches(resourcePattern: string, eventName: string): boolean {
  const normalizedPattern = resourcePattern.trim().toLowerCase();
  const patternBody = normalizedPattern.startsWith(EVENT_RESOURCE_PREFIX)
    ? normalizedPattern.slice(EVENT_RESOURCE_PREFIX.length)
    : normalizedPattern;
  if (patternBody.split('.').some((segment) => segment.length === 0)) return false;

  let candidate: string;
  try {
    candidate = canonicalEventName(eventName);
  } catch {
    return false;
  }
  return eventPatternMatches(patternBody, candidate);
}

/* ── Projection ────────────────────────────────────────────────────── */

export function minProjection(a: EventProjection, b: EventProjection): EventProjection {
  return PROJECTION_RANK[a] <= PROJECTION_RANK[b] ? a : b;
}

/**
 * Pure projection policy aligned with Rust `project_payload`. `full` returns
 * the payload untouched; `minimized` keeps only the descriptor's allow-listed
 * identity/resource keys that are actually present; `signal` carries just the
 * event type. The wrapper never invents fields.
 */
export function projectEventPayload(
  eventName: string,
  payload: unknown,
  projection: EventProjection,
): unknown {
  const canonical = safeCanonicalName(eventName);
  if (projection === 'full') return payload;
  if (projection === 'signal') return { type: canonical };

  const source =
    payload !== null && typeof payload === 'object' ? (payload as Record<string, unknown>) : {};
  const descriptor = describeEvent(canonical);
  const out: Record<string, unknown> = { type: canonical };
  for (const key of descriptor.minFields) {
    if (Object.prototype.hasOwnProperty.call(source, key)) out[key] = source[key];
  }
  return out;
}

function safeCanonicalName(eventName: string): string {
  try {
    return canonicalEventName(eventName);
  } catch {
    return eventName.trim();
  }
}

/* ── Trust ceiling and total PDP ──────────────────────────────────── */

/** Trust-tier projection ceiling before owner consent. Unknown → signal. */
export function trustTierCeiling(trustTier: number): EventProjection {
  switch (trustTier) {
    case TRUST_TIER_OFFICIAL:
      return 'full';
    case TRUST_TIER_VERIFIED:
      return 'minimized';
    case TRUST_TIER_COMMUNITY:
    case TRUST_TIER_UNTRUSTED:
      return 'signal';
    default:
      return 'signal';
  }
}

function deny(
  reason: EventDecision['reason'],
  resource: string,
): EventDecision {
  return { allowed: false, projection: 'signal', reason, resource };
}

/**
 * Authorize one event subscription. Total and fail-closed: every malformed or
 * unauthorized path returns a typed deny decision rather than throwing. Order
 * mirrors Rust `authorize` exactly.
 */
export function authorizeEventDecision(input: EventPolicyInput): EventDecision {
  if (input.pluginId.trim().length === 0) {
    return deny('invalid-request', '');
  }

  let event: string;
  try {
    event = canonicalEventName(input.event);
  } catch {
    return deny('invalid-request', '');
  }
  const resource = `${EVENT_RESOURCE_PREFIX}${event}`;

  if (!input.capabilities.includes(EVENTS_SUBSCRIBE_CAPABILITY)) {
    return deny('missing-capability', resource);
  }

  const declared = input.declaredResources.find((pattern) => resourceMatches(pattern, event));
  if (!declared) {
    return deny('not-declared', resource);
  }

  const grant = input.grants.find((candidate) => resourceMatches(candidate.resource, event));
  if (!grant) {
    return deny('no-grant', resource);
  }

  const descriptor = describeEvent(event);

  if (descriptor.sensitivity === 'high-fanout' && grant.allowHighFanout !== true) {
    return deny('high-fanout-disabled', resource);
  }

  const consented = input.consents.some((pattern) => resourceMatches(pattern, event));
  if (requiresEventConsent(descriptor.sensitivity) && !consented) {
    return deny('consent-required', resource);
  }

  const requested: EventProjection = input.requestedProjection ?? 'minimized';

  // Ceiling resolution: trust tier first, the grant ceiling can only narrow,
  // explicit consent elevates to full, then hard class caps (high-fanout and
  // unknown vocabulary) force signal.
  let ceiling = trustTierCeiling(input.trustTier);
  if (grant.maxProjection) ceiling = minProjection(ceiling, grant.maxProjection);
  if (consented) ceiling = 'full';
  if (descriptor.sensitivity === 'high-fanout' || descriptor.sensitivity === 'unknown') {
    ceiling = 'signal';
  }

  const projection = minProjection(requested, ceiling);
  return {
    allowed: true,
    projection,
    reason: 'ok',
    resource,
    matchedResource: grant.resource,
  };
}
