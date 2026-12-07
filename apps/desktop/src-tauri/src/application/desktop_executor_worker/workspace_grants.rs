//! Default workspace resource grants for the local capability worker.
//!
//! The usability plan sanctions one default workspace root per actor/device
//! under the application-data directory. Read/write/shell capabilities stay
//! fenced by per-call approvals; these grants only describe the opaque
//! resource root Station pins onto dispatched envelopes. Absolute local
//! paths never leave the device.

use super::resource_registry::{RegisterResource, ResourceRegistry, RESOURCE_KIND_GRANT};
use crate::infrastructure::storage;
use crate::model::agent::{ClientCapability, ClientCapabilityLease, ClientResourceRef};
use prost_types::Timestamp;
use sha2::{Digest, Sha256};
use std::fs;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

#[path = "workspace_identity.rs"]
mod identity;
pub(crate) use identity::WorkspaceRoot;

/// Grants remain valid for one lease window beyond the active lease; the
/// worker re-declares on every register and renew.
const GRANT_LEASE_SKEW_SECONDS: i64 = 24 * 60 * 60;
const WORKSPACE_RESOURCE_KIND: &str = "workspace";

/// A grant paired with the local locator it resolves to. Station never sees
/// the locator; the local resource registry does.
pub(crate) struct WorkspaceGrant {
    pub reference: ClientResourceRef,
    pub locator: String,
}

/// Placement of the root an interactive terminal lands in.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum TerminalWorkspaceKind {
    /// A user-authorized project directory selected in the workspace picker.
    Project,
    /// The actor's private opaque sandbox under application data.
    Sandbox,
}

impl TerminalWorkspaceKind {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            TerminalWorkspaceKind::Project => "project",
            TerminalWorkspaceKind::Sandbox => "sandbox",
        }
    }
}

pub(crate) struct TerminalWorkspace {
    pub(crate) root: PathBuf,
    pub(crate) kind: TerminalWorkspaceKind,
}

/// Resolves the root a device-held terminal session opens inside. A
/// user-activated project directory wins so the shell starts in the
/// authorized workspace; a missing/moved project or no activation falls back
/// to the private sandbox instead of failing terminal creation.
pub(crate) fn resolve_terminal_workspace(
    active_root: Option<PathBuf>,
    actor_ptid: &str,
    device_id: &str,
) -> Result<TerminalWorkspace, String> {
    if let Some(root) = active_root {
        // Activated roots are validated on selection; re-canonicalize so a
        // deleted or moved project fails closed into the sandbox.
        if let Ok(canonical) = fs::canonicalize(&root) {
            if canonical.is_dir() {
                return Ok(TerminalWorkspace {
                    root: canonical,
                    kind: TerminalWorkspaceKind::Project,
                });
            }
        }
    }
    let root = provision_actor_workspace(actor_ptid, device_id)?;
    Ok(TerminalWorkspace {
        root,
        kind: TerminalWorkspaceKind::Sandbox,
    })
}

/// Interactive shell for auto-started terminal sessions. The platform login
/// shell is preferred so user profiles load; bash remains the portable
/// fallback inside the acceptance cell and minimal environments.
pub(crate) fn default_shell() -> String {
    std::env::var("SHELL")
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| "bash".to_string())
}

/// Provisions the persistent default workspace root for one actor/device.
pub(crate) fn provision_actor_workspace(
    actor_ptid: &str,
    device_id: &str,
) -> Result<PathBuf, String> {
    let scope = hex::encode(Sha256::digest(
        format!("{actor_ptid}\x00{device_id}").as_bytes(),
    ));
    let root = storage::application_data_root()
        .map_err(|error| format!("resolve agent workspace root: {error}"))?
        .join("agent-workspaces")
        .join(&scope[..32]);
    fs::create_dir_all(&root).map_err(|error| format!("create agent workspace root: {error}"))?;
    // Tools report canonical absolute paths (they canonicalize the guarded
    // root); locators stored against grants must use the same form so claim
    // prefix matching is exact.
    fs::canonicalize(&root).map_err(|error| format!("canonicalize agent workspace root: {error}"))
}

/// Builds one opaque resource grant per leased capability whose constraints
/// require a workspace root.
pub(crate) fn build_workspace_grants(
    lease: &ClientCapabilityLease,
    root: &WorkspaceRoot,
) -> Result<Vec<WorkspaceGrant>, String> {
    let expires_at = grant_expiry(lease)?;
    if timestamp_ms(&expires_at)? <= now_unix_ms() {
        return Err("resource grant expiry is not in the future".to_string());
    }
    root.verify()?;
    let locator = root.path()
        .to_str()
        .filter(|value| !value.trim().is_empty())
        .ok_or_else(|| "agent workspace root is not valid UTF-8".to_string())?;
    let permission_grant_id = deterministic_id(
        "pgrant-wks",
        &[
            lease.ptid.as_bytes(),
            lease.device_id.as_bytes(),
            locator.as_bytes(),
        ],
    );
    let integrity_hash = root.integrity_hash().to_string();

    let mut grants = Vec::new();
    for capability in &lease.capabilities {
        if !requires_workspace_grant(capability) {
            continue;
        }
        let capability_id = capability.capability_id.as_str();
        let resource_ref = workspace_resource_ref(&lease.ptid, &lease.device_id, capability_id, locator);
        grants.push(WorkspaceGrant {
            reference: ClientResourceRef {
                resource_ref,
                ptid: lease.ptid.clone(),
                device_id: lease.device_id.clone(),
                capability_session_id: lease.capability_session_id.clone(),
                capability_id: capability.capability_id.clone(),
                expires_at: Some(expires_at.clone()),
                permission_grant_id: permission_grant_id.clone(),
                integrity_hash: integrity_hash.clone(),
            },
            locator: locator.to_string(),
        });
    }
    // Deterministic order keeps declarations byte-stable across renewals.
    grants.sort_by(|left, right| {
        left.reference
            .capability_id
            .cmp(&right.reference.capability_id)
    });
    root.verify()?;
    Ok(grants)
}

/// The original grant identity is also projected by the local workspace reader.
/// It addresses the current root; it does not create or renew a resource grant.
pub(crate) fn workspace_resource_ref(actor: &str, device: &str, capability: &str, root: &str) -> String {
    deterministic_id("wks", &[actor.as_bytes(), device.as_bytes(), capability.as_bytes(), root.as_bytes()])
}

/// Registers the grants in the device-local opaque resource registry.
pub(crate) fn register_workspace_grants(
    registry: &ResourceRegistry,
    session_id: &str,
    grants: &[WorkspaceGrant],
) -> Result<(), String> {
    for grant in grants {
        let expires_at_ms = timestamp_ms(
            grant
                .reference
                .expires_at
                .as_ref()
                .ok_or_else(|| "resource grant expiry is required".to_string())?,
        )?;
        registry.register(RegisterResource {
            opaque_ref: &grant.reference.resource_ref,
            capability_session_id: session_id,
            capability_id: &grant.reference.capability_id,
            permission_grant_id: &grant.reference.permission_grant_id,
            integrity_hash: &grant.reference.integrity_hash,
            locator: &grant.locator,
            expires_at_ms,
            resource_kind: RESOURCE_KIND_GRANT,
        })?;
    }
    Ok(())
}

fn requires_workspace_grant(capability: &ClientCapability) -> bool {
    capability
        .constraints
        .as_ref()
        .is_some_and(|constraints| {
            constraints
                .allowed_resource_kinds
                .iter()
                .any(|kind| kind == WORKSPACE_RESOURCE_KIND)
        })
}

fn grant_expiry(lease: &ClientCapabilityLease) -> Result<Timestamp, String> {
    let lease_expiry = lease
        .expires_at
        .as_ref()
        .ok_or_else(|| "capability lease expiry is required".to_string())?;
    Ok(Timestamp {
        seconds: lease_expiry
            .seconds
            .saturating_add(GRANT_LEASE_SKEW_SECONDS),
        nanos: lease_expiry.nanos,
    })
}

fn timestamp_ms(value: &Timestamp) -> Result<i64, String> {
    if value.seconds < 0 || !(0..1_000_000_000).contains(&value.nanos) {
        return Err("resource grant timestamp is invalid".to_string());
    }
    value
        .seconds
        .checked_mul(1_000)
        .and_then(|seconds| seconds.checked_add(i64::from(value.nanos) / 1_000_000))
        .ok_or_else(|| "resource grant timestamp overflows millis".to_string())
}

fn deterministic_id(prefix: &str, parts: &[&[u8]]) -> String {
    let mut hasher = Sha256::new();
    for part in parts {
        hasher.update((part.len() as u64).to_be_bytes());
        hasher.update(part);
    }
    format!("{prefix}-{}", hex::encode(hasher.finalize()))
}

fn now_unix_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
        .min(i64::MAX as u128) as i64
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::agent::CapabilityConstraints;

    #[test]
    fn current_root_projection_matches_original_grants_and_keeps_scopes_distinct() {
        let lease = ClientCapabilityLease {
            ptid: "ptid:original-actor".to_string(),
            device_id: "original-device".to_string(),
            capability_session_id: "original-session".to_string(),
            expires_at: Some(Timestamp { seconds: now_unix_ms() / 1000 + 60, nanos: 0 }),
            capabilities: ["filesystem.read", "filesystem.list"].into_iter().map(|id|
                ClientCapability {
                    capability_id: id.to_string(),
                    constraints: Some(CapabilityConstraints {
                        allowed_resource_kinds: vec!["workspace".to_string()],
                        ..Default::default()
                    }),
                    ..Default::default()
                }).collect(),
            ..Default::default()
        };
        let path = std::env::temp_dir().join(format!("peers-workspace-grants-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&path).unwrap();
        let root = WorkspaceRoot::open(&path).unwrap();
        let grants = build_workspace_grants(&lease, &root).unwrap();
        assert_eq!(grants.len(), 2);
        for grant in &grants {
            let projected = workspace_resource_ref(&lease.ptid, &lease.device_id,
                &grant.reference.capability_id, &grant.locator);
            assert_eq!(projected, grant.reference.resource_ref);
            assert_ne!(projected, workspace_resource_ref("ptid:other-actor", &lease.device_id,
                &grant.reference.capability_id, &grant.locator));
            assert_ne!(projected, workspace_resource_ref(&lease.ptid, "other-device",
                &grant.reference.capability_id, &grant.locator));
            assert_ne!(projected, workspace_resource_ref(&lease.ptid, &lease.device_id,
                &grant.reference.capability_id, "/other/workspace"));
        }
        assert_ne!(grants[0].reference.resource_ref, grants[1].reference.resource_ref);
        drop(root);
        fs::remove_dir(path).unwrap();
    }
}
