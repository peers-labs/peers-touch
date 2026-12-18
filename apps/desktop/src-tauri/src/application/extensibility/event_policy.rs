//! D22 plugin event capability — pure policy core (PEP decision kernel).
//!
//! This module is the Rust port of the accepted behavior oracle
//! `packages/prototypes/shared/ui-system/extensibility/plugin-event-wrapper.ts`
//! (the `authorizeEventSubscription` matrix and the projection rules). It is a
//! pure, total decision function: no I/O, no Tauri, no async, no queue, no
//! session lifecycle and no bridge transport. Those belong to the follow-up
//! wrapper/bridge slice, which feeds an [`EventPolicyInput`] assembled from the
//! same manifest/trust/grant/consent records used by `applets_invoke`.
//!
//! Control plane reused rather than duplicated:
//! - segment matching shares [`super::runtime::proxy::segments_match`] with the
//!   HTTP proxy allowlist (the event mode is exactly-one-segment `*`);
//! - the `events.subscribe` bridge capability is checked with
//!   [`crate::domain::applets::authorize_manifest_permission`];
//! - event/capability name normalization reuses
//!   [`crate::domain::applets::normalize_capability`];
//! - trust tiers use the L0..L3 vocabulary and
//!   [`super::install::records::TRUST_TIER_UNTRUSTED`] fail-closed constant;
//!   callers normally pass [`super::install::records::InstalledRecord::resolved_trust_tier`].
//!
//! Fail-closed rules: an empty identity or malformed event name denies; an
//! unknown trust tier collapses to the L3 ceiling (`signal`); an event class
//! absent from the catalog is treated as the strictest profile (explicit
//! consent plus a `signal` ceiling). The TS prototype defaults unknown events
//! to `normal` for prototype convenience; the Host kernel deliberately tightens
//! that default (see `docs/architecture/shared/extensibility/plugin-entry-and-host-event-bus.md`
//! §6 and the delegated D22 core contract).

// The wrapper/bridge slice is the first production caller of this kernel; in
// this slice the public API is exercised by the unit tests below, so the
// non-test build reports the staged surface as dead code.
#![allow(dead_code)]

use serde_json::{json, Value};

use crate::domain::applets::{authorize_manifest_permission, normalize_capability};

use super::install::records::TRUST_TIER_UNTRUSTED;
use super::runtime::proxy::{segments_match, WildcardMode};

/// Prefix of every event capability resource, e.g. `event.moment.created`.
pub const EVENT_RESOURCE_PREFIX: &str = "event.";

/// Bridge capability required before any event subscription is evaluated.
pub const EVENTS_SUBSCRIBE_CAPABILITY: &str = "events.subscribe";

/// Stable machine code returned on an allowed decision.
pub const REASON_OK: &str = "ok";

/// Payload projection level. Order is also the restrictiveness order used by
/// [`Projection::min`] (signal < minimized < full).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Projection {
    /// Only the event type is delivered.
    Signal,
    /// Only the descriptor allow-listed identity/resource keys survive.
    Minimized,
    /// The untouched payload is delivered.
    Full,
}

impl Projection {
    /// Wire/protocol vocabulary matching the SDK `projection` field.
    pub fn wire(self) -> &'static str {
        match self {
            Self::Signal => "signal",
            Self::Minimized => "minimized",
            Self::Full => "full",
        }
    }
}

/// Event sensitivity/classification. `Message` and `Identity` are the two
/// sensitive families the D22 contract requires the taxonomy to distinguish;
/// both map to the prototype's `sensitive` gate.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EventSensitivity {
    /// Ordinary social/content/task events (`moment.*`, `task.*`).
    Normal,
    /// Direct message content/metadata (`chat.message.*`).
    Message,
    /// Identity, authentication and session events (`auth.*`).
    Identity,
    /// High-fanout events (`presence.typing`): closed unless the grant opts in.
    HighFanout,
    /// Critical control-plane events (`plugin.grant.revoked`): in the later
    /// wrapper slice these use the reliable lane; the PDP gate stays normal.
    Critical,
    /// Any event outside the catalog/family rules. Strictest profile.
    Unknown,
}

impl EventSensitivity {
    /// Sensitive classes require explicit owner consent even for L0.
    pub fn requires_consent(self) -> bool {
        matches!(self, Self::Message | Self::Identity | Self::Unknown)
    }

    pub fn is_high_fanout(self) -> bool {
        matches!(self, Self::HighFanout)
    }

    /// Unknown vocabulary is capped at signal regardless of consent/trust.
    pub fn is_strict_unknown(self) -> bool {
        matches!(self, Self::Unknown)
    }
}

/// Static descriptor for one event family. `min_fields` is the allow-list used
/// by [`project_payload`] at [`Projection::Minimized`]; the wrapper never invents
/// fields.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct EventDescriptor {
    pub sensitivity: EventSensitivity,
    pub min_fields: &'static [&'static str],
}

/// Sample of the host vocabulary, mirrored from the prototype oracle. The real
/// bus publishes the full `kernel/events` set; this catalog classifies the
/// exercised events plus stable family prefixes.
const EVENT_CATALOG: &[(&str, EventDescriptor)] = &[
    (
        "moment.created",
        EventDescriptor {
            sensitivity: EventSensitivity::Normal,
            min_fields: &["id", "momentId", "actorId"],
        },
    ),
    (
        "moment.commented",
        EventDescriptor {
            sensitivity: EventSensitivity::Normal,
            min_fields: &["id", "momentId", "actorId"],
        },
    ),
    (
        "task.completed",
        EventDescriptor {
            sensitivity: EventSensitivity::Normal,
            min_fields: &["taskId", "actorId"],
        },
    ),
    (
        "chat.message.received",
        EventDescriptor {
            sensitivity: EventSensitivity::Message,
            min_fields: &["messageId", "conversationId", "senderId"],
        },
    ),
    (
        "auth.session.changed",
        EventDescriptor {
            sensitivity: EventSensitivity::Identity,
            min_fields: &["sessionId", "actorId"],
        },
    ),
    (
        "presence.typing",
        EventDescriptor {
            sensitivity: EventSensitivity::HighFanout,
            min_fields: &["conversationId"],
        },
    ),
    (
        "plugin.grant.revoked",
        EventDescriptor {
            sensitivity: EventSensitivity::Critical,
            min_fields: &["pluginId"],
        },
    ),
];

/// Classify a canonical (trimmed, lower-cased, dot-segment) host event name.
/// Exact catalog entries win; stable family prefixes then classify sibling
/// events; anything else fails closed to [`EventSensitivity::Unknown`].
pub fn describe_event(event_name: &str) -> EventDescriptor {
    if let Some((_, descriptor)) = EVENT_CATALOG.iter().find(|(name, _)| *name == event_name) {
        return *descriptor;
    }
    let sensitivity = if event_name == "auth" || event_name.starts_with("auth.") {
        EventSensitivity::Identity
    } else if event_name == "chat.message" || event_name.starts_with("chat.message.") {
        EventSensitivity::Message
    } else if event_name == "presence" || event_name.starts_with("presence.") {
        EventSensitivity::HighFanout
    } else if event_name == "moment"
        || event_name.starts_with("moment.")
        || event_name == "task"
        || event_name.starts_with("task.")
    {
        EventSensitivity::Normal
    } else {
        EventSensitivity::Unknown
    };
    EventDescriptor {
        sensitivity,
        min_fields: &[],
    }
}

/// Errors for malformed caller-supplied identity/event input. The PDP itself is
/// total: [`authorize`] maps these to a fail-closed [`DenyReason::InvalidRequest`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum EventPolicyError {
    /// The principal has no non-empty plugin identity.
    EmptyPluginIdentity,
    /// The event name is empty after normalization.
    EmptyEventName,
    /// The event name contains structurally illegal segments.
    InvalidEventName(String),
}

impl std::fmt::Display for EventPolicyError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::EmptyPluginIdentity => write!(f, "event policy requires a plugin identity"),
            Self::EmptyEventName => write!(f, "event name must not be empty"),
            Self::InvalidEventName(name) => {
                write!(f, "invalid dot-segment event name: {name:?}")
            }
        }
    }
}

impl std::error::Error for EventPolicyError {}

/// Normalize a host event name (`moment.created`) into its canonical bare name
/// and validate its dot-segment grammar. Accepts an already-prefixed
/// `event.moment.created` idempotently.
pub fn canonical_event_name(raw: &str) -> Result<String, EventPolicyError> {
    let normalized = normalize_capability(raw);
    let normalized = normalized
        .strip_prefix(EVENT_RESOURCE_PREFIX)
        .unwrap_or(&normalized);
    let normalized = normalized.trim();
    if normalized.is_empty() {
        return Err(EventPolicyError::EmptyEventName);
    }
    validate_event_segments(normalized)?;
    Ok(normalized.to_string())
}

/// Build the canonical capability resource for a host event:
/// `moment.created` -> `event.moment.created`.
pub fn event_resource_name(raw_event: &str) -> Result<String, EventPolicyError> {
    Ok(format!(
        "{EVENT_RESOURCE_PREFIX}{}",
        canonical_event_name(raw_event)?
    ))
}

fn validate_event_segments(name: &str) -> Result<(), EventPolicyError> {
    for segment in name.split('.') {
        if segment.is_empty()
            || segment == "*"
            || segment.contains(char::is_whitespace)
            || segment.contains('/')
            || segment.contains('\\')
        {
            return Err(EventPolicyError::InvalidEventName(name.to_string()));
        }
    }
    Ok(())
}

fn validate_principal(plugin_id: &str) -> Result<(), EventPolicyError> {
    if plugin_id.trim().is_empty() {
        Err(EventPolicyError::EmptyPluginIdentity)
    } else {
        Ok(())
    }
}

/// Match an `event.`-prefixed (or bare) resource pattern against a host event
/// name using exact-one-segment wildcard semantics. Malformed patterns or
/// event names match nothing (fail-closed).
pub fn resource_matches(resource_pattern: &str, event_name: &str) -> bool {
    let normalized_pattern = normalize_capability(resource_pattern);
    let pattern_body = normalized_pattern
        .strip_prefix(EVENT_RESOURCE_PREFIX)
        .unwrap_or(&normalized_pattern);
    if pattern_body.split('.').any(|segment| segment.is_empty()) {
        return false;
    }
    let candidate = match canonical_event_name(event_name) {
        Ok(candidate) => candidate,
        Err(_) => return false,
    };
    let template: Vec<&str> = pattern_body.split('.').collect();
    let candidate_segments: Vec<&str> = candidate.split('.').collect();
    segments_match(&template, &candidate_segments, WildcardMode::ExactSegment)
}

/// Owner grant for event resources. Mirrors the prototype `EventGrant`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EventGrant {
    /// `event.<name>` or `event.<segment>.*` resource pattern.
    pub resource: String,
    /// Owner ceiling; can only narrow the trust-tier ceiling.
    pub max_projection: Option<Projection>,
    /// High-fanout events are closed by default; an explicit grant opts in.
    pub allow_high_fanout: bool,
}

impl EventGrant {
    pub fn new(resource: impl Into<String>) -> Self {
        Self {
            resource: resource.into(),
            max_projection: None,
            allow_high_fanout: false,
        }
    }

    pub fn with_max_projection(mut self, projection: Projection) -> Self {
        self.max_projection = Some(projection);
        self
    }

    pub fn with_high_fanout_opt_in(mut self) -> Self {
        self.allow_high_fanout = true;
        self
    }
}

/// Everything the PDP needs for one subscription decision. The host/bridge
/// assembles this from the trusted manifest snapshot, the resolved install
/// trust tier and the owner grant/consent stores; this module never loads them.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EventPolicyInput<'a> {
    pub plugin_id: &'a str,
    /// Resolved tier (`InstalledRecord::resolved_trust_tier`): 0 L0 … 3 L3.
    pub trust_tier: u8,
    /// Bridge capabilities declared by the manifest (`events.subscribe`).
    pub capabilities: &'a [String],
    /// Event resource patterns declared by the manifest (outer permission set).
    pub declared_resources: &'a [String],
    /// Owner grants (delegated permission set).
    pub grants: &'a [EventGrant],
    /// Resource patterns the owner explicitly consented to (sensitive/full).
    pub consents: &'a [String],
    /// Concrete host event name, e.g. `chat.message.received`.
    pub event: &'a str,
    /// Caller-requested projection; defaults to [`Projection::Minimized`].
    pub requested_projection: Option<Projection>,
}

/// Typed denial reason. Codes are the stable kebab-case wire vocabulary of the
/// prototype oracle; the bridge maps them to `CAPABILITY_DENIED` /
/// `SCOPE_DENIED` / `CONSENT_REQUIRED`. Session-only reasons (`limit-exceeded`,
/// `disposed`) belong to the later wrapper slice.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DenyReason {
    InvalidRequest,
    MissingCapability,
    NotDeclared,
    NoGrant,
    ConsentRequired,
    HighFanoutDisabled,
}

impl DenyReason {
    pub fn code(self) -> &'static str {
        match self {
            Self::InvalidRequest => "invalid-request",
            Self::MissingCapability => "missing-capability",
            Self::NotDeclared => "not-declared",
            Self::NoGrant => "no-grant",
            Self::ConsentRequired => "consent-required",
            Self::HighFanoutDisabled => "high-fanout-disabled",
        }
    }
}

/// Structured audit hint. The PDP never writes audit itself; the bridge maps
/// this onto the existing `emit_audit` allow/deny outcome vocabulary.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AuditHint {
    Allow { projection: Projection },
    Deny { reason: DenyReason },
}

impl AuditHint {
    /// Prototype/audit-sink outcome vocabulary.
    pub fn outcome_code(self) -> &'static str {
        match self {
            Self::Allow { .. } => "allow",
            Self::Deny { .. } => "deny",
        }
    }
}

/// One subscription authorization decision.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Decision {
    pub allowed: bool,
    /// Resolved projection when allowed; conservative `signal` on denial.
    pub projection: Projection,
    /// Stable code: [`REASON_OK`] on allow, otherwise [`DenyReason::code`].
    pub reason: &'static str,
    pub audit: AuditHint,
    /// Canonical resource under evaluation (`event.<segments>`).
    pub resource: String,
    /// Grant resource pattern that admitted the request (allow only).
    pub matched_resource: Option<String>,
}

impl Decision {
    fn allow(projection: Projection, resource: String, matched_resource: String) -> Self {
        Self {
            allowed: true,
            projection,
            reason: REASON_OK,
            audit: AuditHint::Allow { projection },
            resource,
            matched_resource: Some(matched_resource),
        }
    }

    fn deny(reason: DenyReason, resource: String) -> Self {
        Self {
            allowed: false,
            projection: Projection::Signal,
            reason: reason.code(),
            audit: AuditHint::Deny { reason },
            resource,
            matched_resource: None,
        }
    }
}

/// Trust-tier projection ceiling before owner consent. Unknown/out-of-range
/// tiers collapse to the L3 ceiling (`signal`).
pub fn trust_ceiling(trust_tier: u8) -> Projection {
    match trust_tier {
        0 => Projection::Full,
        1 => Projection::Minimized,
        2 | TRUST_TIER_UNTRUSTED => Projection::Signal,
        _ => Projection::Signal,
    }
}

/// Authorize one event subscription. Mirrors the prototype
/// `authorizeEventSubscription` ordering and is total: every malformed or
/// unauthorised path yields a deny decision rather than a panic.
pub fn authorize(input: &EventPolicyInput<'_>) -> Decision {
    if validate_principal(input.plugin_id).is_err() {
        return Decision::deny(DenyReason::InvalidRequest, String::new());
    }
    let event = match canonical_event_name(input.event) {
        Ok(event) => event,
        Err(_) => return Decision::deny(DenyReason::InvalidRequest, String::new()),
    };
    let resource = format!("{EVENT_RESOURCE_PREFIX}{event}");

    if !authorize_manifest_permission(input.capabilities, EVENTS_SUBSCRIBE_CAPABILITY) {
        return Decision::deny(DenyReason::MissingCapability, resource);
    }

    let declared = input
        .declared_resources
        .iter()
        .find(|pattern| resource_matches(pattern, &event));
    if declared.is_none() {
        return Decision::deny(DenyReason::NotDeclared, resource);
    }

    let grant = match input
        .grants
        .iter()
        .find(|grant| resource_matches(&grant.resource, &event))
    {
        Some(grant) => grant,
        None => return Decision::deny(DenyReason::NoGrant, resource),
    };

    let descriptor = describe_event(&event);

    if descriptor.sensitivity.is_high_fanout() && !grant.allow_high_fanout {
        return Decision::deny(DenyReason::HighFanoutDisabled, resource);
    }

    let consented = input
        .consents
        .iter()
        .any(|pattern| resource_matches(pattern, &event));

    if descriptor.sensitivity.requires_consent() && !consented {
        return Decision::deny(DenyReason::ConsentRequired, resource);
    }

    let requested = input.requested_projection.unwrap_or(Projection::Minimized);

    // Ceiling resolution: trust tier first, grant ceiling can only narrow, an
    // explicit consent elevates to full, then hard class caps (high-fanout and
    // unknown vocabulary) force signal.
    let mut ceiling = trust_ceiling(input.trust_tier);
    if let Some(grant_ceiling) = grant.max_projection {
        ceiling = ceiling.min(grant_ceiling);
    }
    if consented {
        ceiling = Projection::Full;
    }
    if descriptor.sensitivity.is_high_fanout() || descriptor.sensitivity.is_strict_unknown() {
        ceiling = Projection::Signal;
    }

    let projection = requested.min(ceiling);
    Decision::allow(projection, resource, grant.resource.clone())
}

/// Pure payload projection. `full` returns the payload (cloned across the Rust
/// boundary); `signal` carries only the event type; `minimized` keeps the
/// descriptor allow-listed keys that are actually present. Never invents fields.
pub fn project_payload(event_name: &str, payload: &Value, projection: Projection) -> Value {
    let event = canonical_event_name(event_name).unwrap_or_else(|_| event_name.trim().to_string());
    match projection {
        Projection::Full => payload.clone(),
        Projection::Signal => json!({ "type": event }),
        Projection::Minimized => {
            let mut out = serde_json::Map::new();
            out.insert("type".to_string(), Value::String(event.clone()));
            if let Some(object) = payload.as_object() {
                for key in describe_event(&event).min_fields {
                    if let Some(value) = object.get(*key) {
                        out.insert((*key).to_string(), value.clone());
                    }
                }
            }
            Value::Object(out)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::application::extensibility::runtime::proxy::path_matches;

    /// Owned mirror of the TS `principal()` fixture; call [`Harness::input`].
    struct Harness {
        plugin_id: String,
        trust_tier: u8,
        capabilities: Vec<String>,
        declared_resources: Vec<String>,
        grants: Vec<EventGrant>,
        consents: Vec<String>,
        requested_projection: Option<Projection>,
    }

    impl Harness {
        fn principal() -> Self {
            Self {
                plugin_id: "peers.storefront".to_string(),
                trust_tier: 0,
                capabilities: vec!["events.subscribe".to_string()],
                declared_resources: vec![
                    "event.moment.*".to_string(),
                    "event.task.*".to_string(),
                    "event.chat.message.received".to_string(),
                    "event.auth.*".to_string(),
                    "event.presence.*".to_string(),
                ],
                grants: vec![
                    EventGrant::new("event.moment.*"),
                    EventGrant::new("event.task.*"),
                    EventGrant::new("event.chat.message.received"),
                    EventGrant::new("event.auth.*"),
                    EventGrant::new("event.presence.*"),
                ],
                consents: Vec::new(),
                requested_projection: None,
            }
        }

        fn input<'a>(&'a self, event: &'a str) -> EventPolicyInput<'a> {
            EventPolicyInput {
                plugin_id: &self.plugin_id,
                trust_tier: self.trust_tier,
                capabilities: &self.capabilities,
                declared_resources: &self.declared_resources,
                grants: &self.grants,
                consents: &self.consents,
                event,
                requested_projection: self.requested_projection,
            }
        }

        fn decide(&self, event: &str) -> Decision {
            authorize(&self.input(event))
        }
    }

    fn strings(values: &[&str]) -> Vec<String> {
        values.iter().map(|value| (*value).to_string()).collect()
    }

    /* ── Segment-aware resource matching ─────────────────────────────── */

    #[test]
    fn matches_single_segment_wildcard() {
        assert!(resource_matches("event.moment.*", "moment.commented"));
        assert!(resource_matches("event.moment.*", "moment.created"));
    }

    #[test]
    fn bare_resource_is_not_a_prefix() {
        assert!(!resource_matches("event.moment", "moment.commented"));
        assert!(!resource_matches("moment", "moment.commented"));
    }

    #[test]
    fn one_segment_wildcard_does_not_cross_segment_boundaries() {
        assert!(!resource_matches("event.moment.*", "moment"));
        assert!(!resource_matches("event.moment.*", "moment.admin.secret"));
        assert!(!resource_matches("event.moment.*", "moment.created.extra"));
        assert!(!resource_matches("event.moment.*", "moments.created"));
    }

    #[test]
    fn matches_exact_resources() {
        assert!(resource_matches(
            "event.moment.commented",
            "moment.commented"
        ));
        assert!(!resource_matches(
            "event.moment.commented",
            "moment.created"
        ));
    }

    #[test]
    fn shared_core_keeps_http_tail_wildcard_semantics() {
        // Extraction must not change the proxy allowlist behavior.
        assert!(path_matches("/sync/*", "/sync/words"));
        assert!(path_matches("/sync/*", "/sync/cards/w1/grade"));
        assert!(!path_matches("/sync/*", "/sync"));
        assert!(!path_matches("/sync/*", "/sync-evil"));
        assert!(!path_matches("/sync/*", "/sync/../etc"));
    }

    /* ── Authorization matrix ───────────────────────────────────────── */

    #[test]
    fn allows_l0_official_full_for_declared_granted_normal_event() {
        let mut harness = Harness::principal();
        harness.requested_projection = Some(Projection::Full);
        let decision = harness.decide("moment.commented");
        assert!(decision.allowed);
        assert_eq!(decision.projection, Projection::Full);
        assert_eq!(decision.reason, "ok");
        assert_eq!(decision.resource, "event.moment.commented");
        assert_eq!(decision.matched_resource.as_deref(), Some("event.moment.*"));
        assert_eq!(
            decision.audit,
            AuditHint::Allow {
                projection: Projection::Full
            }
        );
    }

    #[test]
    fn denies_when_bridge_capability_missing() {
        let mut harness = Harness::principal();
        harness.capabilities.clear();
        let decision = harness.decide("moment.commented");
        assert!(!decision.allowed);
        assert_eq!(decision.reason, "missing-capability");
        assert_eq!(
            decision.audit,
            AuditHint::Deny {
                reason: DenyReason::MissingCapability
            }
        );
    }

    #[test]
    fn denies_when_manifest_did_not_declare_resource() {
        let mut harness = Harness::principal();
        harness.declared_resources = strings(&["event.task.*"]);
        let decision = harness.decide("moment.commented");
        assert!(!decision.allowed);
        assert_eq!(decision.reason, "not-declared");
    }

    #[test]
    fn denies_when_no_owner_grant_covers_resource() {
        let mut harness = Harness::principal();
        harness.grants.clear();
        let decision = harness.decide("moment.commented");
        assert!(!decision.allowed);
        assert_eq!(decision.reason, "no-grant");
    }

    #[test]
    fn caps_l1_at_minimized_even_when_full_requested() {
        let mut harness = Harness::principal();
        harness.trust_tier = 1;
        harness.requested_projection = Some(Projection::Full);
        let decision = harness.decide("moment.commented");
        assert!(decision.allowed);
        assert_eq!(decision.projection, Projection::Minimized);
    }

    #[test]
    fn caps_l2_at_signal() {
        let mut harness = Harness::principal();
        harness.trust_tier = 2;
        harness.requested_projection = Some(Projection::Minimized);
        let decision = harness.decide("moment.commented");
        assert!(decision.allowed);
        assert_eq!(decision.projection, Projection::Signal);
    }

    #[test]
    fn caps_l3_at_signal() {
        let mut harness = Harness::principal();
        harness.trust_tier = TRUST_TIER_UNTRUSTED;
        harness.requested_projection = Some(Projection::Full);
        let decision = harness.decide("moment.commented");
        assert!(decision.allowed);
        assert_eq!(decision.projection, Projection::Signal);
    }

    #[test]
    fn unknown_trust_tier_fails_closed_to_signal() {
        assert_eq!(trust_ceiling(9), Projection::Signal);
        let mut harness = Harness::principal();
        harness.trust_tier = 9;
        harness.requested_projection = Some(Projection::Full);
        let decision = harness.decide("moment.commented");
        assert!(decision.allowed);
        assert_eq!(decision.projection, Projection::Signal);
    }

    #[test]
    fn consent_elevates_l1_to_full() {
        let mut harness = Harness::principal();
        harness.trust_tier = 1;
        harness.consents = strings(&["event.moment.*"]);
        harness.requested_projection = Some(Projection::Full);
        let decision = harness.decide("moment.commented");
        assert!(decision.allowed);
        assert_eq!(decision.projection, Projection::Full);
    }

    #[test]
    fn sensitive_event_requires_consent_even_for_l0() {
        let decision = Harness::principal().decide("chat.message.received");
        assert!(!decision.allowed);
        assert_eq!(decision.reason, "consent-required");
    }

    #[test]
    fn sensitive_event_allows_full_after_consent() {
        let mut harness = Harness::principal();
        harness.consents = strings(&["event.chat.message.received"]);
        harness.requested_projection = Some(Projection::Full);
        let decision = harness.decide("chat.message.received");
        assert!(decision.allowed);
        assert_eq!(decision.projection, Projection::Full);
    }

    #[test]
    fn consent_pattern_respects_segment_semantics() {
        let mut harness = Harness::principal();
        // Bare two-segment prefix must not cover the three-segment event.
        harness.consents = strings(&["event.chat.message"]);
        let decision = harness.decide("chat.message.received");
        assert!(!decision.allowed);
        assert_eq!(decision.reason, "consent-required");
    }

    #[test]
    fn high_fanout_closed_until_opt_in_then_signal_only() {
        let denied = Harness::principal().decide("presence.typing");
        assert!(!denied.allowed);
        assert_eq!(denied.reason, "high-fanout-disabled");

        let mut harness = Harness::principal();
        harness.grants = vec![EventGrant::new("event.presence.*").with_high_fanout_opt_in()];
        harness.consents = strings(&["event.presence.*"]);
        harness.requested_projection = Some(Projection::Full);
        let allowed = harness.decide("presence.typing");
        assert!(allowed.allowed);
        assert_eq!(allowed.projection, Projection::Signal);
    }

    #[test]
    fn grant_ceiling_can_narrow_trust_ceiling() {
        let mut harness = Harness::principal();
        harness.grants =
            vec![EventGrant::new("event.moment.*").with_max_projection(Projection::Signal)];
        harness.requested_projection = Some(Projection::Full);
        let decision = harness.decide("moment.commented");
        assert!(decision.allowed);
        assert_eq!(decision.projection, Projection::Signal);
    }

    /* ── Strict fail-closed taxonomy ─────────────────────────────────── */

    #[test]
    fn unknown_event_class_is_strictest() {
        // Unknown event with the default fixture coverage: not declared.
        let denied = Harness::principal().decide("some.new.event");
        assert!(!denied.allowed);
        assert_eq!(denied.reason, "not-declared");

        // A two-segment unknown event covered by a matching two-segment
        // wildcard (`*` is exactly one segment, so `event.*` cannot cover it).
        let mut harness = Harness::principal();
        harness.declared_resources = strings(&["event.*.*"]);
        harness.grants = vec![EventGrant::new("event.*.*")];
        harness.requested_projection = Some(Projection::Full);

        let without_consent = harness.decide("unknown.thing");
        assert!(!without_consent.allowed);
        assert_eq!(without_consent.reason, "consent-required");

        harness.consents = strings(&["event.*.*"]);
        let with_consent = harness.decide("unknown.thing");
        assert!(with_consent.allowed);
        // Even with consent, unknown vocabulary stays at signal.
        assert_eq!(with_consent.projection, Projection::Signal);
    }

    #[test]
    fn identity_auth_family_is_sensitive() {
        // `event.auth.*` covers only `auth.<one segment>`; the three-segment
        // `auth.session.changed` needs the exact resource or `event.auth.*.*`.
        assert!(resource_matches("event.auth.*.*", "auth.session.changed"));
        assert!(!resource_matches("event.auth.*", "auth.session.changed"));

        let mut harness = Harness::principal();
        harness.declared_resources = strings(&["event.auth.session.changed"]);
        harness.grants = vec![EventGrant::new("event.auth.session.changed")];
        harness.requested_projection = Some(Projection::Full);

        let decision = harness.decide("auth.session.changed");
        assert!(!decision.allowed);
        assert_eq!(decision.reason, "consent-required");

        harness.consents = strings(&["event.auth.session.changed"]);
        let decision = harness.decide("auth.session.changed");
        assert!(decision.allowed);
        assert_eq!(decision.projection, Projection::Full);
    }

    /* ── Empty identity / illegal resource fail-closed ───────────────── */

    #[test]
    fn empty_plugin_identity_denies() {
        let mut harness = Harness::principal();
        harness.plugin_id = "   ".to_string();
        let decision = harness.decide("moment.commented");
        assert!(!decision.allowed);
        assert_eq!(decision.reason, "invalid-request");
        assert_eq!(decision.resource, "");
    }

    #[test]
    fn empty_or_illegal_event_name_denies_without_panic() {
        for event in [
            "",
            "   ",
            "moment..created",
            ".moment.created",
            "moment.created.",
            "moment.*",
            "a/b.c",
        ] {
            let decision = Harness::principal().decide(event);
            assert!(!decision.allowed, "event {event:?} must be denied");
            assert_eq!(decision.reason, "invalid-request", "event {event:?}");
        }
    }

    #[test]
    fn malformed_grant_pattern_never_matches() {
        let mut harness = Harness::principal();
        harness.grants = vec![EventGrant::new("event.moment..")];
        let decision = harness.decide("moment.created");
        assert!(!decision.allowed);
        assert_eq!(decision.reason, "no-grant");
    }

    #[test]
    fn event_resource_name_normalizes_and_rejects() {
        assert_eq!(
            event_resource_name("moment.created").unwrap(),
            "event.moment.created"
        );
        assert_eq!(
            event_resource_name("event.moment.created").unwrap(),
            "event.moment.created"
        );
        assert!(matches!(
            event_resource_name("moment..created"),
            Err(EventPolicyError::InvalidEventName(_))
        ));
        assert!(matches!(
            event_resource_name("  "),
            Err(EventPolicyError::EmptyEventName)
        ));
    }

    /* ── Projection mapping ─────────────────────────────────────────── */

    #[test]
    fn project_full_returns_payload_unchanged() {
        let payload = json!({ "id": "m1", "body": "secret" });
        assert_eq!(
            project_payload("moment.commented", &payload, Projection::Full),
            payload
        );
    }

    #[test]
    fn project_minimized_keeps_only_allow_listed_fields() {
        let payload = json!({
            "id": "m1",
            "momentId": "mom-9",
            "actorId": "u7",
            "body": "secret full text",
            "content": { "hidden": true }
        });
        assert_eq!(
            project_payload("moment.commented", &payload, Projection::Minimized),
            json!({ "type": "moment.commented", "id": "m1", "momentId": "mom-9", "actorId": "u7" })
        );
    }

    #[test]
    fn project_signal_carries_only_type() {
        let payload = json!({ "id": "m1", "body": "secret" });
        assert_eq!(
            project_payload("moment.commented", &payload, Projection::Signal),
            json!({ "type": "moment.commented" })
        );
    }

    #[test]
    fn project_minimized_chat_keeps_message_identity_ids() {
        let payload = json!({
            "messageId": "msg1",
            "conversationId": "c1",
            "senderId": "s1",
            "text": "hello"
        });
        assert_eq!(
            project_payload("chat.message.received", &payload, Projection::Minimized),
            json!({
                "type": "chat.message.received",
                "messageId": "msg1",
                "conversationId": "c1",
                "senderId": "s1"
            })
        );
    }

    #[test]
    fn projection_ordering_matches_rank() {
        assert!(Projection::Signal < Projection::Minimized);
        assert!(Projection::Minimized < Projection::Full);
        assert_eq!(
            Projection::Full.min(Projection::Minimized),
            Projection::Minimized
        );
        assert_eq!(Projection::Signal.wire(), "signal");
        assert_eq!(DenyReason::NoGrant.code(), "no-grant");
        assert_eq!(
            AuditHint::Deny {
                reason: DenyReason::NoGrant
            }
            .outcome_code(),
            "deny"
        );
    }
}
