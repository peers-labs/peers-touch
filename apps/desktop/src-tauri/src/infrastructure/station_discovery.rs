#[cfg(test)]
use crate::model::peer::StationConnectionEnvelope;
#[cfg(test)]
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use libp2p_identity::PublicKey;
use prost::Message;
use rand::RngCore;
use reqwest::redirect::Policy;
use reqwest::Client;
use schema_core::{proto::schema_action::Action as SchemaAction, Link as SchemaLink};
use serde::Serialize;
use sha2::{Digest, Sha256};
use station_trust::{
    endpoint_tls_client_config, proto::PublicEndpointConnectionMaterial,
    verify_node_authorization_bytes, verify_public_connection_material,
    verify_station_route_attestation_bytes, VerifiedPublicEndpointConnectionMaterial,
};
#[cfg(any(test, feature = "acceptance-webdriver"))]
use std::path::Path;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tokio_util::sync::CancellationToken;

use crate::model::peer::{
    AccessEndpointOutcome, AccessEndpointRequest, AccessEndpointResponse, AccessEndpointRole,
    AccessEndpointSourceProof, AccessEndpointSourceProofStatement, StationConnectionGrantStatement,
    StationRouteAttestation, StationRouteStatement,
};
use station_trust::transport_identity::TransportIdentityScope;

const ACCESS_PATH: &str = "/.well-known/peers-touch/access";
const ACCESS_ENDPOINT_DOMAIN: &[u8] = b"peers-touch/access-endpoint/v1\0";
const ACCESS_DISPLAY_NAME_DOMAIN: &[u8] = b"peers-touch/access-endpoint-display-name/v1\0";
const ACCESS_ENDPOINT_SOURCE_PROOF_DOMAIN: &[u8] = b"peers-touch/access-endpoint-source-proof/v1\0";
const ACCESS_PROTOCOL_VERSION: u32 = 1;
const DISCOVERY_CHALLENGE_SIZE: usize = 32;
const CLOCK_SKEW_MS: i64 = 60_000;
const MAX_DISCOVERY_RESPONSE_BYTES: usize = 64 * 1024;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum VerifiedEndpointRole {
    DirectStation,
    Relay,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct VerifiedEndpoint {
    pub role: VerifiedEndpointRole,
    pub endpoint_peer_id: String,
    pub canonical_origin: String,
    pub endpoint_public_key: Vec<u8>,
    pub display_name: Option<String>,
    pub routes: Vec<VerifiedStationRoute>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct VerifiedStationRoute {
    pub station_peer_id: String,
    pub node_peer_id: String,
    pub station_root_public_key: Vec<u8>,
    pub node_authorization_digest: [u8; 32],
    pub authorization_epoch: u64,
    pub route_id: String,
    pub route_generation: u64,
    pub endpoint_origin: String,
    pub relay_peer_id: Option<String>,
    pub inner_tls_spki_sha256: Option<[u8; 32]>,
    pub addresses: Vec<String>,
    pub attestation_bytes: Option<Vec<u8>>,
    pub connection_grant: Option<Vec<u8>>,
    pub expires_at_unix_ms: Option<i64>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct StationDiscoveryError {
    pub code: &'static str,
    pub message: String,
    pub retryable: bool,
}

impl StationDiscoveryError {
    fn new(code: &'static str, message: impl Into<String>, retryable: bool) -> Self {
        Self {
            code,
            message: message.into(),
            retryable,
        }
    }
}

pub fn discover_station_input<F>(
    input: &str,
    sign_source_proof: F,
) -> Result<VerifiedEndpoint, StationDiscoveryError>
where
    F: FnOnce(TransportIdentityScope, &[u8]) -> Result<(Vec<u8>, Vec<u8>), String>,
{
    let parsed = parse_input(input)?;
    tauri::async_runtime::block_on(discover_parsed(parsed, None, sign_source_proof))
}

pub fn discover_station_input_bounded<F>(
    input: &str,
    cancellation: &CancellationToken,
    deadline: Instant,
    sign_source_proof: F,
) -> Result<VerifiedEndpoint, StationDiscoveryError>
where
    F: FnOnce(TransportIdentityScope, &[u8]) -> Result<(Vec<u8>, Vec<u8>), String>,
{
    let parsed = parse_input(input)?;
    // Dropping the async request stops both header and body waits. The existing
    // host runtime drives I/O; no detached blocking discovery worker survives.
    tauri::async_runtime::block_on(async {
        tokio::select! {
            biased;
            _ = cancellation.cancelled() => Err(StationDiscoveryError::new(
                "station_discovery_cancelled", "Station discovery was cancelled", false,
            )),
            _ = tokio::time::sleep_until(deadline.into()) => Err(StationDiscoveryError::new(
                "station_discovery_timeout", "Station discovery deadline expired", true,
            )),
            result = discover_parsed(parsed, None, sign_source_proof) => result,
        }
    })
}

pub fn discover_station_public_material<F>(
    material: &PublicEndpointConnectionMaterial,
    sign_source_proof: F,
) -> Result<VerifiedEndpoint, StationDiscoveryError>
where
    F: FnOnce(TransportIdentityScope, &[u8]) -> Result<(Vec<u8>, Vec<u8>), String>,
{
    let expected =
        verify_public_connection_material(material, true, unix_ms()).map_err(|error| {
            StationDiscoveryError::new(
                "station_public_material_invalid",
                format!("Public endpoint connection material is invalid: {error}"),
                false,
            )
        })?;
    let parsed = ParsedInput {
        origin: expected.canonical_discovery_origin.clone(),
        connection_grant: None,
        relay_peer_id: None,
        identity_scope: TransportIdentityScope::ProvisionalEndpointOrigin(
            expected.canonical_discovery_origin.clone(),
        ),
    };
    tauri::async_runtime::block_on(discover_parsed(parsed, Some(&expected), sign_source_proof))
}

async fn discover_parsed<F>(
    parsed: ParsedInput,
    expected: Option<&VerifiedPublicEndpointConnectionMaterial>,
    sign_source_proof: F,
) -> Result<VerifiedEndpoint, StationDiscoveryError>
where
    F: FnOnce(TransportIdentityScope, &[u8]) -> Result<(Vec<u8>, Vec<u8>), String>,
{
    let mut challenge = [0_u8; DISCOVERY_CHALLENGE_SIZE];
    rand::thread_rng().fill_bytes(&mut challenge);
    let source_proof = match (
        parsed.connection_grant.as_deref(),
        parsed.relay_peer_id.as_deref(),
    ) {
        (Some(grant), Some(relay_peer_id)) => {
            let statement = AccessEndpointSourceProofStatement {
                challenge: challenge.to_vec(),
                connection_grant_digest: Sha256::digest(grant).to_vec(),
                relay_peer_id: relay_peer_id.to_string(),
                client_protocol_version: ACCESS_PROTOCOL_VERSION,
            };
            let statement_bytes = statement.encode_to_vec();
            let mut signed = Vec::with_capacity(
                ACCESS_ENDPOINT_SOURCE_PROOF_DOMAIN.len() + statement_bytes.len(),
            );
            signed.extend_from_slice(ACCESS_ENDPOINT_SOURCE_PROOF_DOMAIN);
            signed.extend_from_slice(&statement_bytes);
            let (source_public_key, source_signature) =
                sign_source_proof(parsed.identity_scope.clone(), &signed).map_err(|error| {
                    StationDiscoveryError::new(
                        "station_discovery_unavailable",
                        format!("Could not sign the scoped Station transport identity: {error}"),
                        true,
                    )
                })?;
            Some(AccessEndpointSourceProof {
                statement_bytes,
                source_public_key,
                source_signature,
            })
        }
        (None, None) => None,
        _ => {
            return Err(invalid_discovery(
                "Private Station connection material has inconsistent Relay identity",
            ))
        }
    };
    let request = AccessEndpointRequest {
        challenge: challenge.to_vec(),
        connection_grant: parsed.connection_grant.clone().unwrap_or_default(),
        client_protocol_version: ACCESS_PROTOCOL_VERSION,
        source_proof,
    };
    let endpoint = format!("{}{}", parsed.origin, ACCESS_PATH);
    let response = discovery_client(expected)?
        .post(endpoint)
        .header("Accept", "application/protobuf")
        .header("X-Peers-Touch-Station-Presentation", "1")
        .header("Content-Type", "application/protobuf")
        .body(request.encode_to_vec())
        .send()
        .await
        .map_err(|error| {
            StationDiscoveryError::new(
                "station_unreachable",
                format!("The Station access endpoint is unavailable: {error}"),
                true,
            )
        })?;
    if !response.status().is_success() {
        return Err(StationDiscoveryError::new(
            "station_discovery_rejected",
            format!("Endpoint discovery returned {}", response.status()),
            response.status().is_server_error(),
        ));
    }
    let bytes = response.bytes().await.map_err(|error| {
        StationDiscoveryError::new(
            "station_discovery_invalid",
            format!("Could not read endpoint discovery response: {error}"),
            true,
        )
    })?;
    if bytes.len() > MAX_DISCOVERY_RESPONSE_BYTES {
        return Err(StationDiscoveryError::new(
            "station_discovery_invalid",
            "Endpoint discovery response exceeds the size limit",
            false,
        ));
    }
    let response = AccessEndpointResponse::decode(bytes.as_ref()).map_err(|error| {
        StationDiscoveryError::new(
            "station_discovery_invalid",
            format!("Endpoint discovery response is not canonical protobuf: {error}"),
            false,
        )
    })?;
    verify_discovery_response(
        &parsed.origin,
        parsed.connection_grant,
        &challenge,
        response,
        unix_ms(),
        expected,
    )
}

fn discovery_client(
    expected: Option<&VerifiedPublicEndpointConnectionMaterial>,
) -> Result<Client, StationDiscoveryError> {
    let mut builder = Client::builder()
        .use_rustls_tls()
        .timeout(Duration::from_secs(10))
        .redirect(Policy::none());
    if let Some(expected) = expected {
        if let Some(config) = endpoint_tls_client_config(&expected.tls_trust).map_err(|error| {
            StationDiscoveryError::new(
                "station_public_tls_invalid",
                format!("Public endpoint TLS trust is invalid: {error}"),
                false,
            )
        })? {
            builder = builder.use_preconfigured_tls(config);
        }
    }
    #[cfg(any(test, feature = "acceptance-webdriver"))]
    let builder = if expected.is_none() {
        if let Some(path) = std::env::var_os("PT_ACCEPTANCE_RELAY_TLS_CA_FILE") {
            if path.as_os_str().is_empty() {
                return Err(acceptance_tls_root_error(
                    "Acceptance Relay trust anchor path is empty",
                ));
            }
            builder.add_root_certificate(load_acceptance_tls_root(Path::new(&path))?)
        } else {
            builder
        }
    } else {
        builder
    };
    builder.build().map_err(|error| {
        StationDiscoveryError::new(
            "station_discovery_unavailable",
            format!("Could not initialize endpoint discovery: {error}"),
            true,
        )
    })
}

#[cfg(any(test, feature = "acceptance-webdriver"))]
fn load_acceptance_tls_root(path: &Path) -> Result<reqwest::Certificate, StationDiscoveryError> {
    let pem = std::fs::read(path)
        .map_err(|_| acceptance_tls_root_error("Acceptance Relay trust anchor is unavailable"))?;
    reqwest::Certificate::from_pem(&pem)
        .map_err(|_| acceptance_tls_root_error("Acceptance Relay trust anchor is invalid"))
}

#[cfg(any(test, feature = "acceptance-webdriver"))]
fn acceptance_tls_root_error(message: impl Into<String>) -> StationDiscoveryError {
    StationDiscoveryError::new("station_discovery_unavailable", message, false)
}

fn verify_discovery_response(
    requested_origin: &str,
    connection_grant: Option<Vec<u8>>,
    challenge: &[u8],
    response: AccessEndpointResponse,
    now_unix_ms: i64,
    expected: Option<&VerifiedPublicEndpointConnectionMaterial>,
) -> Result<VerifiedEndpoint, StationDiscoveryError> {
    let statement = crate::model::peer::AccessEndpointStatement::decode(
        response.endpoint_statement_bytes.as_slice(),
    )
    .map_err(|_| invalid_discovery("Endpoint statement cannot be decoded"))?;
    let endpoint_role = AccessEndpointRole::try_from(statement.endpoint_role).ok();
    let canonical_origin = normalize_origin(&statement.canonical_origin)?;
    let origin_is_valid = expected.map_or_else(
        || match endpoint_role {
            Some(AccessEndpointRole::DirectStation | AccessEndpointRole::Relay) => {
                canonical_origin == requested_origin.trim_end_matches('/')
            }
            _ => false,
        },
        |expected| {
            endpoint_role.map(|role| role as i32) == Some(expected.expected_endpoint_role as i32)
                && canonical_origin == expected.canonical_discovery_origin
        },
    );
    if statement.encode_to_vec() != response.endpoint_statement_bytes
        || statement.challenge != challenge
        || !origin_is_valid
        || !statement
            .protocol_versions
            .contains(&ACCESS_PROTOCOL_VERSION)
        || statement.issued_at_unix_ms > now_unix_ms + CLOCK_SKEW_MS
        || statement.expires_at_unix_ms < now_unix_ms - CLOCK_SKEW_MS
        || statement.expires_at_unix_ms <= statement.issued_at_unix_ms
    {
        return Err(invalid_discovery("Endpoint statement fields are invalid"));
    }
    let endpoint_public_key = verify_signed_statement(
        &response.endpoint_public_key,
        &response.endpoint_signature,
        ACCESS_ENDPOINT_DOMAIN,
        &response.endpoint_statement_bytes,
        &statement.endpoint_peer_id,
    )?;
    let verified = match endpoint_role {
        Some(AccessEndpointRole::DirectStation) => {
            if response.outcome != AccessEndpointOutcome::Ready as i32 || connection_grant.is_some()
            {
                return Err(invalid_discovery(
                    "Direct Station discovery outcome is invalid",
                ));
            }
            let node_authorization = response
                .node_authorization
                .as_ref()
                .ok_or_else(|| invalid_discovery("Direct Station node authorization is missing"))?;
            let verified_authorization = verify_node_authorization_bytes(
                &node_authorization.encode_to_vec(),
                now_unix_ms,
            )
            .map_err(|_| invalid_discovery("Direct Station node authorization is invalid"))?;
            if verified_authorization.node_peer_id != statement.endpoint_peer_id
                || verified_authorization.node_public_key != endpoint_public_key
                || statement.node_authorization_digest
                    != verified_authorization.authorization_digest
            {
                return Err(invalid_discovery(
                    "Direct Station endpoint does not match its node authorization",
                ));
            }
            let mut routes = Vec::with_capacity(response.station_routes.len());
            let mut direct_routes = 0;
            for attestation in &response.station_routes {
                let advertised =
                    StationRouteStatement::decode(attestation.statement_bytes.as_slice())
                        .map_err(|_| invalid_discovery("Station route statement is invalid"))?;
                let kind = crate::model::peer::StationRouteKind::try_from(advertised.kind).ok();
                let expected_relay_peer_id = match kind {
                    Some(crate::model::peer::StationRouteKind::Direct) => {
                        direct_routes += 1;
                        None
                    }
                    Some(crate::model::peer::StationRouteKind::Circuit)
                        if !advertised.relay_peer_id.trim().is_empty() =>
                    {
                        Some(advertised.relay_peer_id.as_str())
                    }
                    _ => {
                        return Err(invalid_discovery(
                            "Station route kind or Relay identity is invalid",
                        ))
                    }
                };
                let route = verify_route_attestation(
                    attestation,
                    expected_relay_peer_id,
                    &canonical_origin,
                    None,
                    now_unix_ms,
                )?;
                if route.station_peer_id != verified_authorization.station_peer_id
                    || route.node_peer_id != verified_authorization.node_peer_id
                    || route.station_root_public_key
                        != verified_authorization.station_root_public_key
                    || route.node_authorization_digest
                        != verified_authorization.authorization_digest
                    || route.authorization_epoch != verified_authorization.authorization_epoch
                {
                    return Err(invalid_discovery(
                        "Circuit route does not belong to the responding Station Node",
                    ));
                }
                routes.push(route);
            }
            if direct_routes != 1 {
                return Err(invalid_discovery(
                    "Direct Station must publish exactly one signed Direct route",
                ));
            }
            routes.sort_by_key(|route| route.relay_peer_id.is_some());
            Ok(VerifiedEndpoint {
                role: VerifiedEndpointRole::DirectStation,
                endpoint_peer_id: statement.endpoint_peer_id.clone(),
                canonical_origin: canonical_origin.clone(),
                display_name: verified_display_name(&response, &statement.endpoint_peer_id),
                endpoint_public_key,
                routes,
            })
        }
        Some(AccessEndpointRole::Relay) => {
            if response.node_authorization.is_some()
                || !statement.node_authorization_digest.is_empty()
            {
                return Err(invalid_discovery(
                    "Relay endpoint must not carry a Station node authorization",
                ));
            }
            verify_relay_outcome(&response)?;
            let mut routes = Vec::with_capacity(response.station_routes.len());
            for attestation in &response.station_routes {
                routes.push(verify_route_attestation(
                    attestation,
                    Some(&statement.endpoint_peer_id),
                    &canonical_origin,
                    connection_grant.clone(),
                    now_unix_ms,
                )?);
            }
            Ok(VerifiedEndpoint {
                role: VerifiedEndpointRole::Relay,
                endpoint_peer_id: statement.endpoint_peer_id,
                canonical_origin,
                display_name: None,
                endpoint_public_key,
                routes,
            })
        }
        _ => Err(invalid_discovery("Endpoint role is unsupported")),
    }?;
    if let Some(expected) = expected {
        validate_public_discovery_identity(&verified, expected)?;
    }
    Ok(verified)
}

fn verified_display_name(response: &AccessEndpointResponse, node_peer_id: &str) -> Option<String> {
    let name = &response.station_display_name;
    if name.is_empty()
        || name.len() > 256
        || name.trim() != name
        || name.chars().any(char::is_control)
    {
        return None;
    }
    let digest = Sha256::digest(&response.endpoint_statement_bytes);
    let message = [digest.as_slice(), name.as_bytes()].concat();
    verify_signed_statement(
        &response.endpoint_public_key,
        &response.station_display_name_signature,
        ACCESS_DISPLAY_NAME_DOMAIN,
        &message,
        node_peer_id,
    )
    .ok()
    .map(|_| name.clone())
}

fn validate_public_discovery_identity(
    endpoint: &VerifiedEndpoint,
    expected: &VerifiedPublicEndpointConnectionMaterial,
) -> Result<(), StationDiscoveryError> {
    if endpoint.canonical_origin != expected.canonical_discovery_origin {
        return Err(invalid_discovery(
            "Endpoint discovery does not match public connection material",
        ));
    }
    match expected.expected_endpoint_role {
        station_trust::proto::AccessEndpointRole::Relay => {
            if endpoint.role != VerifiedEndpointRole::Relay
                || endpoint.endpoint_peer_id != expected.expected_endpoint_identity
            {
                return Err(invalid_discovery(
                    "Relay discovery does not match public connection material",
                ));
            }
        }
        station_trust::proto::AccessEndpointRole::DirectStation => {
            let expected_root = expected.station_root_public_key.as_deref().ok_or_else(|| {
                invalid_discovery("Public Station connection material has no Station root")
            })?;
            if endpoint.role != VerifiedEndpointRole::DirectStation
                || endpoint.routes.is_empty()
                || endpoint.routes.iter().any(|route| {
                    route.station_peer_id != expected.expected_endpoint_identity
                        || route.station_root_public_key != expected_root
                })
            {
                return Err(invalid_discovery(
                    "Discovered Station identity does not match public connection material",
                ));
            }
        }
        station_trust::proto::AccessEndpointRole::Unspecified => {
            return Err(invalid_discovery(
                "Public connection material has no endpoint role",
            ));
        }
    }
    Ok(())
}

fn verify_relay_outcome(response: &AccessEndpointResponse) -> Result<(), StationDiscoveryError> {
    let outcome = AccessEndpointOutcome::try_from(response.outcome).ok();
    match outcome {
        Some(AccessEndpointOutcome::Ready) if response.station_routes.len() == 1 => Ok(()),
        Some(AccessEndpointOutcome::MultipleCandidates) if response.station_routes.len() > 1 => {
            Ok(())
        }
        Some(AccessEndpointOutcome::NoCandidates) => Err(StationDiscoveryError::new(
            "station_no_candidates",
            "The Relay has no available Station routes",
            true,
        )),
        Some(AccessEndpointOutcome::GrantExpired) => Err(StationDiscoveryError::new(
            "station_connection_grant_expired",
            "The private Station connection material has expired",
            false,
        )),
        Some(AccessEndpointOutcome::GrantReplayed) => Err(StationDiscoveryError::new(
            "station_connection_grant_replayed",
            "The private Station connection material was already used",
            false,
        )),
        Some(AccessEndpointOutcome::GrantWrongRelay) => Err(StationDiscoveryError::new(
            "station_connection_grant_wrong_relay",
            "The private Station connection material belongs to another Relay",
            false,
        )),
        Some(AccessEndpointOutcome::InvalidStationAttestation) => Err(StationDiscoveryError::new(
            "station_route_invalid",
            "The Relay returned an invalid Station route",
            false,
        )),
        Some(AccessEndpointOutcome::SourceProofInvalid) => Err(StationDiscoveryError::new(
            "station_source_proof_invalid",
            "The Relay rejected the scoped transport identity proof",
            false,
        )),
        _ => Err(invalid_discovery(
            "Relay discovery outcome does not match its route candidates",
        )),
    }
}

fn verify_route_attestation(
    attestation: &StationRouteAttestation,
    expected_relay_peer_id: Option<&str>,
    endpoint_origin: &str,
    connection_grant: Option<Vec<u8>>,
    now_unix_ms: i64,
) -> Result<VerifiedStationRoute, StationDiscoveryError> {
    let attestation_bytes = attestation.encode_to_vec();
    let verified = verify_station_route_attestation_bytes(
        &attestation_bytes,
        expected_relay_peer_id,
        now_unix_ms,
    )
    .map_err(|_| invalid_discovery("Station route attestation is invalid"))?;
    Ok(VerifiedStationRoute {
        station_peer_id: verified.station_peer_id,
        node_peer_id: verified.node_peer_id,
        station_root_public_key: verified.station_root_public_key,
        node_authorization_digest: verified.authorization_digest,
        authorization_epoch: verified.authorization_epoch,
        route_id: verified.route_id,
        route_generation: verified.route_generation,
        endpoint_origin: endpoint_origin.to_string(),
        relay_peer_id: verified.relay_peer_id,
        inner_tls_spki_sha256: Some(verified.inner_tls_spki_sha256),
        addresses: verified.addresses,
        attestation_bytes: Some(attestation_bytes),
        connection_grant,
        expires_at_unix_ms: Some(verified.expires_at_unix_ms),
    })
}

fn verify_signed_statement(
    public_key_bytes: &[u8],
    signature: &[u8],
    domain: &[u8],
    statement_bytes: &[u8],
    expected_peer_id: &str,
) -> Result<Vec<u8>, StationDiscoveryError> {
    let public_key = PublicKey::try_decode_protobuf(public_key_bytes)
        .map_err(|_| invalid_discovery("Endpoint public key is invalid"))?;
    if public_key.to_peer_id().to_string() != expected_peer_id {
        return Err(invalid_discovery(
            "Endpoint peer ID does not match its public key",
        ));
    }
    let mut signed = Vec::with_capacity(domain.len() + statement_bytes.len());
    signed.extend_from_slice(domain);
    signed.extend_from_slice(statement_bytes);
    if !public_key.verify(&signed, signature) {
        return Err(invalid_discovery("Endpoint signature is invalid"));
    }
    Ok(public_key_bytes.to_vec())
}

struct ParsedInput {
    origin: String,
    connection_grant: Option<Vec<u8>>,
    relay_peer_id: Option<String>,
    identity_scope: TransportIdentityScope,
}

fn parse_input(input: &str) -> Result<ParsedInput, StationDiscoveryError> {
    let link = schema_core::parse(input)
        .map_err(|_| invalid_discovery("Station connection input is malformed"))?;
    if let SchemaLink::Action(action) = &link {
        let Some(SchemaAction::CircuitConnection(envelope)) = &action.action else {
            return Err(invalid_discovery(
                "This link is not Station connection material",
            ));
        };
        let grant = envelope
            .connection_grant
            .as_ref()
            .ok_or_else(|| invalid_discovery("Private Station connection grant is missing"))?;
        let grant_statement =
            StationConnectionGrantStatement::decode(grant.statement_bytes.as_slice())
                .map_err(|_| invalid_discovery("Private Station connection grant is malformed"))?;
        if grant_statement.relay_peer_id.trim().is_empty() {
            return Err(invalid_discovery(
                "Private Station connection grant has no Relay identity",
            ));
        }
        return Ok(ParsedInput {
            origin: normalize_origin(&envelope.relay_origin)?,
            connection_grant: Some(grant.encode_to_vec()),
            relay_peer_id: Some(grant_statement.relay_peer_id.clone()),
            identity_scope: TransportIdentityScope::Relay(grant_statement.relay_peer_id),
        });
    }
    let SchemaLink::WebUrl(value) = link else {
        return Err(invalid_discovery(
            "A Station origin or connection link is required",
        ));
    };
    let origin = normalize_origin(&value)?;
    Ok(ParsedInput {
        identity_scope: TransportIdentityScope::ProvisionalEndpointOrigin(origin.clone()),
        origin,
        connection_grant: None,
        relay_peer_id: None,
    })
}

fn normalize_origin(value: &str) -> Result<String, StationDiscoveryError> {
    let url = reqwest::Url::parse(value)
        .map_err(|_| invalid_discovery("A valid Station or Relay origin is required"))?;
    url.host_str()
        .ok_or_else(|| invalid_discovery("A valid Station or Relay origin is required"))?;
    if !matches!(url.scheme(), "http" | "https")
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || (url.path() != "/" && !url.path().is_empty())
    {
        return Err(invalid_discovery(
            "Station or Relay input must be an HTTP or HTTPS origin",
        ));
    }
    Ok(value.trim().trim_end_matches('/').to_string())
}

fn unix_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}

fn invalid_discovery(message: impl Into<String>) -> StationDiscoveryError {
    StationDiscoveryError::new("station_discovery_invalid", message, false)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::peer::{
        AccessEndpointStatement, StationNodeAuthorization, StationNodeAuthorizationStatement,
        StationRouteKind, StationRouteVisibility,
    };
    use libp2p_identity::Keypair;
    use sha2::{Digest, Sha256};

    const NODE_AUTHORIZATION_DOMAIN: &[u8] = b"peers-touch/station-node-authorization/v1\0";
    const STATION_ROUTE_DOMAIN: &[u8] = b"peers-touch/station-route/v1\0";

    fn sign(key: &Keypair, domain: &[u8], payload: &[u8]) -> Vec<u8> {
        let mut message = domain.to_vec();
        message.extend_from_slice(payload);
        key.sign(&message).unwrap()
    }

    fn direct_response(
        root: &Keypair,
        node: &Keypair,
        challenge: &[u8],
        origin: &str,
        now: i64,
    ) -> AccessEndpointResponse {
        let capabilities = vec![
            "endpoint-discovery".to_string(),
            "station-identity".to_string(),
        ];
        let capabilities_digest =
            station_trust::station_capabilities_digest(&capabilities).unwrap();
        let authorization_statement = StationNodeAuthorizationStatement {
            station_peer_id: root.public().to_peer_id().to_string(),
            node_peer_id: node.public().to_peer_id().to_string(),
            node_public_key: node.public().encode_protobuf(),
            authorization_epoch: 1,
            capabilities_digest: capabilities_digest.to_vec(),
            issued_at_unix_ms: now,
            expires_at_unix_ms: now + 60 * 60 * 1_000,
        };
        let authorization_statement_bytes = authorization_statement.encode_to_vec();
        let authorization = StationNodeAuthorization {
            statement_bytes: authorization_statement_bytes.clone(),
            station_root_public_key: root.public().encode_protobuf(),
            root_signature: sign(
                root,
                NODE_AUTHORIZATION_DOMAIN,
                &authorization_statement_bytes,
            ),
        };
        let authorization_digest: [u8; 32] = Sha256::digest(authorization.encode_to_vec()).into();
        let statement = AccessEndpointStatement {
            challenge: challenge.to_vec(),
            endpoint_role: AccessEndpointRole::DirectStation as i32,
            endpoint_peer_id: node.public().to_peer_id().to_string(),
            canonical_origin: origin.to_string(),
            protocol_versions: vec![ACCESS_PROTOCOL_VERSION],
            capabilities: vec!["endpoint-discovery".to_string()],
            issued_at_unix_ms: now,
            expires_at_unix_ms: now + 60_000,
            node_authorization_digest: authorization_digest.to_vec(),
        };
        let bytes = statement.encode_to_vec();
        let route_statement = StationRouteStatement {
            station_peer_id: authorization_statement.station_peer_id,
            route_id: format!("direct-{}", authorization_statement.node_peer_id),
            route_generation: authorization_statement.authorization_epoch,
            inner_tls_spki_sha256: vec![0x33; 32],
            capabilities_digest: capabilities_digest.to_vec(),
            visibility: StationRouteVisibility::Public as i32,
            issued_at_unix_ms: now,
            expires_at_unix_ms: now + 60_000,
            node_peer_id: authorization_statement.node_peer_id.clone(),
            node_authorization_digest: authorization_digest.to_vec(),
            kind: StationRouteKind::Direct as i32,
            addresses: vec![format!(
                "/ip4/127.0.0.1/tcp/4001/p2p/{}",
                authorization_statement.node_peer_id
            )],
            ..Default::default()
        };
        let route_statement_bytes = route_statement.encode_to_vec();
        AccessEndpointResponse {
            outcome: AccessEndpointOutcome::Ready as i32,
            endpoint_statement_bytes: bytes.clone(),
            endpoint_public_key: node.public().encode_protobuf(),
            endpoint_signature: sign(node, ACCESS_ENDPOINT_DOMAIN, &bytes),
            station_routes: vec![StationRouteAttestation {
                statement_bytes: route_statement_bytes.clone(),
                node_signature: sign(node, STATION_ROUTE_DOMAIN, &route_statement_bytes),
                node_authorization: Some(authorization.clone()),
            }],
            node_authorization: Some(authorization),
            ..Default::default()
        }
    }

    #[test]
    fn direct_discovery_accepts_only_a_name_signed_for_the_current_challenge() {
        let root = Keypair::generate_ed25519();
        let node = Keypair::generate_ed25519();
        let challenge = [0x42; DISCOVERY_CHALLENGE_SIZE];
        let origin = "https://station.example:443";
        let now = unix_ms();
        let mut response = direct_response(&root, &node, &challenge, origin, now);
        let verify = |response| {
            verify_discovery_response(origin, None, &challenge, response, now, None).unwrap()
        };
        let expected = verify(response.clone());
        assert_eq!(expected.display_name, None);
        let name = "家里的 Station";
        let digest = Sha256::digest(&response.endpoint_statement_bytes);
        response.station_display_name = name.to_owned();
        response.station_display_name_signature = sign(
            &node,
            ACCESS_DISPLAY_NAME_DOMAIN,
            &[&digest[..], name.as_bytes()].concat(),
        );
        let verified = verify(response.clone());
        assert_eq!(verified.display_name.as_deref(), Some(name));
        assert_eq!(verified.routes, expected.routes);

        response.station_display_name = "Another Station".to_owned();
        let altered = verify(response);
        assert_eq!(altered.display_name, None);
        assert_eq!(altered.routes, expected.routes);
    }

    #[test]
    fn bounded_read_signed_discovery_and_failover_share_original_deadline() {
        use crate::application::station_runtime::StationRuntime;
        use search_core::model::wire::{QueryIntent, SearchResponse};
        use std::net::TcpListener;
        use std::sync::mpsc;

        let server = tiny_http::Server::http("127.0.0.1:0").unwrap();
        let origin = format!("http://{}", server.server_addr());
        let failed = TcpListener::bind("127.0.0.1:0").unwrap();
        let failed_port = failed.local_addr().unwrap().port();
        drop(failed);
        let stalled = TcpListener::bind("127.0.0.1:0").unwrap();
        stalled.set_nonblocking(true).unwrap();
        let stalled_port = stalled.local_addr().unwrap().port();
        let root = Keypair::generate_ed25519();
        let node = Keypair::generate_ed25519();
        let authorization_time = unix_ms();
        let response_for = |challenge: &[u8], now: i64, port: u16, suffix: &str| {
            let mut response =
                direct_response(&root, &node, challenge, &origin, authorization_time);
            let attestation = &mut response.station_routes[0];
            let mut statement =
                StationRouteStatement::decode(attestation.statement_bytes.as_slice()).unwrap();
            statement.issued_at_unix_ms = now;
            statement.expires_at_unix_ms = now + 60_000;
            statement.route_id.push_str(suffix);
            statement.addresses = vec![format!(
                "/ip4/127.0.0.1/tcp/{port}/p2p/{}",
                node.public().to_peer_id()
            )];
            attestation.statement_bytes = statement.encode_to_vec();
            attestation.node_signature =
                sign(&node, STATION_ROUTE_DOMAIN, &attestation.statement_bytes);
            response
        };
        let initial = response_for(&[1; 32], unix_ms() - 50_000, failed_port, "");
        let endpoint =
            verify_discovery_response(&origin, None, &[1; 32], initial, unix_ms(), None).unwrap();
        let replacement_node = Keypair::generate_ed25519();
        let mut replacement =
            direct_response(&root, &replacement_node, &[2; 32], &origin, unix_ms());
        let replacement_attestation = &mut replacement.station_routes[0];
        let mut replacement_statement =
            StationRouteStatement::decode(replacement_attestation.statement_bytes.as_slice())
                .unwrap();
        replacement_statement.addresses = vec![format!(
            "/ip4/127.0.0.1/tcp/{stalled_port}/p2p/{}",
            replacement_node.public().to_peer_id(),
        )];
        replacement_attestation.statement_bytes = replacement_statement.encode_to_vec();
        replacement_attestation.node_signature = sign(
            &replacement_node,
            STATION_ROUTE_DOMAIN,
            &replacement_attestation.statement_bytes,
        );
        let replacement =
            verify_discovery_response(&origin, None, &[2; 32], replacement, unix_ms(), None)
                .unwrap();
        let directory = std::env::temp_dir().join(format!(
            "peers-signed-discovery-budget-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&directory);
        std::fs::create_dir_all(&directory).unwrap();
        let runtime = StationRuntime::start(&directory).unwrap();
        runtime.store_discovered_endpoint(&endpoint).unwrap();
        runtime.store_discovered_endpoint(&replacement).unwrap();
        let route = &endpoint.routes[0];
        runtime
            .switch_station_with_teardown(
                &route.station_peer_id,
                Some(&route.route_id),
                &|_| Ok(()),
            )
            .unwrap();
        runtime.binding().mark_bound().unwrap();
        let before = runtime.binding().state();
        let (release, released) = mpsc::channel();
        let (entered, entry) = mpsc::channel();
        let started = Instant::now();
        std::thread::scope(|threads| {
            threads.spawn(|| {
                let mut request = server
                    .recv_timeout(Duration::from_secs(2))
                    .unwrap()
                    .unwrap();
                assert_eq!(request.url(), ACCESS_PATH);
                let mut body = Vec::new();
                request.as_reader().read_to_end(&mut body).unwrap();
                let request_body = AccessEndpointRequest::decode(body.as_slice()).unwrap();
                std::thread::sleep(Duration::from_secs(1));
                let response = response_for(&request_body.challenge, unix_ms(), failed_port, "");
                request
                    .respond(tiny_http::Response::from_data(response.encode_to_vec()))
                    .unwrap();
            });
            threads.spawn(move || {
                let until = Instant::now() + Duration::from_secs(7);
                let socket = loop {
                    match stalled.accept() {
                        Ok((socket, _)) => break socket,
                        Err(error)
                            if error.kind() == std::io::ErrorKind::WouldBlock
                                && Instant::now() < until =>
                        {
                            std::thread::sleep(Duration::from_millis(5));
                        }
                        Err(error) => panic!("replacement transport did not connect: {error}"),
                    }
                };
                entered.send(()).unwrap();
                let _ = released.recv_timeout(Duration::from_secs(7));
                drop(socket);
            });
            let result: Result<SearchResponse, _> = runtime.client().request_bounded_proto_read(
                &runtime.client().active_scope().unwrap(),
                "/api/v1/social/search/query",
                "test-token",
                &QueryIntent::default(),
                started + Duration::from_secs(5),
                &|| Ok(()),
            );
            release.send(()).unwrap();
            let error = result.unwrap_err();
            assert!(
                matches!(
                    error.kind,
                    crate::application::station_runtime::client::StationClientErrorKind::Cancelled
                ),
                "{error:?}; diagnostics={:?}",
                runtime.diagnostics()
            );
            entry.recv_timeout(Duration::from_secs(1)).unwrap();
            assert!(started.elapsed() >= Duration::from_secs(5));
            assert!(started.elapsed() < Duration::from_millis(5_500));
        });
        let after = runtime.binding().state();
        assert_eq!(after.lifecycle_generation, before.lifecycle_generation);
        assert_eq!(after.station_peer_id, before.station_peer_id);
        let diagnostics = runtime.diagnostics();
        assert_eq!(diagnostics.attempts.len(), 2);
        let automatic = diagnostics
            .transitions
            .iter()
            .filter(|transition| transition.reason == "automatic_failover")
            .collect::<Vec<_>>();
        assert_eq!(automatic.len(), 1);
        assert!(automatic[0].previous_lease_cancelled);
        runtime.shutdown().unwrap();
        std::fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn direct_station_route_uses_root_identity_and_independent_node() {
        let root = Keypair::generate_ed25519();
        let node = Keypair::generate_ed25519();
        let challenge = [7_u8; DISCOVERY_CHALLENGE_SIZE];
        let now = unix_ms();
        let origin = "http://station.example";
        let verified = verify_discovery_response(
            origin,
            None,
            &challenge,
            direct_response(&root, &node, &challenge, origin, now),
            now,
            None,
        )
        .unwrap();

        assert_eq!(verified.role, VerifiedEndpointRole::DirectStation);
        assert_eq!(verified.routes.len(), 1);
        assert_eq!(
            verified.routes[0].station_peer_id,
            root.public().to_peer_id().to_string()
        );
        assert_eq!(
            verified.routes[0].node_peer_id,
            node.public().to_peer_id().to_string()
        );
        assert!(verified.routes[0].route_id.starts_with("direct-"));
        assert_eq!(verified.routes[0].inner_tls_spki_sha256, Some([0x33; 32]));
        assert!(verified.routes[0].attestation_bytes.is_some());
        assert!(verified.routes[0].addresses[0].starts_with("/ip4/127.0.0.1/tcp/4001/p2p/"));
        assert_eq!(verified.routes[0].expires_at_unix_ms, Some(now + 60_000));
        validate_public_discovery_identity(
            &verified,
            &VerifiedPublicEndpointConnectionMaterial {
                canonical_discovery_origin: origin.to_string(),
                expected_endpoint_role: station_trust::proto::AccessEndpointRole::DirectStation,
                expected_endpoint_identity: root.public().to_peer_id().to_string(),
                station_root_public_key: Some(root.public().encode_protobuf()),
                tls_trust: station_trust::VerifiedEndpointTlsTrust::WebPki,
                expires_at_unix_ms: now + 60_000,
            },
        )
        .unwrap();
    }

    #[test]
    fn direct_station_rejects_missing_signed_route_and_accepts_remote_http_origin() {
        let root = Keypair::generate_ed25519();
        let node = Keypair::generate_ed25519();
        let challenge = [8_u8; DISCOVERY_CHALLENGE_SIZE];
        let now = unix_ms();
        let mut response =
            direct_response(&root, &node, &challenge, "https://station.example", now);
        response.station_routes.clear();

        let error = verify_discovery_response(
            "https://station.example",
            None,
            &challenge,
            response,
            now,
            None,
        )
        .unwrap_err();
        assert_eq!(error.code, "station_discovery_invalid");
        assert_eq!(
            normalize_origin("http://station.example").unwrap(),
            "http://station.example"
        );
        assert_eq!(
            normalize_origin("http://127.0.0.1:18080").unwrap(),
            "http://127.0.0.1:18080"
        );
        assert!(normalize_origin("ftp://station.example").is_err());
        assert!(normalize_origin("http://user:password@station.example").is_err());
    }

    #[test]
    fn direct_station_rejects_route_from_a_different_authorization_epoch() {
        let root = Keypair::generate_ed25519();
        let node = Keypair::generate_ed25519();
        let challenge = [0x18_u8; DISCOVERY_CHALLENGE_SIZE];
        let now = unix_ms();
        let mut response =
            direct_response(&root, &node, &challenge, "https://station.example", now);
        let route = response.station_routes.first_mut().unwrap();
        let mut authorization_statement = StationNodeAuthorizationStatement::decode(
            route
                .node_authorization
                .as_ref()
                .unwrap()
                .statement_bytes
                .as_slice(),
        )
        .unwrap();
        authorization_statement.authorization_epoch += 1;
        let authorization_statement_bytes = authorization_statement.encode_to_vec();
        let authorization = StationNodeAuthorization {
            statement_bytes: authorization_statement_bytes.clone(),
            station_root_public_key: root.public().encode_protobuf(),
            root_signature: sign(
                &root,
                NODE_AUTHORIZATION_DOMAIN,
                &authorization_statement_bytes,
            ),
        };
        let authorization_digest: [u8; 32] = Sha256::digest(authorization.encode_to_vec()).into();
        let mut route_statement =
            StationRouteStatement::decode(route.statement_bytes.as_slice()).unwrap();
        route_statement.route_generation = authorization_statement.authorization_epoch;
        route_statement.node_authorization_digest = authorization_digest.to_vec();
        route.statement_bytes = route_statement.encode_to_vec();
        route.node_signature = sign(&node, STATION_ROUTE_DOMAIN, &route.statement_bytes);
        route.node_authorization = Some(authorization);

        let error = verify_discovery_response(
            "https://station.example",
            None,
            &challenge,
            response,
            now,
            None,
        )
        .unwrap_err();
        assert_eq!(error.code, "station_discovery_invalid");
    }

    #[test]
    fn rejects_endpoint_signature_from_another_identity() {
        let root = Keypair::generate_ed25519();
        let node = Keypair::generate_ed25519();
        let attacker = Keypair::generate_ed25519();
        let challenge = [9_u8; DISCOVERY_CHALLENGE_SIZE];
        let now = unix_ms();
        let mut response =
            direct_response(&root, &node, &challenge, "https://station.example", now);
        response.endpoint_signature = sign(
            &attacker,
            ACCESS_ENDPOINT_DOMAIN,
            &response.endpoint_statement_bytes,
        );

        let error = verify_discovery_response(
            "https://station.example",
            None,
            &challenge,
            response,
            now,
            None,
        )
        .unwrap_err();
        assert_eq!(error.code, "station_discovery_invalid");
    }

    #[test]
    fn parses_both_private_connection_material_forms() {
        let envelope = StationConnectionEnvelope {
            protocol_version: ACCESS_PROTOCOL_VERSION,
            relay_origin: "https://relay.example".to_string(),
            route_attestation: Some(StationRouteAttestation {
                statement_bytes: vec![1],
                node_signature: vec![2],
                node_authorization: None,
            }),
            connection_grant: Some(crate::model::peer::StationConnectionGrant {
                statement_bytes: StationConnectionGrantStatement {
                    relay_peer_id: "relay-test".to_string(),
                    ..Default::default()
                }
                .encode_to_vec(),
                node_signature: vec![5],
                node_authorization: None,
            }),
        };
        let encoded = URL_SAFE_NO_PAD.encode(envelope.encode_to_vec());
        for input in [
            format!("ptc1:{encoded}"),
            format!("peers-touch://connect#{encoded}"),
        ] {
            let parsed = parse_input(&input).unwrap();
            assert_eq!(parsed.origin, "https://relay.example");
            assert!(parsed.connection_grant.is_some());
        }
    }

    #[test]
    fn acceptance_tls_root_loader_fails_closed_for_missing_material() {
        let path = std::env::temp_dir().join(format!(
            "peers-touch-missing-relay-ca-{}",
            std::process::id()
        ));
        let error = match load_acceptance_tls_root(&path) {
            Ok(_) => panic!("missing trust anchor must be rejected"),
            Err(error) => error,
        };
        assert_eq!(error.code, "station_discovery_unavailable");
        assert!(!error.retryable);
        assert!(!error.message.contains(path.to_string_lossy().as_ref()));
    }
}
