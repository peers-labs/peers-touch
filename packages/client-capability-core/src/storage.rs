use rusqlite::Connection;
use std::fmt;
use std::sync::Arc;

/// A host retains its original encrypted storage partition and key provider.
/// Opening an owner never chooses a profile or obtains credentials itself.
pub trait EncryptedConnectionFactory: Send + Sync {
    fn open(&self) -> Result<Connection, String>;

    fn browser_artifact_root(
        &self, _actor_hash: &str, _device_hash: &str,
    ) -> Result<std::path::PathBuf, String> {
        Err("CLIENT_BROWSER_ARTIFACT_STORAGE_REQUIRED".into())
    }
}

#[derive(Clone)]
pub struct CapabilityStorage(Arc<dyn EncryptedConnectionFactory>);

impl CapabilityStorage {
    pub fn encrypted(factory: impl EncryptedConnectionFactory + 'static) -> Self {
        Self(Arc::new(factory))
    }

    pub(crate) fn connection(&self) -> Result<Connection, String> {
        self.0.open()
    }

    pub(crate) fn browser_artifact_root(
        &self, actor_hash: &str, device_hash: &str,
    ) -> Result<std::path::PathBuf, String> {
        self.0.browser_artifact_root(actor_hash, device_hash)
    }

    #[cfg(any(test, feature = "test-support"))]
    pub fn plain_test(path: &std::path::Path) -> Self {
        struct TestConnection(std::path::PathBuf);
        impl EncryptedConnectionFactory for TestConnection {
            fn open(&self) -> Result<Connection, String> {
                if let Some(parent) = self.0.parent() {
                    std::fs::create_dir_all(parent).map_err(|error| {
                        format!("create capability test directory: {error}")
                    })?;
                }
                Connection::open(&self.0)
                    .map_err(|error| format!("open capability test database: {error}"))
            }

            fn browser_artifact_root(
                &self, actor_hash: &str, device_hash: &str,
            ) -> Result<std::path::PathBuf, String> {
                Ok(self.0.with_extension("browser-artifacts").join(actor_hash).join(device_hash))
            }
        }
        Self::encrypted(TestConnection(path.to_path_buf()))
    }
}

impl fmt::Debug for CapabilityStorage {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("CapabilityStorage(host-encrypted)")
    }
}
