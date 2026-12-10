use crate::domain::storage::database::{DatabaseOpenSpec, EncryptionLevel};
use crate::infrastructure::storage;
use crate::infrastructure::storage::key_provider::PlatformKeyProvider;
use client_capability_core::receipt_ledger::{ReceiptLedger, RECEIPT_LEDGER_SCHEMA_VERSION};
use client_capability_core::resource_registry::{ResourceRegistry, RESOURCE_REGISTRY_SCHEMA_VERSION};
use client_capability_core::storage::{CapabilityStorage, EncryptedConnectionFactory};
use rusqlite::Connection;
use sha2::{Digest, Sha256};

struct DesktopCapabilityDatabase(DatabaseOpenSpec);

impl EncryptedConnectionFactory for DesktopCapabilityDatabase {
    fn open(&self) -> Result<Connection, String> {
        storage::open_database(&self.0, PlatformKeyProvider::shared())
            .map_err(|error| format!("open encrypted {}: {error}", self.0.domain))
    }

    fn browser_artifact_root(
        &self, actor_hash: &str, device_hash: &str,
    ) -> Result<std::path::PathBuf, String> {
        storage::app_file_path(
            &self.0.app_name, storage::StorageKind::Data,
            &["agent-browser-artifacts", actor_hash, device_hash],
        ).map_err(|error| format!("resolve managed browser artifact directory: {error}"))
    }
}

fn partition(actor_ptid: &str, device_id: &str, ledger: bool) -> Result<CapabilityStorage, String> {
    if !actor_ptid.starts_with("ptid:") {
        return Err("client capability ledger requires canonical PTID".into());
    }
    if device_id.trim().is_empty() {
        return Err("client capability ledger requires device ID".into());
    }
    let app_name = std::env::var("PT_PROFILE").ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty()).unwrap_or_else(|| "desktop".into());
    let actor_hash = hex::encode(Sha256::digest(actor_ptid.as_bytes()));
    let device_hash = hex::encode(Sha256::digest(device_id.as_bytes()));
    let (domain, profile, schema_version) = if ledger {
        ("agent-client-capability", format!("client-capability-{device_hash}"), RECEIPT_LEDGER_SCHEMA_VERSION)
    } else {
        ("agent-client-resources", format!("device-{device_hash}"), RESOURCE_REGISTRY_SCHEMA_VERSION)
    };
    Ok(CapabilityStorage::encrypted(DesktopCapabilityDatabase(DatabaseOpenSpec {
        key_ref: format!("{domain}/{app_name}/{actor_hash}/{device_hash}"),
        app_name, domain: domain.into(), profile, user_scope: actor_ptid.into(),
        encryption_level: EncryptionLevel::L2, schema_version,
    })))
}

pub(crate) fn open_receipt_ledger(actor_ptid: &str, device_id: &str) -> Result<ReceiptLedger, String> {
    ReceiptLedger::open(partition(actor_ptid, device_id, true)?)
}

pub(crate) fn open_resource_registry(actor_ptid: &str, device_id: &str) -> Result<ResourceRegistry, String> {
    ResourceRegistry::open(partition(actor_ptid, device_id, false)?, actor_ptid, device_id)
}
