use std::collections::BTreeMap;
use std::sync::Mutex;

use client_capability_core::proto::{ClientCapabilityReceipt, ClientCapabilityReceiptStatus, ClientCapabilityRequest};
use client_capability_core::resource_registry::LocalArtifact;

use super::*;
use crate::runtime::reliability::{CanonicalReliabilityRoot, ExactScope, KeyVault, ReliabilityKeyManager};

#[derive(Default)]
struct TestVault(Mutex<BTreeMap<String, Vec<u8>>>);

impl KeyVault for TestVault {
    fn load(&self, id: &str) -> ReliabilityResult<Option<Zeroizing<Vec<u8>>>> {
        Ok(self.0.lock().unwrap().get(id).cloned().map(Zeroizing::new))
    }

    fn store(&self, id: &str, value: &[u8]) -> ReliabilityResult<()> {
        self.0.lock().unwrap().insert(id.into(), value.into());
        Ok(())
    }

    fn delete(&self, id: &str) -> ReliabilityResult<()> {
        self.0.lock().unwrap().remove(id);
        Ok(())
    }

    fn list(&self, prefix: &str) -> ReliabilityResult<Vec<String>> {
        Ok(self.0.lock().unwrap().keys().filter(|id| id.starts_with(prefix)).cloned().collect())
    }
}

struct TestRoot {
    path: PathBuf,
    root: CanonicalReliabilityRoot,
    vault: TestVault,
}

impl TestRoot {
    fn new() -> Self {
        let path = std::env::temp_dir().join(format!("pt-mobile-capability-{}", ulid::Ulid::new()));
        Self {
            root: CanonicalReliabilityRoot::from_trusted_app_data(&path).unwrap(),
            path,
            vault: TestVault::default(),
        }
    }

    fn activation(&self, station: &str, actor: &str) -> ActivatedReliabilityScope {
        ReliabilityKeyManager::initialize(&self.root, &self.vault).unwrap()
            .activate_scope(ExactScope::new(station, actor).unwrap()).unwrap()
    }
}

impl Drop for TestRoot {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.path);
    }
}

#[test]
fn encrypted_original_receipt_and_artifact_survive_restart() {
    let root = TestRoot::new();
    let activation = root.activation("station-a", "ptid:a");
    let partitions = MobileCapabilityPartitions::from_activation(&activation);
    let stores = partitions.open("device-a").unwrap();
    let request = ClientCapabilityRequest {
        request_id: "request-original".into(), tool_call_id: "call-original".into(),
        fencing_token: 3, payload_hash: "original-hash".into(), ..Default::default()
    };
    let mut receipt = ClientCapabilityReceipt {
        request_id: request.request_id.clone(), tool_call_id: request.tool_call_id.clone(),
        fencing_token: request.fencing_token, payload_hash: request.payload_hash.clone(),
        status: ClientCapabilityReceiptStatus::Prepared as i32, ..Default::default()
    };
    stores.ledger.prepare("station-a", &request, &receipt).unwrap();
    stores.ledger.record_side_effect_start(&request).unwrap();
    receipt.status = ClientCapabilityReceiptStatus::Applied as i32;
    receipt.bounded_result = b"original-result".to_vec();
    stores.ledger.commit_terminal(&request, &receipt).unwrap();
    let artifact = LocalArtifact {
        artifact_ref: "artifact-original".into(), locator: "original-device-locator".into(),
        name: "result.txt".into(), sha256: hex::encode(Sha256::digest(b"content")), size: 7,
        mime_type: "text/plain".into(), browser_source: None, tool_source: None,
    };
    stores.resources.register_artifact(&artifact).unwrap();
    drop(stores);
    drop(partitions);
    drop(activation);
    let reopened = MobileCapabilityPartitions::from_activation(&root.activation("station-a", "ptid:a"))
        .open("device-a").unwrap();
    let recovered = reopened.ledger.load(&request.tool_call_id, 3).unwrap().unwrap();
    assert_eq!(recovered.envelope, request);
    assert_eq!(recovered.receipt, receipt);
    assert_eq!(recovered.side_effect_count, 1);
    assert_eq!(reopened.resources.resolve_artifact(&artifact.artifact_ref).unwrap(), artifact);
    let capability_root = root.root.scope_paths(&ExactScope::new("station-a", "ptid:a").unwrap()).capability_root();
    for entry in fs::read_dir(capability_root.join(hex::encode(Sha256::digest(b"device-a")))).unwrap() {
        let bytes = fs::read(entry.unwrap().path()).unwrap();
        assert!(!bytes.starts_with(b"SQLite format 3"));
        assert!(!bytes.windows(b"original-result".len()).any(|item| item == b"original-result"));
        assert!(!bytes.windows(b"original-device-locator".len()).any(|item| item == b"original-device-locator"));
    }
}

#[test]
fn every_scope_device_and_storage_domain_has_distinct_keys() {
    let root = TestRoot::new();
    let activation = root.activation("station-a", "ptid:a");
    assert_ne!(activation.capability_key(), activation.command_key());
    assert_ne!(activation.capability_key(), activation.draft_key());
    let partitions = MobileCapabilityPartitions::from_activation(&activation);
    let receipt = partitions.factory("device-a", Partition::Receipts).unwrap();
    let resource = partitions.factory("device-a", Partition::Resources).unwrap();
    let other_device = partitions.factory("device-b", Partition::Receipts).unwrap();
    assert_ne!(receipt.key.as_ref(), resource.key.as_ref());
    assert_ne!(receipt.key.as_ref(), other_device.key.as_ref());
    for (station, actor) in [("station-b", "ptid:a"), ("station-a", "ptid:b")] {
        let other = MobileCapabilityPartitions::from_activation(&root.activation(station, actor))
            .factory("device-a", Partition::Receipts).unwrap();
        assert_ne!(receipt.key.as_ref(), other.key.as_ref());
    }
    let same = MobileCapabilityPartitions::from_activation(&root.activation("station-a", "ptid:a"))
        .factory("device-a", Partition::Receipts).unwrap();
    assert_eq!(receipt.key.as_ref(), same.key.as_ref());
}

#[test]
fn copied_database_cannot_cross_device_partition() {
    let root = TestRoot::new();
    let partitions = MobileCapabilityPartitions::from_activation(&root.activation("station-a", "ptid:a"));
    let first = partitions.factory("device-a", Partition::Receipts).unwrap();
    first.open().unwrap().execute_batch("PRAGMA wal_checkpoint(TRUNCATE)").unwrap();
    let other = partitions.factory("device-b", Partition::Receipts).unwrap();
    other.prepare_path().unwrap();
    fs::copy(first.database_path(), other.database_path()).unwrap();
    assert!(other.open().is_err());
    assert!(first.open().is_ok());
}

#[test]
fn plaintext_unbound_and_tampered_metadata_are_refused() {
    let root = TestRoot::new();
    let partitions = MobileCapabilityPartitions::from_activation(&root.activation("station-a", "ptid:a"));
    let plaintext = partitions.factory("plain-device", Partition::Receipts).unwrap();
    Connection::open(plaintext.prepare_path().unwrap()).unwrap()
        .execute_batch("CREATE TABLE unexpected(secret TEXT)").unwrap();
    assert!(plaintext.open().is_err());
    let unbound = partitions.factory("unbound-device", Partition::Receipts).unwrap();
    let connection = Connection::open(unbound.prepare_path().unwrap()).unwrap();
    apply_sqlcipher_key(&connection, &unbound.key).unwrap();
    connection.execute_batch("CREATE TABLE unexpected(secret TEXT)").unwrap();
    drop(connection);
    assert!(unbound.open().is_err());
    let tampered = partitions.factory("tampered-device", Partition::Receipts).unwrap();
    let connection = tampered.open().unwrap();
    connection.execute("UPDATE mobile_capability_partition SET binding=?1", [b"foreign-binding".as_slice()]).unwrap();
    drop(connection);
    assert!(tampered.open().is_err());
    let schema = partitions.factory("schema-device", Partition::Receipts).unwrap();
    let connection = schema.open().unwrap();
    connection.pragma_update(None, "user_version", 99).unwrap();
    drop(connection);
    assert!(schema.open().is_err());
}

#[test]
fn missing_scope_key_with_only_capability_ciphertext_does_not_recreate_it() {
    let root = TestRoot::new();
    let activation = root.activation("station-a", "ptid:a");
    let partitions = MobileCapabilityPartitions::from_activation(&activation);
    partitions.open("device-a").unwrap();
    let scope = activation.context().scope().clone();
    let record = crate::runtime::reliability::key_hierarchy::scope_record_id(&scope);
    root.vault.delete(&record).unwrap();
    let error = ReliabilityKeyManager::initialize(&root.root, &root.vault).unwrap()
        .activate_scope(scope).err().unwrap();
    assert_eq!(error.kind(), crate::runtime::reliability::ReliabilityErrorKind::KeyUnavailable);
    assert!(root.vault.load(&record).unwrap().is_none());
}

#[test]
fn concurrent_encrypted_open_keeps_one_authenticated_binding() {
    let root = TestRoot::new();
    let partitions = MobileCapabilityPartitions::from_activation(&root.activation("station-a", "ptid:a"));
    let factories = (0..4).map(|_| partitions.factory("device-a", Partition::Receipts).unwrap()).collect::<Vec<_>>();
    let joins = factories.into_iter().map(|factory| std::thread::spawn(move || {
        factory.open().map(|connection| connection.query_row(
            "SELECT COUNT(*) FROM mobile_capability_partition", [], |row| row.get::<_, u64>(0),
        ).unwrap())
    })).collect::<Vec<_>>();
    for join in joins {
        assert_eq!(join.join().unwrap().unwrap(), 1);
    }
}

#[cfg(unix)]
#[test]
fn symlink_parent_and_sqlite_companions_are_refused() {
    use std::os::unix::fs::symlink;
    let root = TestRoot::new();
    let partitions = MobileCapabilityPartitions::from_activation(&root.activation("station-a", "ptid:a"));
    let factory = partitions.factory("device-a", Partition::Receipts).unwrap();
    let path = factory.prepare_path().unwrap();
    let external = root.path.join("external.db");
    fs::write(&external, b"outside").unwrap();
    let companion = PathBuf::from(format!("{}-wal", path.display()));
    symlink(&external, &companion).unwrap();
    assert!(factory.open().is_err());
    fs::remove_file(&companion).unwrap();
    let directory = factory.paths.capability_root();
    fs::remove_dir_all(&directory).unwrap();
    symlink(&root.path, &directory).unwrap();
    assert!(factory.open().is_err());
    assert_eq!(fs::read(external).unwrap(), b"outside");
}

#[test]
fn invalid_actor_device_and_browser_storage_fail_closed() {
    let root = TestRoot::new();
    let partitions = MobileCapabilityPartitions::from_activation(&root.activation("station-a", "ptid:a"));
    for device in ["", " device", "device\n"] {
        assert!(partitions.open(device).is_err());
    }
    let invalid = MobileCapabilityPartitions::from_activation(&root.activation("station-a", "not-a-ptid"));
    assert!(invalid.open("device-a").is_err());
    let factory = partitions.factory("device-a", Partition::Receipts).unwrap();
    assert!(factory.browser_artifact_root("actor", "device").is_err());
}

#[test]
fn close_revokes_retained_stores_without_deleting_durable_receipts() {
    let root = TestRoot::new();
    let partitions = MobileCapabilityPartitions::from_activation(&root.activation("station-a", "ptid:a"));
    let stores = partitions.open("device-a").unwrap();
    partitions.close().unwrap();
    assert!(stores.ledger.list().is_err());
    assert!(stores.resources.resolve_artifact("old-ref").is_err());
    assert!(partitions.open("device-a").is_err());
    let reopened = MobileCapabilityPartitions::from_activation(&root.activation("station-a", "ptid:a"))
        .open("device-a").unwrap();
    assert!(reopened.ledger.list().unwrap().is_empty());
}

#[test]
fn native_scope_close_retires_factories_before_reauthentication() {
    use crate::runtime::reliability::{DraftDisposition, ReliabilityRuntime};
    let root = TestRoot::new();
    let runtime = ReliabilityRuntime::default();
    runtime.activate(&root.path, &root.vault, "station-a".into(), "ptid:a".into(), 1, 100).unwrap();
    let active = runtime.active_for_generation("station-a", "ptid:a", 1).unwrap();
    let stores = active.capabilities.open("device-a").unwrap();
    runtime.prepare_scope_exit("station-a", "ptid:a", 1).unwrap();
    // Closed execution admission still permits the original durable settlement.
    assert!(stores.ledger.list().is_ok());
    runtime.close_scope(DraftDisposition::Retain).unwrap();
    assert!(stores.ledger.list().is_err());
    assert!(active.capabilities.open("device-a").is_err());
    runtime.activate(&root.path, &root.vault, "station-a".into(), "ptid:a".into(), 2, 200).unwrap();
    assert!(runtime.active_for_generation("station-a", "ptid:a", 1).is_err());
    let resumed = runtime.active_for_generation("station-a", "ptid:a", 2).unwrap();
    assert!(resumed.capabilities.open("device-a").unwrap().ledger.list().is_ok());
    assert!(stores.ledger.list().is_err());
}

#[test]
fn original_reset_does_not_allow_retained_factories_to_recreate_ciphertext() {
    use crate::runtime::reliability::{ReliabilityReset, ReliabilityRuntime};
    let root = TestRoot::new();
    let runtime = ReliabilityRuntime::default();
    runtime.activate(&root.path, &root.vault, "station-a".into(), "ptid:a".into(), 1, 100).unwrap();
    let active = runtime.active_for_generation("station-a", "ptid:a", 1).unwrap();
    let stores = active.capabilities.open("device-a").unwrap();
    let result = ReliabilityReset::reset_all(&root.root, &root.vault, &runtime).unwrap();
    assert!(result.paths_absent && result.keys_absent);
    assert!(!result.secure_physical_deletion_proven);
    assert!(stores.ledger.list().is_err());
    assert!(stores.resources.resolve_artifact("old-ref").is_err());
    assert!(active.capabilities.open("device-a").is_err());
    assert!(!root.root.scope_paths(&ExactScope::new("station-a", "ptid:a").unwrap()).capability_root().exists());
}
