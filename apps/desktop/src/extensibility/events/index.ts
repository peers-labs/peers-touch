/**
 * D22 plugin event capability — production renderer module.
 *
 * Public surface for the follow-up bridge slice: the per-session wrapper, the
 * Authorizer/HostEventSource seams and the Rust-aligned vocabulary. The bridge
 * slice supplies the Tauri-backed Authorizer (the Rust `event_policy` kernel is
 * the single authoritative allow/deny PDP) and the kernel `eventBus`-backed
 * HostEventSource adapter; nothing here invokes Tauri or imports the kernel bus.
 *
 * Authorization is intentionally NOT re-exported here as a decision engine:
 * the TS `authorizeEventDecision` / `LocalReferenceAuthorizer` mirrors live in
 * `eventPolicy.ts` / `authorizers.ts` for parity tests only and are not part of
 * the production decision path. The wrapper always evaluates through the
 * injected {@link Authorizer}.
 */
export {
  EventPolicyError,
  HOST_EVENT_CATALOG,
  TRUST_TIER_COMMUNITY,
  TRUST_TIER_OFFICIAL,
  TRUST_TIER_UNTRUSTED,
  TRUST_TIER_VERIFIED,
  canonicalEventName,
  describeEvent,
  eventPatternMatches,
  eventResourceName,
  projectEventPayload,
  resourceMatches,
} from './eventPolicy';
export { denyAllAuthorizer } from './authorizers';
export { EventAuthorizerError, PluginEventWrapper } from './pluginEventWrapper';
export type {
  Authorizer,
  EventAuditEntry,
  EventDecision,
  EventDecisionReason,
  EventDenyReason,
  EventDescriptor,
  EventGrant,
  EventPolicyDenyReason,
  EventPolicyInput,
  EventProjection,
  EventSensitivity,
  EventSessionDenyReason,
  EventSubscribeRequest,
  EventTrustTierRank,
  HostEvent,
  HostEventHandler,
  HostEventSource,
  PluginEventWrapperOptions,
  SubscribeResult,
  Unsubscribe,
  WrapperFrame,
  WrapperStats,
} from './types';
