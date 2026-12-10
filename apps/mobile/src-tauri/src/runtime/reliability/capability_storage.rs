//! Mobile supplies encrypted connections to the original capability owners.
//! Keys descend from the existing authenticated reliability scope; opening
//! storage does not admit execution or change a Station lease.

use std::fs::{self, OpenOptions};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use client_capability_core::receipt_ledger::{ReceiptLedger, RECEIPT_LEDGER_SCHEMA_VERSION};
use client_capability_core::resource_registry::{ResourceRegistry, RESOURCE_REGISTRY_SCHEMA_VERSION};
use client_capability_core::storage::{CapabilityStorage, EncryptedConnectionFactory};
use hkdf::Hkdf;
use rusqlite::{Connection, OptionalExtension, TransactionBehavior};
use sha2::{Digest, Sha256};
use zeroize::Zeroizing;

use super::{ActivatedReliabilityScope, CanonicalScopePaths, ReliabilityError, ReliabilityResult, ScopeKeyContext};
use crate::runtime::command_ledger::apply_sqlcipher_key;

pub(crate) struct MobileCapabilityPartitions {
    paths: CanonicalScopePaths,
    context: ScopeKeyContext,
    key: Zeroizing<[u8; 32]>,
    stores_open: Arc<Mutex<bool>>,
}

pub(crate) struct MobileCapabilityStores {
    pub ledger: ReceiptLedger,
    pub resources: ResourceRegistry,
}

#[derive(Clone, Copy)]
enum Partition {
    Receipts,
    Resources,
}

impl Partition {
    fn domain(self) -> &'static str {
        match self {
            Self::Receipts => "agent-client-capability",
            Self::Resources => "agent-client-resources",
        }
    }

    fn schema(self) -> i32 {
        match self {
            Self::Receipts => RECEIPT_LEDGER_SCHEMA_VERSION,
            Self::Resources => RESOURCE_REGISTRY_SCHEMA_VERSION,
        }
    }
}

impl MobileCapabilityPartitions {
    pub(crate) fn from_activation(activation: &ActivatedReliabilityScope) -> Self {
        Self {
            paths: activation.paths().clone(),
            context: activation.context().clone(),
            key: Zeroizing::new(*activation.capability_key()),
            stores_open: Arc::new(Mutex::new(true)),
        }
    }

    pub(crate) fn open(&self, device_id: &str) -> ReliabilityResult<MobileCapabilityStores> {
        let ledger = ReceiptLedger::open(CapabilityStorage::encrypted(
            self.factory(device_id, Partition::Receipts)?,
        )).map_err(ReliabilityError::corrupt)?;
        let resources = ResourceRegistry::open(
            CapabilityStorage::encrypted(self.factory(device_id, Partition::Resources)?),
            self.context.scope().actor_ptid(),
            device_id,
        ).map_err(ReliabilityError::corrupt)?;
        Ok(MobileCapabilityStores { ledger, resources })
    }

    /// Scope close follows worker drain. Retained ledger/registry clones must
    /// not recreate old-scope files after logout or the original reset owner.
    pub(crate) fn close(&self) -> ReliabilityResult<()> {
        *self.stores_open.lock()
            .map_err(|_| ReliabilityError::corrupt("capability storage lifetime lock poisoned"))? = false;
        Ok(())
    }

    fn factory(&self, device_id: &str, partition: Partition) -> ReliabilityResult<MobileCapabilityDatabase> {
        if device_id.trim().is_empty() || device_id.trim() != device_id || device_id.len() > 512
            || device_id.chars().any(char::is_control)
            || !self.context.scope().actor_ptid().starts_with("ptid:")
        {
            return Err(ReliabilityError::invalid("capability storage requires canonical actor/device"));
        }
        let schema = partition.schema().to_be_bytes();
        let binding = self.context.authenticated_context(
            b"client-capability-partition",
            &[partition.domain().as_bytes(), device_id.as_bytes(), &schema],
        )?;
        let mut key = Zeroizing::new([0u8; 32]);
        Hkdf::<Sha256>::new(Some(b"peers-touch/mobile/client-capability"), self.key.as_ref())
            .expand(&binding, key.as_mut())
            .map_err(|_| ReliabilityError::authentication("derive capability partition key"))?;
        Ok(MobileCapabilityDatabase {
            paths: self.paths.clone(),
            device_hash: hex::encode(Sha256::digest(device_id.as_bytes())),
            partition,
            binding,
            key,
            stores_open: self.stores_open.clone(),
        })
    }
}

struct MobileCapabilityDatabase {
    paths: CanonicalScopePaths,
    device_hash: String,
    partition: Partition,
    binding: Vec<u8>,
    key: Zeroizing<[u8; 32]>,
    stores_open: Arc<Mutex<bool>>,
}

impl MobileCapabilityDatabase {
    fn database_path(&self) -> PathBuf {
        self.paths.capability_root().join(&self.device_hash)
            .join(format!("{}.db", self.partition.domain()))
    }

    fn prepare_path(&self) -> Result<PathBuf, String> {
        // Walk only fixed descendants of the trusted canonical app-data root.
        let mut parent = self.paths.reliability_root().to_path_buf();
        require_directory(&parent)?;
        for directory in [
            self.paths.v2_root().to_path_buf(), self.paths.scopes_root().to_path_buf(),
            self.paths.scope_root().to_path_buf(), self.paths.capability_root(),
            self.paths.capability_root().join(&self.device_hash),
        ] {
            if directory.parent() != Some(parent.as_path()) {
                return Err("CLIENT_CAPABILITY_STORAGE_PATH_INVALID".into());
            }
            create_directory(&directory)?;
            parent = directory;
        }
        let path = self.database_path();
        for suffix in ["", "-wal", "-shm"] {
            let candidate = parent.join(format!("{}.db{suffix}", self.partition.domain()));
            match fs::symlink_metadata(&candidate) {
                Ok(metadata) if !metadata.is_file() || metadata.file_type().is_symlink() => {
                    return Err("CLIENT_CAPABILITY_STORAGE_PATH_INVALID".into());
                }
                Ok(_) => {}
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                Err(error) => return Err(format!("inspect capability database file: {error}")),
            }
        }
        let mut options = OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        match options.open(&path) {
            Ok(_) => {}
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(error) => return Err(format!("create private capability database: {error}")),
        }
        Ok(path)
    }
}

impl EncryptedConnectionFactory for MobileCapabilityDatabase {
    fn open(&self) -> Result<Connection, String> {
        let stores_open = self.stores_open.lock()
            .map_err(|_| "CLIENT_CAPABILITY_STORAGE_LIFETIME_INVALID".to_string())?;
        if !*stores_open {
            return Err("CLIENT_CAPABILITY_STORAGE_CLOSED".into());
        }
        let path = self.prepare_path()?;
        let mut connection = Connection::open(path)
            .map_err(|error| format!("open Mobile encrypted capability database: {error}"))?;
        apply_sqlcipher_key(&connection, &self.key).map_err(|error| error.to_string())?;
        let version: String = connection.pragma_query_value(None, "cipher_version", |row| row.get(0))
            .map_err(|_| "CLIENT_CAPABILITY_ENCRYPTION_UNAVAILABLE".to_string())?;
        if version.trim().is_empty() {
            return Err("CLIENT_CAPABILITY_ENCRYPTION_UNAVAILABLE".into());
        }
        connection.busy_timeout(Duration::from_secs(5))
            .map_err(|error| format!("configure capability database timeout: {error}"))?;
        let transaction = connection.transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|error| format!("authenticate capability database: {error}"))?;
        let has_binding: bool = transaction.query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='mobile_capability_partition')",
            [], |row| row.get(0),
        ).map_err(|error| format!("inspect capability partition metadata: {error}"))?;
        if has_binding {
            let binding: Option<Vec<u8>> = transaction.query_row(
                "SELECT binding FROM mobile_capability_partition WHERE singleton=1",
                [], |row| row.get(0),
            ).optional().map_err(|error| format!("read capability partition metadata: {error}"))?;
            let schema: i32 = transaction.pragma_query_value(None, "user_version", |row| row.get(0))
                .map_err(|error| format!("read capability partition schema: {error}"))?;
            if binding.as_deref() != Some(self.binding.as_slice()) || schema != self.partition.schema() {
                return Err("CLIENT_CAPABILITY_STORAGE_AUTHENTICATION_FAILED".into());
            }
        } else {
            let tables: u64 = transaction.query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'",
                [], |row| row.get(0),
            ).map_err(|error| format!("inspect unbound capability database: {error}"))?;
            if tables != 0 {
                return Err("CLIENT_CAPABILITY_STORAGE_AUTHENTICATION_FAILED".into());
            }
            transaction.execute_batch(
                "CREATE TABLE mobile_capability_partition (
                    singleton INTEGER PRIMARY KEY CHECK(singleton=1), binding BLOB NOT NULL
                 );",
            ).map_err(|error| format!("create capability partition metadata: {error}"))?;
            transaction.execute(
                "INSERT INTO mobile_capability_partition(singleton,binding) VALUES(1,?1)",
                [&self.binding],
            ).map_err(|error| format!("bind capability partition metadata: {error}"))?;
            transaction.pragma_update(None, "user_version", self.partition.schema())
                .map_err(|error| format!("bind capability partition schema: {error}"))?;
        }
        transaction.commit().map_err(|error| format!("commit capability partition binding: {error}"))?;
        connection.execute_batch("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON;")
            .map_err(|error| format!("configure encrypted capability persistence: {error}"))?;
        Ok(connection)
    }
}

fn require_directory(path: &Path) -> Result<(), String> {
    let metadata = fs::symlink_metadata(path)
        .map_err(|error| format!("inspect private capability directory: {error}"))?;
    if !metadata.is_dir() || metadata.file_type().is_symlink() {
        return Err("CLIENT_CAPABILITY_STORAGE_PATH_INVALID".into());
    }
    Ok(())
}

fn create_directory(path: &Path) -> Result<(), String> {
    let mut builder = fs::DirBuilder::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    match builder.create(path) {
        Ok(()) => {}
        Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {}
        Err(error) => return Err(format!("create private capability directory: {error}")),
    }
    require_directory(path)
}

#[cfg(test)]
mod tests;
